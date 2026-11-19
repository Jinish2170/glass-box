import os
import re
import tempfile
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.sse import EventSourceResponse, ServerSentEvent
from pydantic import BaseModel, ConfigDict, Field

from .jobs import Job, JobRunner, JobStatus, JobStore, Pipeline, QueueFull
from .modes import MODE_LIMITS, ModeLimits, ScanMode
from .pipeline import run_scan
from . import tracing

load_dotenv(Path(__file__).resolve().parent.parent / ".env")  # API keys; real environment variables win

FILE_NAME = re.compile(r"[a-z0-9-]+\.jpg")  # names the pipeline gives evidence files; no slashes, no "..".


class ScanRequest(BaseModel):
    url: str = Field(min_length=1, max_length=2048)
    mode: ScanMode = ScanMode.QUICK


class ScanCreated(BaseModel):
    job_id: str
    status: JobStatus


class EventView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    seq: int
    at: datetime
    type: str
    message: str
    data: dict[str, Any] | None = None


class JobView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    url: str
    mode: ScanMode
    status: JobStatus
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    events: list[EventView]
    result: dict[str, Any] | None
    error: str | None


def create_app(pipeline: Pipeline = run_scan, limits: Mapping[ScanMode, ModeLimits] = MODE_LIMITS) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        tracing.setup()
        # Jobs live in memory, so their files only need to last as long as this process.
        with tempfile.TemporaryDirectory(prefix="glassbox-scans-") as files_root:
            store = JobStore(Path(files_root))
            app.state.store = store
            app.state.runner = JobRunner(store, pipeline, limits=limits)
            yield
            await app.state.runner.shutdown()

    app = FastAPI(title="Glass Box API", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[o.strip() for o in os.getenv("FRONTEND_ORIGIN", "http://localhost:3000").split(",") if o.strip()],
        # Vercel preview deploys get a new origin each time, so they can only be allowed by pattern.
        allow_origin_regex=os.getenv("FRONTEND_ORIGIN_REGEX") or None,
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )

    def get_job(job_id: str, request: Request) -> Job:
        job = request.app.state.store.get(job_id)
        if job is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Scan not found")
        return job

    @app.get("/api/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.post("/api/scans", status_code=status.HTTP_202_ACCEPTED)
    async def create_scan(body: ScanRequest, request: Request) -> ScanCreated:
        try:
            job = await request.app.state.runner.submit(body.url, body.mode)
        except QueueFull:
            raise HTTPException(
                status.HTTP_503_SERVICE_UNAVAILABLE,
                "Too many scans waiting, try again shortly",
                headers={"Retry-After": "30"},
            )
        return ScanCreated(job_id=job.id, status=job.status)

    @app.get("/api/scans/{job_id}")
    async def get_scan(job: Annotated[Job, Depends(get_job)]) -> JobView:
        return JobView.model_validate(job)

    @app.get("/api/scans/{job_id}/files/{name}")
    async def scan_file(job: Annotated[Job, Depends(get_job)], name: str) -> FileResponse:
        path = job.files_dir / name
        if not FILE_NAME.fullmatch(name) or not path.is_file():
            raise HTTPException(status.HTTP_404_NOT_FOUND, "File not found")
        return FileResponse(path)

    @app.get("/api/scans/{job_id}/events", response_class=EventSourceResponse)
    async def scan_events(
        job: Annotated[Job, Depends(get_job)],
        last_event_id: Annotated[str | None, Header()] = None,
    ) -> AsyncIterator[ServerSentEvent]:
        # Browsers resend the last id they saw on reconnect, so a dropped connection resumes instead of replaying.
        after = int(last_event_id) if last_event_id and last_event_id.isdigit() else -1
        while True:
            for event in await job.wait_for_events(after):
                yield ServerSentEvent(id=str(event.seq), event=event.type, data=EventView.model_validate(event))
                after = event.seq
            if job.finished and after == len(job.events) - 1:
                return

    return app


app = create_app()
