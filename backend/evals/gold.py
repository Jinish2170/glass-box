"""Build the usefulness gold set: a fixed sample of real AI review findings to label by hand (evals/rubric.md).

    uv run python -m evals.gold [--experiment reply-cap-x3] [--per-site 9] [--seed 7]

Findings come from a saved Phoenix experiment, so the sample is what the agent really wrote. Per site, near-duplicate
titles are dropped, then a seeded random sample is taken and split alternately into `test` (for the reported agreement, the larger
half) and `dev` (for tuning the judge). Writes evals/gold_set.json; labels go to evals/gold_labels.json.
"""

import argparse
import json
import random
import re
import urllib.request
from pathlib import Path
from typing import Any

from app.agent import _MISSING, resolve
from evals.finding_checks import evidence_of
from evals.run import load_sites

HERE = Path(__file__).resolve().parent
GOLD_SET = HERE / "gold_set.json"
PHOENIX = "http://localhost:6006/v1"
DATASET = "glass-box-sites"
VALUE_CHARS = 600  # cited values longer than this are cut for display and for the judge


def _get(path: str) -> Any:
    with urllib.request.urlopen(PHOENIX + path, timeout=60) as response:
        return json.load(response)


def _words(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", text.lower()))


def _similar(a: str, b: str) -> bool:
    wa, wb = _words(a), _words(b)
    return bool(wa | wb) and len(wa & wb) / len(wa | wb) >= 0.8


def short(value: Any) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text if len(text) <= VALUE_CHARS else text[:VALUE_CHARS] + " …"


def cited_value_at(evidence: dict[str, Any], ref: str, value: Any) -> dict[str, Any]:
    """One cited value, plus the record it sits in when the value alone cannot be read (`links.3.above_fold` -> the
    link itself), so a labeller or the judge can tell what the value is about."""
    item = {"ref": ref, "value": short(value)}
    parent_ref = ref.removeprefix("checks.").rpartition(".")[0]
    if parent_ref and not isinstance(value, (dict, list)):
        parent = resolve(evidence, parent_ref)
        if parent is not _MISSING and isinstance(parent, dict):
            item["context"] = short({k: v for k, v in parent.items() if not isinstance(v, (dict, list)) or k == "box"})
    return item


def cited_value(evidence: dict[str, Any], citation: dict[str, Any]) -> dict[str, Any]:
    return cited_value_at(evidence, citation["ref"], citation["value"])


def fetch_findings(experiment: str) -> list[dict[str, Any]]:
    """Every finding of every run of `experiment`, with the site it came from."""
    dataset = next(d for d in _get("/datasets")["data"] if d["name"] == DATASET)
    found = next(e for e in _get(f"/datasets/{dataset['id']}/experiments")["data"] if e.get("name") == experiment)
    examples = {e["id"]: e for e in _get(f"/datasets/{dataset['id']}/examples")["data"]["examples"]}
    sites = {s["name"]: s for s in load_sites()}
    out = []
    for run in _get(f"/experiments/{found['id']}/runs")["data"]:
        name = examples[run["dataset_example_id"]]["input"]["name"]
        evidence = evidence_of(run["output"]) if (run["output"] or {}).get("findings") else {}
        for finding in (run["output"] or {}).get("findings") or []:
            citations = [finding["evidence"], *finding.get("also_cites", [])]
            out.append(
                {
                    "site": name,
                    "url": sites[name]["url"],
                    "type": sites[name]["expected_type"],
                    "repetition": run["repetition_number"],
                    "area": finding["area"],
                    "title": finding["title"],
                    "impact": finding["impact"],
                    "fix": finding["fix"],
                    "evidence": [cited_value(evidence, c) for c in citations],
                }
            )
    return out


def sample(findings: list[dict[str, Any]], per_site: int, seed: int) -> list[dict[str, Any]]:
    rng = random.Random(seed)
    chosen: list[dict[str, Any]] = []
    for site in sorted({f["site"] for f in findings}):
        pool: list[dict[str, Any]] = []
        for f in findings:
            if f["site"] == site and not any(_similar(f["title"], g["title"]) for g in pool):
                pool.append(f)
        picked = rng.sample(pool, min(per_site, len(pool)))
        for i, f in enumerate(picked):
            chosen.append({"id": f"{site}-{i + 1:02d}", "split": "test" if i % 2 == 0 else "dev", **f})
    return chosen


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--experiment", default="reply-cap-x3")
    parser.add_argument("--per-site", type=int, default=9)
    parser.add_argument("--seed", type=int, default=7)
    args = parser.parse_args()
    findings = fetch_findings(args.experiment)
    gold = sample(findings, args.per_site, args.seed)
    GOLD_SET.write_text(json.dumps({"experiment": args.experiment, "seed": args.seed, "findings": gold}, indent=2, ensure_ascii=False))
    dev = sum(f["split"] == "dev" for f in gold)
    print(f"{len(findings)} findings in {args.experiment}; sampled {len(gold)} ({dev} dev, {len(gold) - dev} test) -> {GOLD_SET}")


if __name__ == "__main__":
    main()
