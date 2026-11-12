"""The scan pipeline (DESIGN.md section 4). Steps are added one at a time."""

from typing import Any

from .browser import BrowserSession
from .errors import ScanStopped
from .fetch import PinnedBackend, fetch_page, hop_view, html_word_count
from .gate_proxy import Connector, open_connection
from .jobs import Job
from .url_safety import Resolver, system_resolver


async def run_scan(
    job: Job,
    *,
    resolve: Resolver = system_resolver,
    backend: PinnedBackend | None = None,
    connect: Connector = open_connection,
) -> dict[str, Any]:
    try:
        # Steps 0 + 1: safety gate on every hop, then reachability.
        page = await fetch_page(job.url, job.emit, resolve, backend)
        # The page in a real browser: what a visitor sees, with screenshots as proof.
        await job.emit("Opening the page in a real browser, on a phone-sized screen")
        async with BrowserSession(job.files_dir, resolve=resolve, connect=connect) as browser:
            home = await browser.open_page(page.final_url, "home")
            network = browser.network()
    except ScanStopped as stop:
        await job.emit(stop.message, {"reason": stop.reason})
        return {"outcome": "stopped", "reason": stop.reason, "message": stop.message, "evidence": stop.evidence}

    facts = home["facts"]
    await job.emit(
        f"Read {home['url']}: {facts['word_count']} words, {len(facts['links'])} links, screenshots saved",
        {"screenshots": home["screenshots"]},
    )
    unsafe = sorted({r["host"] for r in network["refused"] if r["reason"] == "unsafe_url"})
    if unsafe:
        await job.emit(f"Blocked the page from connecting to {len(unsafe)} private or non-web address(es)", {"hosts": unsafe})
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
        "words": {"raw_html": html_word_count(page.body), "in_browser": facts["word_count"]},
        "note": "Later scan steps not built yet",
    }
