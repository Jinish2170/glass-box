"""The scan pipeline (DESIGN.md section 4). Steps are added one at a time."""

from typing import Any

from .errors import ScanStopped
from .jobs import Job
from .url_safety import check_url


async def run_scan(job: Job) -> dict[str, Any]:
    try:
        safe = await check_url(job.url)
        await job.emit(f"Address is safe to visit: {safe.url}", {"url": safe.url, "addresses": list(safe.addresses)})
    except ScanStopped as stop:
        await job.emit(stop.message, {"reason": stop.reason})
        return {"outcome": "stopped", "reason": stop.reason, "message": stop.message}
    return {"outcome": "incomplete", "url": safe.url, "mode": job.mode.value, "note": "Later scan steps not built yet"}
