"""The scan pipeline (DESIGN.md section 4). Steps are added one at a time."""

from typing import Any

from .errors import ScanStopped
from .fetch import fetch_page, hop_view
from .jobs import Job


async def run_scan(job: Job) -> dict[str, Any]:
    try:
        # Steps 0 + 1: safety gate on every hop, then reachability.
        page = await fetch_page(job.url, job.emit)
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
        "note": "Later scan steps not built yet",
    }
