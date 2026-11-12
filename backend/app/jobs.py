"""Background scan jobs: the user gets a job id immediately and follows progress (DESIGN.md section 10)."""

import asyncio
import logging
import shutil
import uuid
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime
from enum import StrEnum
from pathlib import Path
from typing import Any

from .modes import MODE_LIMITS, ModeLimits, ScanMode

log = logging.getLogger(__name__)


class JobStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    DONE = "done"
    FAILED = "failed"


@dataclass
class JobEvent:
    seq: int
    at: datetime
    type: str  # "status" or "progress"
    message: str
    data: dict[str, Any] | None = None


@dataclass
class Job:
    id: str
    url: str
    mode: ScanMode
    files_dir: Path  # screenshots and other evidence files; created when the first file is saved
    status: JobStatus = JobStatus.QUEUED
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    started_at: datetime | None = None
    finished_at: datetime | None = None
    events: list[JobEvent] = field(default_factory=list)
    result: dict[str, Any] | None = None
    error: str | None = None
    # Wakes up everyone streaming this job's events when something new is recorded.
    changed: asyncio.Condition = field(default_factory=asyncio.Condition, repr=False)

    @property
    def finished(self) -> bool:
        return self.status in (JobStatus.DONE, JobStatus.FAILED)

    async def emit(self, message: str, data: dict[str, Any] | None = None) -> None:
        """Record a progress step."""
        async with self.changed:
            self._append("progress", message, data)

    async def set_status(
        self,
        status: JobStatus,
        message: str,
        *,
        result: dict[str, Any] | None = None,
        error: str | None = None,
    ) -> None:
        # Everything changes under one lock, so a reader never sees a status without its result or event.
        async with self.changed:
            now = datetime.now(UTC)
            if status is JobStatus.RUNNING:
                self.started_at = now
            if status in (JobStatus.DONE, JobStatus.FAILED):
                self.finished_at = now
            self.status, self.result, self.error = status, result, error
            self._append("status", message, {"status": status.value})

    async def wait_for_events(self, after_seq: int) -> list[JobEvent]:
        """Wait until there are events newer than `after_seq` (-1 = from the start) or the job has finished."""
        async with self.changed:
            await self.changed.wait_for(lambda: len(self.events) > after_seq + 1 or self.finished)
            return self.events[after_seq + 1 :]

    def _append(self, type: str, message: str, data: dict[str, Any] | None) -> None:
        # Caller must hold self.changed.
        self.events.append(JobEvent(len(self.events), datetime.now(UTC), type, message, data))
        self.changed.notify_all()


class JobStore:
    """In-memory only for now: jobs are lost on restart (a database comes later)."""

    def __init__(self, files_root: Path, max_jobs: int = 500) -> None:
        self._jobs: dict[str, Job] = {}
        self._files_root = files_root
        self._max_jobs = max_jobs

    def create(self, url: str, mode: ScanMode) -> Job:
        self._evict_oldest_finished()
        # A random 128-bit id is unguessable, so knowing the id is what grants access to a report.
        job_id = uuid.uuid4().hex
        job = Job(id=job_id, url=url, mode=mode, files_dir=self._files_root / job_id)
        self._jobs[job.id] = job
        return job

    def get(self, job_id: str) -> Job | None:
        return self._jobs.get(job_id)

    def _evict_oldest_finished(self) -> None:
        excess = len(self._jobs) - self._max_jobs + 1
        if excess <= 0:
            return
        finished = sorted((j for j in self._jobs.values() if j.finished), key=lambda j: j.created_at)
        for job in finished[:excess]:
            del self._jobs[job.id]
            shutil.rmtree(job.files_dir, ignore_errors=True)


Pipeline = Callable[[Job], Awaitable[dict[str, Any]]]


class QueueFull(Exception):
    pass


class JobRunner:
    """Runs scans in the background, a few at a time; refuses new work when the waiting line is full."""

    def __init__(
        self,
        store: JobStore,
        pipeline: Pipeline,
        *,
        max_concurrent: int = 2,
        max_waiting: int = 20,
        limits: Mapping[ScanMode, ModeLimits] = MODE_LIMITS,
    ) -> None:
        self._store = store
        self._pipeline = pipeline
        self._slots = asyncio.Semaphore(max_concurrent)
        self._max_waiting = max_waiting
        self._waiting = 0
        self._limits = limits
        # Keep references so running tasks are not garbage-collected mid-scan.
        self._tasks: set[asyncio.Task[None]] = set()

    async def submit(self, url: str, mode: ScanMode) -> Job:
        if self._waiting >= self._max_waiting:
            raise QueueFull
        job = self._store.create(url, mode)
        await job.set_status(JobStatus.QUEUED, "Waiting for a free scanner")
        self._waiting += 1
        task = asyncio.create_task(self._run(job), name=f"scan-{job.id}")
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)
        return job

    async def shutdown(self) -> None:
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)

    async def _run(self, job: Job) -> None:
        try:
            await self._slots.acquire()
        except asyncio.CancelledError:
            self._waiting -= 1
            await job.set_status(JobStatus.FAILED, "Scan cancelled", error="Server shutting down")
            raise
        self._waiting -= 1
        limit = self._limits[job.mode].max_seconds
        try:
            await job.set_status(JobStatus.RUNNING, "Scan started")
            async with asyncio.timeout(limit):
                result = await self._pipeline(job)
            await job.set_status(JobStatus.DONE, "Scan complete", result=result)
        except TimeoutError:
            await job.set_status(
                JobStatus.FAILED, "Scan timed out", error=f"Scan exceeded the {job.mode} mode time limit ({limit:g}s)"
            )
        except asyncio.CancelledError:
            await job.set_status(JobStatus.FAILED, "Scan cancelled", error="Server shutting down")
            raise
        except Exception:
            log.exception("Scan %s failed", job.id)
            # Internal details stay in the server log; the user sees a generic message.
            await job.set_status(JobStatus.FAILED, "Scan failed", error="Internal error during scan")
        finally:
            self._slots.release()
