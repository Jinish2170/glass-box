"""Experiment: scan a fixed set of sites with the real pipeline and score every result with the code evals, so two
versions of the prompt or model can be compared side by side in Phoenix (Datasets -> glass-box-sites -> Compare).

    PHOENIX_COLLECTOR_ENDPOINT=http://localhost:6006 uv run --group observability python -m evals.experiment [--dry-run N] [--repetitions N]

The four parts of an experiment:
- dataset: the fixed inputs (SITES below, taken from sites.json), each with the outcome the scan should end in.
- task: what runs on one input. Here, a quick-tier scan of the site.
- evaluators: score one output. finding_checks.py gives three; outcome_as_expected compares with the dataset's answer;
  ai_review_ran catches a scan whose model never answered.
- experiment: the task and evaluators over every example, saved under a name with metadata (model, prompt hash).
"""

import argparse
import asyncio
import hashlib
import os
import shutil
import tempfile
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from phoenix.client import AsyncClient
from phoenix.client.experiments import create_evaluator

from app import agent, llm, tracing
from app.jobs import Job
from app.modes import MODE_LIMITS, ScanMode
from app.pipeline import run_scan
from evals.finding_checks import CHECKS, evidence_of
from evals.gold import cited_value
from evals.judge import CRITERIA, Judge
from evals.run import load_sites, outcome_of

DATASET = "glass-box-sites"
TIER = ScanMode.QUICK
# Healthy sites of different shapes (plain text, SaaS, restaurant, single-page app) and one that must stop early.
SITES = ("paul-graham", "dan-luu", "simon-willison", "plausible", "basecamp", "joes-pizza", "excalidraw", "tls-expired")


def examples() -> list[dict[str, Any]]:
    """One dataset example per site: the input the task gets, the answer it should reach, and notes for the UI."""
    chosen = [site for site in load_sites() if site["name"] in SITES]
    return [
        {
            "input": {"name": site["name"], "url": site["url"]},
            "output": {"outcome": site["expected_outcome"]},
            "metadata": {"type": site["expected_type"], "condition": site["condition"]},
        }
        for site in chosen
    ]


async def get_or_create_dataset(client: AsyncClient) -> Any:
    try:
        return await client.datasets.get_dataset(dataset=DATASET)
    except Exception:  # not created yet; the client raises its own error types for a missing dataset
        return await client.datasets.create_dataset(
            name=DATASET, examples=examples(), dataset_description="Fixed sites for comparing scan quality"
        )


def make_task(label: str, files_root: Path) -> Callable[..., Any]:
    async def scan(input: dict[str, Any]) -> dict[str, Any]:
        # A repetition of the same site can run at the same time, so each run gets its own id and folder.
        run_id = f"{label}-{input['name']}-{uuid.uuid4().hex[:6]}"
        job = Job(id=run_id, url=input["url"], mode=TIER, files_dir=files_root / run_id)
        async with asyncio.timeout(MODE_LIMITS[TIER].max_seconds):
            return await run_scan(job, new_trace=False)  # under this run's own trace in Phoenix

    return scan


def finding_evaluator(check: Callable[[dict[str, Any]], Any]) -> Callable[..., Any]:
    """Wrap one finding check as an evaluator. Phoenix passes the task's output; the name must be set explicitly,
    because every wrapper made here has the same function name."""

    def evaluate(output: dict[str, Any]) -> dict[str, Any]:
        if not output.get("findings"):
            return {"label": "n/a", "explanation": "the scan produced no findings to check"}
        score = check(output)
        return {"score": score.value, "label": "pass" if score.passed else "fail", "explanation": score.explanation}

    return create_evaluator(name=check.__name__)(evaluate)


def outcome_as_expected(output: dict[str, Any], expected: dict[str, Any]) -> dict[str, Any]:
    """`expected` is bound to the dataset example's output, so this compares the scan with the answer we recorded."""
    actual = outcome_of(output)
    return {"score": float(actual == expected["outcome"]), "label": actual, "explanation": f"expected {expected['outcome']}"}


def ai_review_ran(output: dict[str, Any]) -> dict[str, Any]:
    """A scan whose model never answered still ends as `incomplete`, so outcome_as_expected cannot see it. Stopped
    scans never reach the review, so there is nothing to judge."""
    agent_summary = output.get("agent")
    if not agent_summary:
        return {"label": "n/a", "explanation": "the scan stopped before the AI review"}
    reason = agent_summary["stop_reason"]
    return {"score": float(reason != "model_unavailable"), "label": reason, "explanation": agent_summary.get("error") or ""}


def usefulness_evaluator(judge: Judge) -> Callable[..., Any]:
    """Share of findings the LLM judge calls useful (correct, relevant and actionable; evals/rubric.md). Only as good
    as the judge's agreement with human labels: check evals/judge_agreement.py before reading much into it."""

    def usefulness(input: dict[str, Any], output: dict[str, Any], metadata: dict[str, Any]) -> dict[str, Any]:
        findings = output.get("findings") or []
        if not findings:
            return {"label": "n/a", "explanation": "the scan produced no findings to judge"}
        evidence = evidence_of(output)
        verdicts = [
            judge(
                {
                    "url": input["url"],
                    "type": metadata["type"],
                    **{k: f[k] for k in ("area", "title", "impact", "fix")},
                    "evidence": [cited_value(evidence, c) for c in [f["evidence"], *f.get("also_cites", [])]],
                }
            )
            for f in findings
        ]
        useful = sum(v.useful for v in verdicts)
        rates = ", ".join(f"{c} {sum(v.answers[c] for v in verdicts)}/{len(verdicts)}" for c in CRITERIA)
        return {"score": useful / len(verdicts), "label": f"{useful}/{len(verdicts)} useful", "explanation": rates}

    return create_evaluator(name="usefulness")(usefulness)


async def main(args: argparse.Namespace) -> None:
    load_dotenv(Path(__file__).resolve().parent.parent / ".env")
    endpoint = os.getenv("PHOENIX_COLLECTOR_ENDPOINT", "http://localhost:6006")
    os.environ.setdefault("PHOENIX_COLLECTOR_ENDPOINT", endpoint)  # so each scan also leaves its trace
    tracing.setup()
    label = f"{datetime.now(UTC):%Y%m%d-%H%M%S}"
    files_root = Path(tempfile.mkdtemp(prefix="glassbox-experiment-"))
    client = AsyncClient(base_url=endpoint)
    try:
        dataset = await get_or_create_dataset(client)
        await client.experiments.run_experiment(
            dataset=dataset,
            task=make_task(label, files_root),
            evaluators=[
                *(finding_evaluator(check) for check in CHECKS),
                outcome_as_expected,
                ai_review_ran,
                # The usefulness judge needs its own provider key; without one the experiment runs the code evals only.
                *([usefulness_evaluator(Judge())] if os.getenv("JUDGE_API_KEY") else []),
            ],
            experiment_name=args.name or f"{TIER.value}-{label}",
            experiment_metadata={
                "model": llm.MAIN_MODEL,
                "prompt": hashlib.sha1(agent.SYSTEM_PROMPT.encode()).hexdigest()[:8],
                "tier": TIER.value,
            },
            concurrency=args.concurrency,
            timeout=int(MODE_LIMITS[TIER].max_seconds) + 30,
            dry_run=args.dry_run or False,
            repetitions=args.repetitions,
            retries=0,  # a retry would run the whole scan again
        )
    finally:
        shutil.rmtree(files_root, ignore_errors=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--dry-run", type=int, metavar="N", help="run N examples without saving anything to Phoenix")
    parser.add_argument("--name", help="experiment name; defaults to the tier and start time")
    parser.add_argument("--repetitions", type=int, default=1, help="runs per site; the model answers differently each time")
    parser.add_argument("--concurrency", type=int, default=2)
    asyncio.run(main(parser.parse_args()))
