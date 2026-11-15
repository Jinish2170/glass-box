"""Real-site corpus runner (PRODUCT_PLAN.md sections 3 and 5).

Scans every site in sites.json with the real pipeline over the real network, one scan per site, and writes
results/<label>.json plus results/<label>.md. When baseline.json exists, outcome changes and big timing changes
against it are flagged.

    uv run python -m evals.run [--only NAME ...] [--concurrency N] [--tier quick] [--label L] [--save-baseline]
"""

import argparse
import asyncio
import json
import shutil
import subprocess
import sys
import tempfile
import time
import traceback
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from app.jobs import Job
from app.modes import MODE_LIMITS, ScanMode
from app.pipeline import run_scan

EVALS = Path(__file__).resolve().parent
SITES_FILE = EVALS / "sites.json"
RESULTS_DIR = EVALS / "results"
BASELINE_FILE = EVALS / "baseline.json"
TIMING_CHANGE = 0.5  # flag a site whose total time moved by more than 50% ...
TIMING_FLOOR_SECONDS = 2.0  # ... and by at least this much, so 0.4 s -> 0.7 s is not noise in the report

Pipeline = Callable[[Job], Awaitable[dict[str, Any]]]


def load_sites(path: Path = SITES_FILE) -> list[dict[str, Any]]:
    return json.loads(path.read_text())


def outcome_of(result: dict[str, Any]) -> str:
    return f"stopped:{result['reason']}" if result["outcome"] == "stopped" else result["outcome"]


def summarize(site: dict[str, Any], outcome: str, seconds: float, job: Job, result: dict[str, Any] | None,
              error: str | None) -> dict[str, Any]:
    """The facts the corpus tracks for one scan. Pure: everything comes from the pipeline's result and events."""
    record: dict[str, Any] = {
        **{key: site[key] for key in ("name", "url", "expected_type", "condition", "expected_outcome")},
        "outcome": outcome,
        "match": outcome == site["expected_outcome"],
        "seconds": round(seconds, 1),
        "error": error,
        "events": [[round((e.at - job.events[0].at).total_seconds(), 1), e.message] for e in job.events],
    }
    if result and result["outcome"] == "stopped":
        record["stop"] = {"message": result["message"], "evidence": result["evidence"]}
    if result and result["outcome"] == "incomplete":
        speed, seo = result["speed"], result["seo"]
        record |= {
            "final_url": result["final_url"],
            "hops": len(result["hops"]),
            "words": result["words"],
            "links": {"checked": result["links"]["checked"], "problems": len(result["links"]["problems"]),
                      "counts": result["links"]["counts"]},
            "robots_found": seo["robots_txt"]["found"],
            "sitemap_found": seo["sitemap"]["found"],
            "noindex": seo["indexing"]["noindex"],
            "speed": {
                "status": speed["status"],
                "source": speed.get("source"),
                "lab_score": (speed.get("lab") or {}).get("performance_score"),
                "reason": speed.get("reason"),
            },
        }
    return record


async def scan_site(site: dict[str, Any], tier: ScanMode, files_root: Path, pipeline: Pipeline = run_scan,
                    timeout: float | None = None) -> dict[str, Any]:
    """One scan with the same time limit the API's JobRunner enforces for this tier."""
    limit = MODE_LIMITS[tier].max_seconds if timeout is None else timeout
    job = Job(id=site["name"], url=site["url"], mode=tier, files_dir=files_root / site["name"])
    await job.emit(f"corpus: scanning {site['url']}")
    started = time.monotonic()
    result, error = None, None
    try:
        async with asyncio.timeout(limit):
            result = await pipeline(job)
        outcome = outcome_of(result)
    except TimeoutError:
        outcome, error = "timeout", f"exceeded the {tier} limit ({limit:g}s)"
    except Exception as exc:
        outcome = f"error:{type(exc).__name__}"
        error = "".join(traceback.format_exception_only(exc)).strip()[:500]
    return summarize(site, outcome, time.monotonic() - started, job, result, error)


def diff(records: list[dict[str, Any]], baseline: list[dict[str, Any]]) -> list[str]:
    """Human-readable lines for every outcome change and big timing change against the baseline."""
    before = {r["name"]: r for r in baseline}
    lines = []
    for record in records:
        old = before.get(record["name"])
        if old is None:
            lines.append(f"{record['name']}: new site (no baseline)")
            continue
        if old["outcome"] != record["outcome"]:
            lines.append(f"{record['name']}: outcome {old['outcome']} -> {record['outcome']}")
        change = abs(record["seconds"] - old["seconds"])
        if change >= TIMING_FLOOR_SECONDS and change > TIMING_CHANGE * old["seconds"]:
            lines.append(f"{record['name']}: time {old['seconds']}s -> {record['seconds']}s")
    return lines


def markdown(run: dict[str, Any], changes: list[str] | None) -> str:
    records = run["sites"]
    matched = sum(r["match"] for r in records)
    out = [
        f"# Corpus run `{run['label']}`",
        "",
        f"Tier {run['tier']}, commit {run['commit']}, started {run['started_at']}, "
        f"{run['seconds']} s total. Outcome as expected: {matched}/{len(records)}.",
        "",
        "| site | type | condition | expected | actual | ok | s | words raw/browser | link problems "
        "| robots/sitemap | speed |",
        "|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for r in records:
        words = f"{r['words']['raw_html']}/{r['words']['in_browser']}" if "words" in r else ""
        links = f"{r['links']['problems']}/{r['links']['checked']}" if "links" in r else ""
        robots = f"{_yes(r['robots_found'])}/{_yes(r['sitemap_found'])}" if "robots_found" in r else ""
        speed = _speed(r["speed"]) if "speed" in r else ""
        out.append(
            f"| {r['name']} | {r['expected_type']} | {r['condition']} | {r['expected_outcome']} | {r['outcome']} "
            f"| {'yes' if r['match'] else '**NO**'} | {r['seconds']} | {words} | {links} | {robots} | {speed} |"
        )
    mismatches = [r for r in records if not r["match"]]
    if mismatches:
        out += ["", "## Not as expected", ""]
        out += [f"- **{r['name']}** expected `{r['expected_outcome']}`, got `{r['outcome']}`: {_why(r)}"
                for r in mismatches]
    if changes is not None:
        out += ["", "## Changes against baseline", ""]
        out += [f"- {line}" for line in changes] or ["- none"]
    return "\n".join(out) + "\n"


def _yes(flag: bool) -> str:
    return "yes" if flag else "no"


def _speed(speed: dict[str, Any]) -> str:
    return f"{speed['status']} {speed['lab_score']}" if speed["status"] == "checked" else speed["status"]


def _why(record: dict[str, Any]) -> str:
    if record.get("error"):
        return record["error"].replace("\n", " ")[:200]
    if "stop" in record:
        return record["stop"]["message"]
    return f"scan finished, final URL {record.get('final_url')}, {record['words']['in_browser']} words in browser"


def _commit() -> str:
    done = subprocess.run(["git", "rev-parse", "--short", "HEAD"], capture_output=True, text=True, cwd=EVALS)
    return done.stdout.strip() or "unknown"


async def run_corpus(sites: list[dict[str, Any]], tier: ScanMode, concurrency: int, label: str) -> dict[str, Any]:
    RESULTS_DIR.mkdir(exist_ok=True)
    run: dict[str, Any] = {"label": label, "tier": tier.value, "commit": _commit(),
                           "started_at": datetime.now(UTC).isoformat(timespec="seconds"), "seconds": 0, "sites": []}
    slots = asyncio.Semaphore(concurrency)
    started = time.monotonic()
    files_root = Path(tempfile.mkdtemp(prefix="glassbox-corpus-"))

    async def one(site: dict[str, Any]) -> None:
        async with slots:
            print(f"start {site['name']} {site['url']}", flush=True)
            record = await scan_site(site, tier, files_root)
        run["sites"].append(record)
        run["seconds"] = round(time.monotonic() - started, 1)
        _write_json(RESULTS_DIR / f"{label}.json", run)  # after every site, so an interrupted run keeps its results
        mark = "ok " if record["match"] else "BAD"
        print(f"{mark} {record['name']}: {record['outcome']} (expected {record['expected_outcome']}) "
              f"{record['seconds']}s", flush=True)

    try:
        await asyncio.gather(*(one(site) for site in sites))
    finally:
        shutil.rmtree(files_root, ignore_errors=True)
    order = {site["name"]: i for i, site in enumerate(sites)}
    run["sites"].sort(key=lambda r: order[r["name"]])
    return run


def _write_json(path: Path, data: Any) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
    tmp.replace(path)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--only", action="append", metavar="NAME", help="scan only this site (repeatable)")
    parser.add_argument("--concurrency", type=int, default=2)
    parser.add_argument("--tier", type=ScanMode, choices=list(ScanMode), default=ScanMode.QUICK)
    parser.add_argument("--label", help="results file name (default: <tier>-<UTC time>)")
    parser.add_argument("--save-baseline", action="store_true", help="also write this run to baseline.json")
    args = parser.parse_args()

    sites = load_sites()
    if args.only:
        unknown = set(args.only) - {site["name"] for site in sites}
        if unknown:
            parser.error(f"unknown site(s): {', '.join(sorted(unknown))}")
        if args.save_baseline:
            parser.error("--save-baseline needs the full corpus, not --only")
        sites = [site for site in sites if site["name"] in args.only]
    label = args.label or f"{args.tier}-{datetime.now(UTC):%Y%m%d-%H%M%S}"

    # Same environment as the API server (app/main.py): the speed check reads PAGESPEED_API_KEY.
    load_dotenv(EVALS.parent / ".env")
    try:
        run = asyncio.run(run_corpus(sites, args.tier, args.concurrency, label))
    except KeyboardInterrupt:
        sys.exit(f"interrupted; finished sites are in {RESULTS_DIR / label}.json")
    baseline = json.loads(BASELINE_FILE.read_text())["sites"] if BASELINE_FILE.exists() else None
    changes = diff(run["sites"], baseline) if baseline is not None else None

    _write_json(RESULTS_DIR / f"{label}.json", run)
    summary = markdown(run, changes)
    (RESULTS_DIR / f"{label}.md").write_text(summary)
    if args.save_baseline:
        _write_json(BASELINE_FILE, run)
    print(summary)
    print(f"wrote {RESULTS_DIR / label}.json and .md" + (" and baseline.json" if args.save_baseline else ""))


if __name__ == "__main__":
    main()
