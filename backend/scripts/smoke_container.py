"""Smoke test for a running backend: the local container or the deployed Space.

    python scripts/smoke_container.py --base-url http://127.0.0.1:8814 --container glass-box-smoke --out /tmp/smoke

Checks health, a real Quick scan streamed over SSE, the screenshot download, and CORS for --origin. With --container
it also checks inside the container: non-root user, both Chromium builds launch, Node and Lighthouse run.
Standard library only, so it runs with any Python 3.12.
"""

import argparse
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

CHROMIUM_PROBE = """
import asyncio
from playwright.async_api import async_playwright

async def main():
    async with async_playwright() as p:
        for channel in (None, "chromium"):
            browser = await p.chromium.launch(channel=channel)
            page = await browser.new_page()
            await page.set_content("<p>ok</p>")
            print(channel or "headless-shell", browser.version, await page.inner_text("p"))
            await browser.close()

asyncio.run(main())
"""

failures: list[str] = []


def check(ok: bool, label: str, detail: str = "") -> bool:
    print(f"{'PASS' if ok else 'FAIL'} {label}" + (f": {detail}" if detail else ""))
    if not ok:
        failures.append(label)
    return ok


def request(url: str, method: str = "GET", body: dict | None = None, headers: dict | None = None, timeout: float = 30):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method, headers={"Content-Type": "application/json", **(headers or {})})
    try:
        return urllib.request.urlopen(req, timeout=timeout)
    except urllib.error.HTTPError as error:
        return error


def stream_events(url: str, timeout: float) -> list[dict]:
    events, fields = [], {}
    with urllib.request.urlopen(url, timeout=timeout) as response:
        for raw in response:
            line = raw.decode().rstrip("\r\n")
            if not line:
                if "data" in fields:
                    event = json.loads(fields["data"])
                    events.append(event)
                    print(f"  sse {fields.get('event')}#{fields.get('id')}: {event['message']}")
                fields = {}
            elif not line.startswith(":"):
                name, _, value = line.partition(":")
                fields[name] = value.removeprefix(" ")
    return events


def in_container(container: str, *command: str) -> subprocess.CompletedProcess:
    return subprocess.run(["docker", "exec", container, *command], capture_output=True, text=True, timeout=120)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="http://127.0.0.1:8814")
    parser.add_argument("--url", default="https://example.com", help="site to scan")
    parser.add_argument("--origin", help="frontend origin that CORS must allow")
    parser.add_argument("--container", help="docker container name, for the in-container checks")
    parser.add_argument("--out", type=Path, help="where to save the downloaded screenshot")
    parser.add_argument("--scan-timeout", type=float, default=240)
    args = parser.parse_args()
    api = args.base_url.rstrip("/") + "/api"

    with request(f"{api}/health") as response:
        check(response.status == 200 and json.load(response) == {"status": "ok"}, "health")

    if args.origin:
        with request(f"{api}/health", headers={"Origin": args.origin}) as response:
            allowed = response.headers.get("access-control-allow-origin")
            check(allowed == args.origin, "cors allows frontend origin", str(allowed))

    started = time.monotonic()
    with request(f"{api}/scans", "POST", {"url": args.url, "mode": "quick"}) as response:
        created = json.load(response)
        if not check(response.status == 202, "scan accepted", json.dumps(created)):
            return 1
    job_id = created["job_id"]

    events = stream_events(f"{api}/scans/{job_id}/events", args.scan_timeout)
    statuses = [e["data"]["status"] for e in events if e["type"] == "status"]
    check(statuses[-1:] == ["done"], "sse stream ends with done", f"{statuses} in {time.monotonic() - started:.0f}s")
    check([e["seq"] for e in events] == list(range(len(events))), "sse events in order, none missing")

    with request(f"{api}/scans/{job_id}") as response:
        job = json.load(response)
    result = job.get("result") or {}
    check(result.get("outcome") == "incomplete", "scan result", f"outcome={result.get('outcome')} error={job.get('error')}")
    speed = result.get("speed") or {}
    check(speed.get("status") == "checked", "speed check", f"{speed.get('source')} {speed.get('status')} "
          f"score={(speed.get('lab') or {}).get('performance_score')} {speed.get('reason', '')}")  # fmt: skip

    top = ((result.get("home") or {}).get("screenshots") or {}).get("top")
    if check(bool(top), "screenshot listed", str(top)):
        with request(f"{api}/scans/{job_id}/files/{top}") as response:
            image = response.read()
            check(response.status == 200 and response.headers.get_content_type() == "image/jpeg"
                  and image[:2] == b"\xff\xd8", "screenshot download", f"{len(image)} bytes")  # fmt: skip
        if args.out:
            args.out.mkdir(parents=True, exist_ok=True)
            (args.out / top).write_bytes(image)
        with request(f"{api}/scans/{job_id}/files/..%2F..%2Fetc%2Fpasswd") as response:
            check(response.status == 404, "file route refuses path traversal", str(response.status))

    if args.container:
        uid = in_container(args.container, "id", "-u").stdout.strip()
        check(uid not in ("", "0"), "container user is non-root", f"uid={uid}")
        probe = in_container(args.container, "python", "-c", CHROMIUM_PROBE)
        check(probe.returncode == 0 and probe.stdout.count(" ok") == 2, "both chromium builds launch",
              (probe.stdout + probe.stderr).strip().replace("\n", " | ")[-300:])  # fmt: skip
        lighthouse = in_container(args.container, "lighthouse/node_modules/.bin/lighthouse", "--version")
        check(lighthouse.returncode == 0, "lighthouse runs", lighthouse.stdout.strip() or lighthouse.stderr[-200:])
        check(in_container(args.container, "test", "!", "-e", "/app/.env").returncode == 0, "no .env in image")

    print("FAILED: " + ", ".join(failures) if failures else "ALL PASSED")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
