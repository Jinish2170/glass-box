"""Score a finished scan with the finding checks, and optionally put the scores on its trace in Phoenix.

    uv run python -m evals.score_scan SCAN_ID [--api http://127.0.0.1:8832] [--phoenix http://localhost:6006]

With --phoenix, each check becomes an annotation on the scan's trace (found through the scan id, which is the
trace's session id), so the scores show next to the trace in the Phoenix UI. Exit status 1 if any check fails.
"""

import argparse
import json
import sys
import urllib.request
from typing import Any

from evals.finding_checks import score_result

PROJECT = "glass-box"


def get(url: str) -> Any:
    return json.load(urllib.request.urlopen(url, timeout=30))


def post(url: str, body: dict[str, Any]) -> None:
    request = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json"})
    urllib.request.urlopen(request, timeout=30).read()


def trace_id_of(phoenix: str, scan_id: str) -> str | None:
    spans = get(f"{phoenix}/v1/projects/{PROJECT}/spans?limit=1000")["data"]
    return next((s["context"]["trace_id"] for s in spans if s["attributes"].get("session.id") == scan_id and s["name"] == "scan"), None)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("scan_id")
    parser.add_argument("--api", default="http://127.0.0.1:8832")
    parser.add_argument("--phoenix")
    args = parser.parse_args()
    result = get(f"{args.api}/api/scans/{args.scan_id}")["result"]
    if not result or "findings" not in result:
        print(f"no findings to score (outcome: {(result or {}).get('outcome')})")
        return 1
    scores = score_result(result)
    for score in scores:
        print(f"{'PASS' if score.passed else 'FAIL'}  {score.name}  {score.value:.0%}  {score.explanation}")
    if args.phoenix:
        trace_id = trace_id_of(args.phoenix, args.scan_id)
        if not trace_id:
            print("no trace found for this scan in Phoenix (was tracing on when it ran?)")
            return 1
        post(f"{args.phoenix}/v1/trace_annotations", {"data": [
            {"name": s.name, "annotator_kind": "CODE", "trace_id": trace_id, "identifier": s.name,
             "result": {"label": "pass" if s.passed else "fail", "score": s.value, "explanation": s.explanation}}
            for s in scores
        ]})  # fmt: skip
        print(f"posted {len(scores)} annotations to trace {trace_id}")
    return 0 if all(s.passed for s in scores) else 1


if __name__ == "__main__":
    sys.exit(main())
