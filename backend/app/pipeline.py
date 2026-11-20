"""The scan pipeline (DESIGN.md section 4). Steps are added one at a time.

The frontend turns these progress messages into client-facing steps by their prefixes (src/lib/scan-steps.ts),
so a reworded message needs the matching change there.
"""

import asyncio
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any

from playwright.async_api import Error as PlaywrightError

from . import llm, tracing
from .agent import run_agent
from .browser import BrowserSession
from .errors import ScanStopped
from .fetch import PinnedBackend, fetch_page, hop_view, html_word_count
from .gate_proxy import Connector, open_connection
from .jobs import Job
from .links import MAX_LINKS, MAX_LINKS_PER_EXTRA_PAGE, check_links
from .modes import MODE_LIMITS
from .render import render_problem
from .pages import PageChoice, choose_pages
from .seo import check_seo
from .speed import check_speed
from .url_safety import Resolver, system_resolver

SpeedCheck = Callable[[str], Awaitable[dict[str, Any]]]
WRAP_UP_SECONDS = 5.0
# Share of the tier's time limit the extra page visits may use; the checks and the AI review need the rest.
PAGE_VISIT_SHARE = 0.5


async def run_scan(job: Job, *, new_trace: bool = True, **options: Any) -> dict[str, Any]:
    """One scan, as one trace. `new_trace=False` joins the caller's trace instead (an eval run that wants the scan under
    its own run). Options (resolve, backend, connect, speed_check, model) are for tests and evals."""
    with tracing.span("scan", "CHAIN", input={"url": job.url, "mode": job.mode}, session=job.id, root=new_trace) as traced:
        result = await _scan(job, **options)
        traced.set(scan__outcome=result["outcome"], scan__stop_reason=result.get("reason"))
        traced.output({k: result[k] for k in ("outcome", "reason", "message") if k in result})
        return result


async def _scan(
    job: Job,
    *,
    resolve: Resolver = system_resolver,
    backend: PinnedBackend | None = None,
    connect: Connector = open_connection,
    speed_check: SpeedCheck = check_speed,
    model: llm.Model = llm.call,
) -> dict[str, Any]:
    limits = MODE_LIMITS[job.mode]
    started = asyncio.get_running_loop().time() - _elapsed(job)  # in event-loop time, for deadlines
    try:
        # Steps 0 + 1: safety gate on every hop, then reachability.
        with tracing.span("reachability", input=job.url) as traced:
            page = await fetch_page(job.url, job.emit, resolve, backend)
            traced.output({"status": page.status, "final_url": page.final_url, "hops": len(page.hops)})
        # The pages in a real browser: what a visitor sees, with screenshots as proof. They run alone, so a busy
        # machine can't slow down what we measure.
        await job.emit("Opening the page in a real browser, on a phone-sized screen")
        async with BrowserSession(job.files_dir, resolve=resolve, connect=connect) as browser:
            with tracing.span("homepage on a phone", input=page.final_url) as traced:
                home = await browser.open_page(page.final_url, "home")
                await _report_visit(job, home)
                traced.set(browser__words=home["facts"]["word_count"], browser__reloaded=bool(home.get("reloaded_after")))
            # Before anything costly: an error screen is not the site. Stop with the evidence instead of auditing it.
            with tracing.span("render check") as traced:
                problem = render_problem(home, html_word_count(page.body))
                traced.set(render__failed=problem is not None)
                traced.output(problem.evidence if problem else "rendered")
            if problem:
                raise problem
            visits_end = started + limits.max_seconds * PAGE_VISIT_SHARE
            with tracing.span("homepage on a laptop"):
                home["desktop"] = await _desktop_view(job, browser, home["url"], "home", visits_end)
            # Standard and Deep: the site's other main pages, chosen by rules from the homepage's links.
            choices = choose_pages(home["url"], home["facts"]["links"], limits.max_pages - 1)
            with tracing.span("other pages", input=[c.url for c in choices]) as traced:
                pages = await _visit_pages(job, browser, choices, visits_end)
                traced.set(pages__visited=sum("page" in p for p in pages), pages__failed=sum("page" not in p for p in pages))
            network = browser.network()
        await _report_network(job, network)
        visited = {entry["name"]: entry["page"] for entry in pages if "page" in entry}

        # Step 2: static checks, side by side. The speed test is the slow one (30-90 s).
        await job.emit("Checking links, technical SEO and speed")
        speed_task = asyncio.create_task(speed_check(page.final_url))
        all_links = home["facts"]["links"] + [link for p in visited.values() for link in p["facts"]["links"]]
        max_links = MAX_LINKS + MAX_LINKS_PER_EXTRA_PAGE * len(visited)
        try:
            with tracing.span("links and seo") as traced:
                links, seo = await asyncio.gather(
                    check_links(all_links, resolve, backend, max_links), check_seo(page, home, resolve, backend)
                )
                await _report_checks(job, links, seo)
                traced.output({"links_checked": links["checked"], "link_problems": len(links["problems"])})
            with tracing.span("speed test") as traced:
                speed = await speed_task
                await _report_speed(job, speed)
                traced.output({"status": speed.get("status"), "source": speed.get("source")})
        finally:
            speed_task.cancel()  # no-op when finished; stops it when the scan ends early

        # Step 4: the AI review, with whatever time the scan has left (minus a moment to save the result).
        await job.emit("Reviewing the evidence with the AI auditor")
        review = await run_agent(
            {"home": home, **visited, "links": links, "seo": seo, "speed": speed},
            limits,
            job.emit,
            deadline=started + limits.max_seconds - WRAP_UP_SECONDS,
            model=model,
        )
        await _report_review(job, review["agent"], len(review["findings"]))
    except ScanStopped as stop:
        await job.emit(stop.message, {"reason": stop.reason})
        return {"outcome": "stopped", "reason": stop.reason, "message": stop.message, "evidence": stop.evidence}

    return {
        "outcome": "incomplete",
        "final_url": page.final_url,
        "status": page.status,
        "content_type": page.content_type,
        "page_bytes": len(page.body),
        "truncated": page.truncated,
        "hops": [hop_view(h) for h in page.hops],
        "home": home,
        "network": network,
        # A big gap means the content is built by JavaScript, which crawlers that skip JavaScript cannot read.
        "words": {"raw_html": html_word_count(page.body), "in_browser": home["facts"]["word_count"]},
        "speed": speed,
        "links": links,
        "seo": seo,
        "findings": review["findings"],
        "pages": pages,
        "agent": review["agent"],
        "note": "Later scan steps not built yet",
    }


async def _report_review(job: Job, agent: dict[str, Any], findings: int) -> None:
    await job.emit(
        f"AI review: {findings} findings in {agent['steps']} steps, {agent['tokens']['total']} tokens "
        f"(stopped: {agent['stop_reason']})",
        {key: agent[key] for key in ("stop_reason", "steps", "tokens", "models", "free_allowance")},
    )


def _elapsed(job: Job) -> float:
    return (datetime.now(UTC) - job.started_at).total_seconds() if job.started_at else 0.0


async def _visit_pages(
    job: Job, browser: BrowserSession, choices: list[PageChoice], deadline: float
) -> list[dict[str, Any]]:
    """Open each chosen page in turn. A page that fails is recorded with the reason; it never stops the scan."""
    total = len(choices) + 1  # the homepage is page 1
    entries: list[dict[str, Any]] = []
    for number, choice in enumerate(choices, start=2):
        entry: dict[str, Any] = {"name": f"page{number}", "url": choice.url, "label": choice.label}
        entries.append(entry)
        if asyncio.get_running_loop().time() >= deadline:
            entry["error"] = "Not opened: the time for page visits ran out"
            continue
        progress = {"url": choice.url, "label": choice.label, "number": number, "total": total}
        await job.emit(f"Visiting page {number} of {total}: {choice.label} ({choice.url})", progress)
        try:
            async with asyncio.timeout_at(deadline):
                entry["page"] = await browser.open_page(choice.url, entry["name"])
        except TimeoutError:
            entry["error"] = "Not finished: the time for page visits ran out"
        except ScanStopped as stop:
            entry["error"] = stop.message
        except PlaywrightError as exc:  # e.g. the tab crashed
            entry["error"] = str(exc).partition("\n")[0][:200]
        if "page" in entry:
            await _report_visit(job, entry["page"])
            entry["page"]["desktop"] = await _desktop_view(job, browser, entry["page"]["url"], entry["name"], deadline)
        else:
            await job.emit(f"Couldn't open page {number} of {total} ({choice.url}): {entry['error']}", progress)
    if choices:
        opened = sum("page" in entry for entry in entries)
        await job.emit(f"Visited {opened + 1} of {total} pages", {"visited": opened + 1, "total": total})
    return entries


async def _desktop_view(job: Job, browser: BrowserSession, url: str, name: str, deadline: float) -> dict[str, Any]:
    """The same page on a laptop screen: layout, what's above the fold and what's visible all change. A failure is
    recorded on the page as `{"error": ...}`; it never stops the scan."""
    if asyncio.get_running_loop().time() >= deadline:
        return {"error": "Not opened on desktop: the time for page visits ran out"}
    try:
        async with asyncio.timeout_at(deadline):
            visit = await browser.open_page(url, name, device="desktop")
    except TimeoutError:
        return {"error": "Not finished on desktop: the time for page visits ran out"}
    except ScanStopped as stop:
        return {"error": stop.message}
    except PlaywrightError as exc:
        return {"error": str(exc).partition("\n")[0][:200]}
    facts = visit["facts"]
    await job.emit(
        f"Desktop view of {visit['url']}: {facts['word_count']} words, screenshots saved",
        {"desktop_screenshots": visit["screenshots"]},
    )
    return visit


async def _report_visit(job: Job, visit: dict[str, Any]) -> None:
    facts = visit["facts"]
    await job.emit(
        f"Read {visit['url']}: {facts['word_count']} words, {len(facts['links'])} links, screenshots saved",
        {"screenshots": visit["screenshots"]},
    )


async def _report_network(job: Job, network: dict[str, Any]) -> None:
    unsafe = sorted({r["host"] for r in network["refused"] if r["reason"] == "unsafe_url"})
    if unsafe:
        await job.emit(f"Blocked the page from connecting to {len(unsafe)} private or non-web address(es)", {"hosts": unsafe})


async def _report_checks(job: Job, links: dict[str, Any], seo: dict[str, Any]) -> None:
    await job.emit(f"Checked {links['checked']} links: {len(links['problems'])} problem(s)", {"counts": links["counts"]})
    robots, sitemap = seo["robots_txt"], seo["sitemap"]
    blocked_ai = [bot for bot, allowed in robots["ai_crawlers_allowed"].items() if not allowed]
    await job.emit(
        f"robots.txt {'found' if robots['found'] else 'missing'}, sitemap {'found' if sitemap['found'] else 'missing'}"
        + (f", AI crawlers blocked: {', '.join(blocked_ai)}" if blocked_ai else "")
        + (", page is set to noindex" if seo["indexing"]["noindex"] else "")
    )


async def _report_speed(job: Job, speed: dict[str, Any]) -> None:
    if speed["status"] != "checked":
        await job.emit(f"Speed: no result we can stand behind ({speed['reason']})")
        return
    field = speed["field"]
    lcp = field["metrics"].get("lcp_ms")
    real_users = (
        f"real visitors ({field['scope']}): main content shown by {lcp['p75'] / 1000:.1f}s for 75% of loads"
        if field["scope"] and lcp
        else "no real-visitor data" + (" (Google has none for this site)" if speed["source"] != "lighthouse" else "")
    )
    await job.emit(f"Speed: {real_users}; lab score {speed['lab']['performance_score']}/100")
