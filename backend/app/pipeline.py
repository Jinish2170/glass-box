"""The scan pipeline (DESIGN.md section 4). Steps are added one at a time.

The frontend turns these progress messages into client-facing steps by their prefixes (src/lib/scan-steps.ts),
so a reworded message needs the matching change there.
"""

import asyncio
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Any

from . import llm
from .agent import run_agent
from .browser import BrowserSession
from .errors import ScanStopped
from .fetch import PinnedBackend, fetch_page, hop_view, html_word_count
from .gate_proxy import Connector, open_connection
from .jobs import Job
from .links import check_links
from .modes import MODE_LIMITS
from .seo import check_seo
from .speed import check_speed
from .url_safety import Resolver, system_resolver

SpeedCheck = Callable[[str], Awaitable[dict[str, Any]]]
WRAP_UP_SECONDS = 5.0


async def run_scan(
    job: Job,
    *,
    resolve: Resolver = system_resolver,
    backend: PinnedBackend | None = None,
    connect: Connector = open_connection,
    speed_check: SpeedCheck = check_speed,
    model: llm.Model = llm.call,
) -> dict[str, Any]:
    try:
        # Steps 0 + 1: safety gate on every hop, then reachability.
        page = await fetch_page(job.url, job.emit, resolve, backend)
        # The page in a real browser: what a visitor sees, with screenshots as proof. It runs alone, so a busy
        # machine can't slow down what we measure.
        await job.emit("Opening the page in a real browser, on a phone-sized screen")
        async with BrowserSession(job.files_dir, resolve=resolve, connect=connect) as browser:
            home = await browser.open_page(page.final_url, "home")
            network = browser.network()
        await _report_visit(job, home, network)

        # Step 2: static checks, side by side. The speed test is the slow one (30-90 s).
        await job.emit("Checking links, technical SEO and speed")
        speed_task = asyncio.create_task(speed_check(page.final_url))
        try:
            links, seo = await asyncio.gather(
                check_links(home["facts"]["links"], resolve, backend), check_seo(page, home, resolve, backend)
            )
            await _report_checks(job, links, seo)
            speed = await speed_task
            await _report_speed(job, speed)
        finally:
            speed_task.cancel()  # no-op when finished; stops it when the scan ends early

        # Step 4: the AI review, with whatever time the scan has left (minus a moment to save the result).
        await job.emit("Reviewing the evidence with the AI auditor")
        limits = MODE_LIMITS[job.mode]
        elapsed = (datetime.now(UTC) - job.started_at).total_seconds() if job.started_at else 0.0
        review = await run_agent(
            {"home": home, "links": links, "seo": seo, "speed": speed},
            limits,
            job.emit,
            deadline=asyncio.get_running_loop().time() + limits.max_seconds - elapsed - WRAP_UP_SECONDS,
            model=model,
            open_browser=lambda: BrowserSession(job.files_dir, resolve=resolve, connect=connect),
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
        "pages": review["pages"],
        "agent": review["agent"],
        "note": "Later scan steps not built yet",
    }


async def _report_review(job: Job, agent: dict[str, Any], findings: int) -> None:
    await job.emit(
        f"AI review: {findings} findings in {agent['steps']} steps, {agent['tokens']['total']} tokens "
        f"(stopped: {agent['stop_reason']})",
        {key: agent[key] for key in ("stop_reason", "steps", "tokens", "models", "free_allowance")},
    )


async def _report_visit(job: Job, home: dict[str, Any], network: dict[str, Any]) -> None:
    facts = home["facts"]
    await job.emit(
        f"Read {home['url']}: {facts['word_count']} words, {len(facts['links'])} links, screenshots saved",
        {"screenshots": home["screenshots"]},
    )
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
