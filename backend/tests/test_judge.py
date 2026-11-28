"""Offline tests for the usefulness judge and its agreement maths: no network, no key."""

import json
import re
from pathlib import Path

import pytest

from evals import label_server
from evals.judge import CRITERIA, Judge, judge_prompt
from evals.judge_agreement import bootstrap_interval, cohen_kappa, compare

FINDING = {
    "url": "https://example.com",
    "type": "restaurant",
    "area": "Conversion",
    "title": "The homepage has no phone link.",
    "impact": "Phone visitors cannot call to book.",
    "fix": "Add a tel: link to the header.",
    "evidence": [{"ref": "home.contact.phone_links", "value": "[]"}],
}


def fake(answers: dict[str, bool]):
    content = json.dumps({c: {"reason": f"because {c}", "answer": answers[c]} for c in CRITERIA})
    sent = []

    def transport(body):
        sent.append(body)
        return {"choices": [{"message": {"content": content}}], "usage": {"prompt_tokens": 900, "completion_tokens": 120}}

    return transport, sent


def test_judge_parses_answers_and_reports_useful_only_when_all_three_yes(monkeypatch):
    monkeypatch.delenv("JUDGE_REASONING_EFFORT", raising=False)
    transport, sent = fake({"correct": True, "relevant": True, "actionable": False})
    verdict = Judge(transport=transport, model="test-model")(FINDING)
    assert verdict.answers == {"correct": True, "relevant": True, "actionable": False}
    assert verdict.useful is False
    assert verdict.tokens == {"prompt_tokens": 900, "completion_tokens": 120}
    body = sent[0]
    assert body["temperature"] == 0 and body["model"] == "test-model"
    assert body["reasoning_effort"] == "medium" and body["max_tokens"] == 8000
    assert "business type: restaurant" in body["messages"][1]["content"]
    assert "home.contact.phone_links: []" in judge_prompt(FINDING)


def test_judge_is_independent_of_the_agent_it_grades():
    source = (Path(__file__).resolve().parents[1] / "evals" / "judge.py").read_text()
    assert not re.search(r"^\s*(from|import)\s+app\b", source, re.M), "the judge must not reuse the agent's prompt or gate"


def test_judge_requires_a_key(monkeypatch):
    monkeypatch.delenv("JUDGE_API_KEY", raising=False)
    with pytest.raises(RuntimeError, match="JUDGE_API_KEY"):
        Judge()


def test_cohen_kappa_known_values():
    assert cohen_kappa([True, False, True, False], [True, False, True, False]) == 1.0
    # observed 0.5, expected 0.5 -> chance-level agreement
    assert cohen_kappa([True, True, False, False], [True, False, True, False]) == 0.0
    # textbook 2x2: a=20 yes/yes, b=5, c=10, d=15 of 50 -> kappa 0.4
    a = [True] * 25 + [False] * 25
    b = [True] * 20 + [False] * 5 + [True] * 10 + [False] * 15
    assert cohen_kappa(a, b) == pytest.approx(0.4)


def test_compare_and_interval_shape():
    human = [{"correct": i % 2 == 0, "relevant": True, "actionable": i % 3 == 0, "useful": False} for i in range(20)]
    judge = [dict(h) for h in human]
    result = compare(human, judge)
    assert result["correct"]["agreement"] == 1.0 and result["correct"]["kappa"] == 1.0 and result["correct"]["kappa_reliable"]
    low, high = bootstrap_interval([h["correct"] for h in human], [h["correct"] for h in human])
    assert low <= 1.0 <= high + 1e-9


def test_label_server_keeps_only_yes_no_answers(tmp_path, monkeypatch):
    monkeypatch.setattr(label_server, "GOLD_LABELS", tmp_path / "labels.json")
    saved = label_server.save_label("x-01", {"correct": True, "relevant": "maybe", "actionable": False, "note": "n" * 2000})
    assert saved == {"correct": True, "actionable": False, "note": "n" * 1000}
    assert json.loads((tmp_path / "labels.json").read_text())["x-01"]["correct"] is True


def test_stratified_split_shares_each_label_pattern_between_halves():
    from evals.judge_agreement import stratified_split

    labels = {f"f{i}": {"correct": i % 5 != 0, "relevant": i % 3 != 0, "actionable": True} for i in range(30)}
    findings = [{"id": k} for k in labels]
    split = stratified_split(findings, labels)
    halves = {s: [k for k, v in split.items() if v == s] for s in ("dev", "test")}
    assert abs(len(halves["dev"]) - len(halves["test"])) <= 1
    for c in ("correct", "relevant"):
        no = {s: sum(not labels[k][c] for k in ids) for s, ids in halves.items()}
        assert abs(no["dev"] - no["test"]) <= 2, (c, no)
    assert split == stratified_split(list(reversed(findings)), labels)  # deterministic


def test_compare_flags_kappa_unreliable_with_few_negatives():
    ref = [{"correct": True, "relevant": True, "actionable": True, "useful": True}] * 9 + [
        {"correct": False, "relevant": True, "actionable": True, "useful": False}
    ]
    result = compare(ref, [dict(r) for r in ref])
    assert result["correct"]["reference_no"] == 1 and not result["correct"]["kappa_reliable"]
    assert not result["correct"]["trusted"] and result["correct"]["counts"]["both_no"] == 1
