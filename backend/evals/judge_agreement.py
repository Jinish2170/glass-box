"""Does the LLM judge agree with the human labels? Run the judge over the gold set and compare, per criterion.

    JUDGE_API_KEY=... uv run python -m evals.judge_agreement [--split test|dev|all]

Reports, per criterion and for "useful" (all three yes): raw agreement, Cohen's kappa with a bootstrap 95% interval,
and how often each side said yes. The judge is trusted for a criterion only when kappa >= 0.6 on the test split.
Tune the rubric or the judge prompt on `dev` only, then report `test` once. Results go to evals/judge_results/.
"""

import argparse
import json
import random
import statistics
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from evals.judge import CRITERIA, Judge

HERE = Path(__file__).resolve().parent
TRUST_KAPPA = 0.6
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


def compare(human: list[dict[str, bool]], judge: list[dict[str, bool]]) -> dict[str, Any]:
    out = {}
    for c in (*CRITERIA, "useful"):
        h = [x[c] for x in human]
        j = [x[c] for x in judge]
        low, high = bootstrap_interval(h, j)
        kappa = cohen_kappa(h, j)
        out[c] = {
            "n": len(h),
            "agreement": sum(x == y for x, y in zip(h, j)) / len(h),
            "kappa": kappa,
            "kappa_95": [low, high],
            "human_yes": sum(h) / len(h),
            "judge_yes": sum(j) / len(j),
            "trusted": kappa >= TRUST_KAPPA,
        }
    return out


def with_useful(answers: dict[str, bool]) -> dict[str, bool]:
    return {**answers, "useful": all(answers[c] for c in CRITERIA)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--split", choices=("test", "dev", "all"), default="dev")
    args = parser.parse_args()
    findings = json.loads((HERE / "gold_set.json").read_text())["findings"]
    labels = json.loads((HERE / "gold_labels.json").read_text())
    chosen = [f for f in findings if (args.split == "all" or f["split"] == args.split)]
    labelled = [f for f in chosen if all(labels.get(f["id"], {}).get(c) in (True, False) for c in CRITERIA)]
    if len(labelled) < len(chosen):
        print(f"note: {len(chosen) - len(labelled)} findings in this split are not labelled yet and are skipped")
    judge = Judge()
    rows, human, verdicts = [], [], []
    for f in labelled:
        v = judge(f)
        verdicts.append(with_useful(v.answers))
        human.append(with_useful({c: labels[f["id"]][c] for c in CRITERIA}))
        rows.append({"id": f["id"], "human": human[-1], "judge": verdicts[-1], "reasons": v.reasons, "seconds": v.seconds, "tokens": v.tokens})
        time.sleep(1.6)  # stay under the provider's per-minute limit
    report = {
        "split": args.split,
        "model": judge.model,
        "reasoning_effort": judge.effort,
        "at": datetime.now(UTC).isoformat(timespec="seconds"),
        "criteria": compare(human, verdicts),
        "latency_s": {"median": statistics.median(r["seconds"] for r in rows), "max": max(r["seconds"] for r in rows)},
        "tokens_per_finding": statistics.mean(sum(r["tokens"].get(k, 0) for k in ("prompt_tokens", "completion_tokens")) for r in rows),
        "rows": rows,
    }
    out = HERE / "judge_results" / f"agreement-{args.split}-{judge.effort}-{datetime.now(UTC):%Y%m%d-%H%M%S}.json"
    out.parent.mkdir(exist_ok=True)
    out.write_text(json.dumps(report, indent=2, ensure_ascii=False))
    for c, m in report["criteria"].items():
        print(f"{c:<11} n={m['n']:<3} agree={m['agreement']:.2f} kappa={m['kappa']:.2f} [{m['kappa_95'][0]:.2f}, {m['kappa_95'][1]:.2f}] "
              f"human_yes={m['human_yes']:.2f} judge_yes={m['judge_yes']:.2f} {'TRUSTED' if m['trusted'] else 'not trusted'}")
    print(f"latency median {report['latency_s']['median']:.1f}s; {report['tokens_per_finding']:.0f} tokens per finding -> {out}")


if __name__ == "__main__":
    main()
