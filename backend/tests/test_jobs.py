import asyncio
import json
import time

import pytest
from fastapi.testclient import TestClient

from app.jobs import Job, JobRunner, JobStatus, JobStore, QueueFull
from app.main import create_app
from app.modes import ModeLimits, ScanMode

FAST_LIMITS = {mode: ModeLimits(max_pages=1, max_seconds=0.5, max_steps=1, max_tokens=1) for mode in ScanMode}
LONG_LIMITS = {mode: ModeLimits(max_pages=1, max_seconds=30, max_steps=1, max_tokens=1) for mode in ScanMode}


async def ok_pipeline(job: Job) -> dict:
    await job.emit("step one")
    return {"ok": True}


def make_client(pipeline=ok_pipeline, limits=FAST_LIMITS) -> TestClient:
    return TestClient(create_app(pipeline=pipeline, limits=limits))


def start_scan(client: TestClient) -> str:
    response = client.post("/api/scans", json={"url": "example.com", "mode": "quick"})
    assert response.status_code == 202
    return response.json()["job_id"]


def wait_until_finished(client: TestClient, job_id: str, timeout: float = 5.0) -> dict:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        body = client.get(f"/api/scans/{job_id}").json()
        if body["status"] in ("done", "failed"):
            return body
        time.sleep(0.02)
    raise AssertionError("scan did not finish in time")


def parse_sse(text: str) -> list[dict]:
    events = []
    for block in text.strip().split("\n\n"):
        fields = dict(line.split(": ", 1) for line in block.splitlines() if not line.startswith(":"))
        if fields:
            events.append({"id": fields["id"], "event": fields["event"], "data": json.loads(fields["data"])})
    return events


def test_scan_runs_in_background_and_reports_result():
    with make_client() as client:
        job = wait_until_finished(client, start_scan(client))
    assert job["status"] == "done"
    assert job["result"] == {"ok": True}
    assert job["error"] is None
    assert [e["message"] for e in job["events"]] == [
        "Waiting for a free scanner",
        "Scan started",
        "step one",
        "Scan complete",
    ]
    assert [e["seq"] for e in job["events"]] == [0, 1, 2, 3]


def test_unknown_job_is_404():
    with make_client() as client:
        assert client.get("/api/scans/nope").status_code == 404
        assert client.get("/api/scans/nope/events").status_code == 404


def test_cors_allows_listed_origins_and_preview_pattern(monkeypatch):
    monkeypatch.setenv("FRONTEND_ORIGIN", "https://glass-box.vercel.app, https://glassbox.dev")
    monkeypatch.setenv("FRONTEND_ORIGIN_REGEX", r"https://glass-box-[a-z0-9]+-team\.vercel\.app")
    with make_client() as client:
        def allowed(origin: str) -> str | None:
            return client.get("/api/health", headers={"Origin": origin}).headers.get("access-control-allow-origin")

        assert allowed("https://glass-box.vercel.app") == "https://glass-box.vercel.app"
        assert allowed("https://glassbox.dev") == "https://glassbox.dev"
        assert allowed("https://glass-box-a1b2c3-team.vercel.app") == "https://glass-box-a1b2c3-team.vercel.app"
        assert allowed("https://glass-box-a1b2c3-team.vercel.app.evil.com") is None
        assert allowed("https://evil.com") is None


@pytest.mark.parametrize("body", [{"url": ""}, {"url": "example.com", "mode": "turbo"}, {"mode": "quick"}])
def test_invalid_requests_are_rejected(body):
    with make_client() as client:
        assert client.post("/api/scans", json=body).status_code == 422


def test_slow_scan_fails_with_time_limit():
    async def slow(job: Job) -> dict:
        await asyncio.sleep(10)
        return {}

    with make_client(pipeline=slow) as client:
        job = wait_until_finished(client, start_scan(client))
    assert job["status"] == "failed"
    assert job["error"] == "Scan exceeded the quick mode time limit (0.5s)"


def test_crash_reports_generic_error_only():
    async def broken(job: Job) -> dict:
        raise RuntimeError("secret internal detail")

    with make_client(pipeline=broken) as client:
        job = wait_until_finished(client, start_scan(client))
    assert job["status"] == "failed"
    assert job["error"] == "Internal error during scan"
    assert "secret" not in json.dumps(job)


def test_event_stream_follows_a_running_scan():
    async def stepwise(job: Job) -> dict:
        for i in range(3):
            await asyncio.sleep(0.05)
            await job.emit(f"step {i}")
        return {}

    with make_client(pipeline=stepwise) as client:
        job_id = start_scan(client)
        with client.stream("GET", f"/api/scans/{job_id}/events") as response:
            assert response.headers["content-type"].startswith("text/event-stream")
            events = parse_sse(response.read().decode())
    assert [e["data"]["message"] for e in events][-4:] == ["step 0", "step 1", "step 2", "Scan complete"]
    assert events[-1]["event"] == "status"
    assert events[-1]["data"]["data"] == {"status": "done"}


def test_event_stream_resumes_after_last_event_id():
    with make_client() as client:
        job_id = start_scan(client)
        wait_until_finished(client, job_id)
        with client.stream("GET", f"/api/scans/{job_id}/events") as response:
            assert [e["id"] for e in parse_sse(response.read().decode())] == ["0", "1", "2", "3"]
        with client.stream("GET", f"/api/scans/{job_id}/events", headers={"Last-Event-ID": "1"}) as response:
            assert [e["id"] for e in parse_sse(response.read().decode())] == ["2", "3"]


def test_runner_limits_concurrency_and_rejects_when_line_is_full(tmp_path):
    async def scenario():
        gate = asyncio.Event()
        running = peak = 0

        async def blocked(job: Job) -> dict:
            nonlocal running, peak
            running += 1
            peak = max(peak, running)
            await gate.wait()
            running -= 1
            return {}

        runner = JobRunner(JobStore(tmp_path), blocked, max_concurrent=2, max_waiting=2, limits=LONG_LIMITS)
        jobs = [await runner.submit("example.com", ScanMode.QUICK) for _ in range(2)]
        await asyncio.sleep(0.01)  # first two take both slots
        jobs += [await runner.submit("example.com", ScanMode.QUICK) for _ in range(2)]
        await asyncio.sleep(0.01)
        with pytest.raises(QueueFull):
            await runner.submit("example.com", ScanMode.QUICK)
        assert [j.status for j in jobs] == [JobStatus.RUNNING, JobStatus.RUNNING, JobStatus.QUEUED, JobStatus.QUEUED]

        gate.set()
        await asyncio.sleep(0.05)
        assert all(j.status is JobStatus.DONE for j in jobs)
        assert peak == 2

    asyncio.run(scenario())


def test_shutdown_fails_running_and_waiting_scans(tmp_path):
    async def scenario():
        async def forever(job: Job) -> dict:
            await asyncio.Event().wait()
            return {}

        runner = JobRunner(JobStore(tmp_path), forever, max_concurrent=1, limits=LONG_LIMITS)
        running = await runner.submit("example.com", ScanMode.QUICK)
        waiting = await runner.submit("example.com", ScanMode.QUICK)
        await asyncio.sleep(0.01)
        await runner.shutdown()
        for job in (running, waiting):
            assert job.status is JobStatus.FAILED
            assert job.error == "Server shutting down"

    asyncio.run(scenario())


def test_store_evicts_only_oldest_finished_jobs(tmp_path):
    store = JobStore(tmp_path, max_jobs=2)
    a = store.create("a.com", ScanMode.QUICK)
    a.status = JobStatus.DONE
    b = store.create("b.com", ScanMode.QUICK)
    for job in (a, b):
        job.files_dir.mkdir()
        (job.files_dir / "home-top.jpg").write_bytes(b"jpeg")
    c = store.create("c.com", ScanMode.QUICK)  # over the cap: evicts finished "a", files included
    assert store.get(a.id) is None
    assert not a.files_dir.exists()
    assert store.get(b.id) is b and store.get(c.id) is c
    assert (b.files_dir / "home-top.jpg").exists()
    d = store.create("d.com", ScanMode.QUICK)  # nothing finished to evict: unfinished jobs are kept
    assert all(store.get(j.id) is j for j in (b, c, d))
