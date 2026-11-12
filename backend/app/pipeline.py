"""The scan pipeline (DESIGN.md section 4). Steps are added one at a time; for now it is a skeleton."""

from typing import Any

from .jobs import Job


async def run_scan(job: Job) -> dict[str, Any]:
    await job.emit(f"Received {job.url} ({job.mode} mode)")
    return {"url": job.url, "mode": job.mode.value, "note": "Scan steps not implemented yet"}
