"""Drives the corpus runner and the API server like a user would, then checks nothing was left running (Linux).

The process under test starts in its own systemd user scope (a cgroup). Chromium starts its own session and drops
our environment variables, and orphans get a new parent, but no process can leave its cgroup: anything still in the
scope after the run is a leak. Other programs' browsers on this machine are never in it.

    uv run python -m evals.harness cli [--only info-cern ...] [--concurrency N] [--save-baseline] [--interrupt-after S]
    uv run python -m evals.harness api --url https://info.cern.ch [--port 8811] [--interrupt-after SECONDS]

--interrupt-after sends Ctrl-C (SIGINT) mid-scan: the runner or server must still clean up its browsers.
Exit status 0 = every check passed.
"""

import argparse
import json
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

from evals.run import load_sites

BACKEND = Path(__file__).resolve().parent.parent
EXIT_GRACE_SECONDS = 30  # time a process gets to shut down after Ctrl-C before it counts as hung


class Checks:
    def __init__(self) -> None:
        self.failed = 0

    def check(self, ok: bool, what: str) -> bool:
        print(f"{'PASS' if ok else 'FAIL'} {what}", flush=True)
        self.failed += not ok
        return ok


class Scope:
    """One systemd user scope holding the process under test and everything it starts."""

    def __init__(self) -> None:
        self.unit = f"glassbox-harness-{uuid.uuid4().hex[:12]}"
        self.cgroup: Path | None = None

    def launch(self, command: list[str]) -> subprocess.Popen:
        print("$", " ".join(command), flush=True)
        scoped = ["systemd-run", "--user", "--scope", "--quiet", "--unit", self.unit, *command]
        process = subprocess.Popen(scoped, cwd=BACKEND)
        deadline = time.monotonic() + 10
        while self.cgroup is None and time.monotonic() < deadline:  # systemd-run joins the scope, then execs
            line = Path(f"/proc/{process.pid}/cgroup").read_text().strip()
            if line.endswith(f"/{self.unit}.scope"):
                self.cgroup = Path("/sys/fs/cgroup") / line.split("::", 1)[1].lstrip("/")
            else:
                time.sleep(0.05)
        assert self.cgroup is not None, f"{self.unit} never started"
        return process

    def processes(self) -> list[str]:
        try:
            pids = (self.cgroup / "cgroup.procs").read_text().split() if self.cgroup else []
        except FileNotFoundError:  # systemd removes the scope once its last process is gone
            return []
        found = []
        for pid in pids:
            try:
                cmd = Path(f"/proc/{pid}/cmdline").read_bytes().replace(b"\0", b" ").decode(errors="replace")
            except OSError:  # exited since the list was read
                continue
            found.append(f"{pid} {cmd[:160]}")
        return found


def wait_for_no_leftovers(scope: Scope, checks: Checks, seconds: float = 10) -> None:
    deadline = time.monotonic() + seconds
    while (left := scope.processes()) and time.monotonic() < deadline:
        time.sleep(0.5)
    checks.check(not left, "no Chromium, Lighthouse or other child process left behind")
    for line in left:
        print(f"  leftover: {line}")


def stop(process: subprocess.Popen, checks: Checks, what: str, scope: Scope) -> None:
    running = scope.processes()
    print(f"  Ctrl-C to {what}; {len(running)} process(es) in its scope:", flush=True)
    for line in running:
        print(f"    {line[:120]}")
    process.send_signal(signal.SIGINT)
    try:
        process.wait(EXIT_GRACE_SECONDS)
        checks.check(True, f"{what} exited {process.returncode} within {EXIT_GRACE_SECONDS}s of Ctrl-C")
    except subprocess.TimeoutExpired:
        checks.check(False, f"{what} still running {EXIT_GRACE_SECONDS}s after Ctrl-C; killed")
        process.kill()
        process.wait()


def run_cli(args: argparse.Namespace, scope: Scope, checks: Checks) -> None:
    label = scope.unit.removeprefix("glassbox-")
    command = [sys.executable, "-m", "evals.run", "--label", label, "--concurrency", str(args.concurrency)]
    for name in args.only or []:
        command += ["--only", name]
    if args.save_baseline:
        command.append("--save-baseline")
    process = scope.launch(command)
    if args.interrupt_after:
        try:
            process.wait(args.interrupt_after)
        except subprocess.TimeoutExpired:
            stop(process, checks, "runner", scope)
        return
    checks.check(process.wait() == 0, "runner exited 0")
    results = BACKEND / "evals" / "results"
    run = json.loads((results / f"{label}.json").read_text())
    wanted = args.only or [site["name"] for site in load_sites()]
    checks.check([r["name"] for r in run["sites"]] == wanted, "results JSON has one record per requested site")
    checks.check((results / f"{label}.md").read_text().startswith("# Corpus run"), "Markdown summary written")
    for record in run["sites"]:
        checks.check(record["match"], f"{record['name']}: {record['outcome']} (expected {record['expected_outcome']})")


def http(url: str, body: dict | None = None, timeout: float = 10) -> tuple[int, dict[str, str], bytes]:
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(url, data, {"Content-Type": "application/json"} if data else {})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return response.status, dict(response.headers), response.read()
    except urllib.error.HTTPError as error:
        return error.code, dict(error.headers), error.read()


def run_api(args: argparse.Namespace, scope: Scope, checks: Checks) -> None:
    with socket.socket() as sock:
        if sock.connect_ex(("127.0.0.1", args.port)) == 0:
            checks.check(False, f"port {args.port} is free")
            return
    base = f"http://127.0.0.1:{args.port}"
    command = [sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(args.port)]
    server = scope.launch(command)
    try:
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline and server.poll() is None:
            try:
                if http(f"{base}/api/health", timeout=1)[0] == 200:
                    break
            except OSError:
                time.sleep(0.2)
        if not checks.check(server.poll() is None and http(f"{base}/api/health")[0] == 200, "server healthy"):
            return
        status, _, body = http(f"{base}/api/scans", {"url": args.url, "mode": "quick"})
        if not checks.check(status == 202, f"POST /api/scans -> {status}"):
            return
        job_id = json.loads(body)["job_id"]
        if args.interrupt_after:
            time.sleep(args.interrupt_after)  # a wall-clock point mid-scan is the condition under test
            return
        final = follow_events(f"{base}/api/scans/{job_id}/events")
        checks.check(final in ("done", "failed"), f"event stream ended with status {final}")
        status, _, body = http(f"{base}/api/scans/{job_id}")
        job = json.loads(body)
        checks.check(status == 200 and job["status"] == final, f"GET job -> {job['status']}")
        result = job["result"] or {}
        print(f"  outcome: {result.get('outcome')} {result.get('reason', '')}")
        shots = (result.get("home") or {}).get("screenshots") or {}
        for name in [shots.get("top"), *(shots.get("full") or [])]:
            if name:
                status, headers, data = http(f"{base}/api/scans/{job_id}/files/{name}")
                checks.check(status == 200 and headers.get("content-type") == "image/jpeg" and data[:2] == b"\xff\xd8",
                             f"screenshot {name} served as JPEG ({len(data)} bytes)")  # fmt: skip
        checks.check(http(f"{base}/api/scans/{job_id}/files/..%2Fx.jpg")[0] == 404, "path traversal refused")
    finally:
        if server.poll() is None:
            stop(server, checks, "server", scope)


def follow_events(url: str) -> str | None:
    """Print the SSE stream until it ends; return the last status seen."""
    final = None
    with urllib.request.urlopen(url, timeout=300) as stream:
        event = None
        for raw in stream:
            line = raw.decode().rstrip("\n")
            if line.startswith("event: "):
                event = line[7:]
            elif line.startswith("data: "):
                data = json.loads(line[6:])
                print(f"  [{event}] {data['message']}", flush=True)
                if event == "status":
                    final = data["data"]["status"]
    return final


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="mode", required=True)
    cli = sub.add_parser("cli", help="run evals.run on the corpus (or --only some sites)")
    cli.add_argument("--only", action="append", metavar="NAME")
    cli.add_argument("--concurrency", type=int, default=1)
    cli.add_argument("--save-baseline", action="store_true")
    api = sub.add_parser("api", help="start the API server, scan one URL, shut down")
    api.add_argument("--url", required=True)
    api.add_argument("--port", type=int, default=8811)
    for each in (cli, api):
        each.add_argument("--interrupt-after", type=float, metavar="SECONDS")
    args = parser.parse_args()

    if not shutil.which("systemd-run"):
        sys.exit("needs systemd-run (a systemd user session) to track every process the run starts")
    scope, checks = Scope(), Checks()
    started = time.monotonic()
    (run_cli if args.mode == "cli" else run_api)(args, scope, checks)
    wait_for_no_leftovers(scope, checks)
    print(f"{'FAILED' if checks.failed else 'OK'}: {checks.failed} failed check(s), {time.monotonic() - started:.0f}s")
    sys.exit(1 if checks.failed else 0)


if __name__ == "__main__":
    main()
