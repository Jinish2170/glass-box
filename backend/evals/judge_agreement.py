"""Does the LLM judge agree with a set of reference labels? Run the judge over the gold set and compare, per criterion.

    uv run python -m evals.judge_agreement --labels evals/reference_labels_claude.json --stratify --split dev

Reference labels: evals/gold_labels.json holds a person's labels; evals/reference_labels_claude.json holds labels from
a stronger model (Claude Opus), kept separate and never merged. Say which one a result used.

Reports, per criterion and for "useful" (all three yes): raw agreement, the yes/no counts on both sides, and Cohen's
kappa with a bootstrap 95% interval. With few negatives kappa swings wildly (the prevalence paradox), so a criterion with
fewer than MIN_NEGATIVES "no" labels is reported as kappa-unreliable and judged on raw agreement and its counts instead.
The judge is trusted for a criterion only when kappa >= 0.6 with enough negatives. Tune on `dev`, report `test` once.

--stratify re-splits the labelled findings by their reference label pattern, so dev and test get a similar share of each
kind of "no" (the original split was random by site and left test with almost none). The split used is saved with the
results. Verdicts are cached by finding, model, effort and prompt, so re-running a split costs nothing.
"""

import argparse
import hashlib
import json
import random
import statistics
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from evals.judge import CRITERIA, SYSTEM, Judge, Verdict, judge_prompt

HERE = Path(__file__).resolve().parent
RESULTS = HERE / "judge_results"
CACHE = RESULTS / "verdict_cache.jsonl"
TRUST_KAPPA = 0.6
MIN_NEGATIVES = 5
BOOTSTRAP = 2000


def cohen_kappa(a: list[bool], b: list[bool]) -> float:
    """Agreement beyond chance between two yes/no raters. 1 = perfect, 0 = chance, negative = worse than chance."""
    n = len(a)
    if n == 0:
        return float("nan")
    observed = sum(x == y for x, y in zip(a, b)) / n
    pa, pb = sum(a) / n, sum(b) / n
    expected = pa * pb + (1 - pa) * (1 - pb)
    return 1.0 if expected == 1 else (observed - expected) / (1 - expected)


def bootstrap_interval(a: list[bool], b: list[bool], seed: int = 0) -> tuple[float, float]:
    rng = random.Random(seed)
    n = len(a)
    values = []
    for _ in range(BOOTSTRAP):
        idx = [rng.randrange(n) for _ in range(n)]
        k = cohen_kappa([a[i] for i in idx], [b[i] for i in idx])
        if k == k:  # skip NaN
            values.append(k)
    values.sort()
    return values[int(0.025 * len(values))], values[int(0.975 * len(values)) - 1]


def compare(reference: list[dict[str, bool]], judge: list[dict[str, bool]]) -> dict[str, Any]:
    out = {}
    for c in (*CRITERIA, "useful"):
        r = [x[c] for x in reference]
        j = [x[c] for x in judge]
        low, high = bootstrap_interval(r, j)
        kappa = cohen_kappa(r, j)
        negatives = len(r) - sum(r)
        out[c] = {
            "n": len(r),
            "agreement": sum(x == y for x, y in zip(r, j)) / len(r),
            "kappa": kappa,
            "kappa_95": [low, high],
            "counts": {
                "both_yes": sum(x and y for x, y in zip(r, j)),
                "both_no": sum(not x and not y for x, y in zip(r, j)),
                "judge_yes_ref_no": sum(y and not x for x, y in zip(r, j)),
                "judge_no_ref_yes": sum(x and not y for x, y in zip(r, j)),
            },
            "reference_no": negatives,
            "kappa_reliable": negatives >= MIN_NEGATIVES and len(r) - negatives >= MIN_NEGATIVES,
            "trusted": negatives >= MIN_NEGATIVES and kappa >= TRUST_KAPPA,
        }
    return out


def with_useful(answers: dict[str, bool]) -> dict[str, bool]:
    return {**answers, "useful": all(answers[c] for c in CRITERIA)}


def stratified_split(findings: list[dict[str, Any]], labels: dict[str, Any]) -> dict[str, str]:
    """Group findings by their reference label pattern and deal each group alternately to test and dev, carrying the
    turn over between groups so the halves stay the same size. Deterministic: groups and ids are sorted."""
    groups: dict[tuple[bool, ...], list[str]] = {}
    for f in findings:
        groups.setdefault(tuple(labels[f["id"]][c] for c in CRITERIA), []).append(f["id"])
    split, turn = {}, 0
    for key in sorted(groups):
        for fid in sorted(groups[key]):
            split[fid] = "test" if turn % 2 == 0 else "dev"
            turn += 1
    return split


def cache_key(judge: Judge, finding: dict[str, Any]) -> str:
    raw = json.dumps([judge.model, judge.effort, SYSTEM, judge_prompt(finding)])
    return hashlib.sha1(raw.encode()).hexdigest()


def load_cache() -> dict[str, dict[str, Any]]:
    if not CACHE.exists():
        return {}
    return {row["key"]: row for row in map(json.loads, CACHE.read_text().splitlines()) if row}


def judged(judge: Judge, finding: dict[str, Any], cache: dict[str, dict[str, Any]]) -> dict[str, Any] | None:
    """The judge's verdict, from the cache when this exact question was asked before. None when the provider fails
    even after retries: that finding is skipped and counted, rather than losing the whole run."""
    key = cache_key(judge, finding)
    if key in cache:
        return cache[key]
    try:
        v: Verdict = judge(finding)
    except RuntimeError as error:
        print(f"skipped {finding['id']}: {error}")
        return None
    row = {"key": key, "id": finding["id"], "answers": v.answers, "reasons": v.reasons, "seconds": v.seconds, "tokens": v.tokens}
    with CACHE.open("a") as out:
        out.write(json.dumps(row, ensure_ascii=False) + "\n")
    return row


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--labels", type=Path, default=HERE / "gold_labels.json", help="reference labels to compare with")
    parser.add_argument("--split", choices=("test", "dev", "all"), default="dev")
    parser.add_argument("--stratify", action="store_true", help="re-split by reference label pattern (see module doc)")
    parser.add_argument("--concurrency", type=int, default=2, help="judge calls at once; the key may be shared, keep it low")
    args = parser.parse_args()
    findings = json.loads((HERE / "gold_set.json").read_text())["findings"]
    labels = json.loads(args.labels.read_text())
    labelled = [f for f in findings if all(labels.get(f["id"], {}).get(c) in (True, False) for c in CRITERIA)]
    split = stratified_split(labelled, labels) if args.stratify else {f["id"]: f["split"] for f in labelled}
    chosen = [f for f in labelled if args.split == "all" or split[f["id"]] == args.split]
    print(f"{len(chosen)} findings ({args.split}{', stratified' if args.stratify else ''}) against {args.labels.name}")

    RESULTS.mkdir(exist_ok=True)
    judge = Judge()
    cache = load_cache()
    with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
        answered = list(pool.map(lambda f: judged(judge, f, cache), chosen))
    skipped = [f["id"] for f, r in zip(chosen, answered) if r is None]
    chosen = [f for f, r in zip(chosen, answered) if r is not None]
    rows = [r for r in answered if r is not None]
    if skipped:
        print(f"{len(skipped)} findings skipped after provider failures: {', '.join(skipped)} (re-run to retry them)")
    reference = [with_useful({c: labels[f["id"]][c] for c in CRITERIA}) for f in chosen]
    verdicts = [with_useful(r["answers"]) for r in rows]
    report = {
        "labels": args.labels.name,
        "split": args.split,
        "stratified": args.stratify,
        "skipped": skipped,
        "split_ids": {k: v for k, v in split.items() if args.split == "all" or v == args.split},
        "model": judge.model,
        "reasoning_effort": judge.effort,
        "at": datetime.now(UTC).isoformat(timespec="seconds"),
        "criteria": compare(reference, verdicts),
        "latency_s": {"median": statistics.median(r["seconds"] for r in rows), "max": max(r["seconds"] for r in rows)},
        "tokens_per_finding": statistics.mean(sum(r["tokens"].get(k, 0) for k in ("prompt_tokens", "completion_tokens")) for r in rows),
        "rows": [{**r, "reference": ref, "judge": v} for r, ref, v in zip(rows, reference, verdicts)],
    }
    out = RESULTS / f"agreement-{args.split}-{judge.effort}-{datetime.now(UTC):%Y%m%d-%H%M%S}.json"
    out.write_text(json.dumps(report, indent=2, ensure_ascii=False))
    for c, m in report["criteria"].items():
        k = m["counts"]
        kappa = f"kappa={m['kappa']:.2f} [{m['kappa_95'][0]:.2f}, {m['kappa_95'][1]:.2f}]" if m["kappa_reliable"] else "kappa unreliable (too few negatives)"
        print(
            f"{c:<11} n={m['n']:<3} agree={m['agreement']:.2f} {kappa}  ref_no={m['reference_no']} "
            f"yes/yes={k['both_yes']} no/no={k['both_no']} judge-yes-ref-no={k['judge_yes_ref_no']} judge-no-ref-yes={k['judge_no_ref_yes']}"
            f"{'  TRUSTED' if m['trusted'] else ''}"
        )
    print(f"latency median {report['latency_s']['median']:.1f}s; {report['tokens_per_finding']:.0f} tokens per finding -> {out}")


if __name__ == "__main__":
    main()
