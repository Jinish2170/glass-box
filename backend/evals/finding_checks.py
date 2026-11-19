"""Code evals for the AI review's findings: cheap, deterministic, and run on any finished scan result.

Each check takes a finished scan result and returns a Score: pass/fail per finding with a reason. They catch what
the record-time gate in agent.py cannot see, or re-prove it on saved results:
- cited_evidence_is_real: the cited path still resolves in the result and holds the value the finding shows as proof.
- no_duplicate_findings: two findings do not make the same point (same evidence path, or near-identical titles).
- numbers_in_digits: numbers are written as digits. The record-time check rejects an invented digit number with
  "write it in words", so a model can dodge it by spelling the number out: "seven slow images" cannot be verified.
"""

import re
from dataclasses import dataclass, field
from typing import Any

from app.agent import _MISSING, resolve

DUPLICATE_SIMILARITY = 0.8  # share of words two titles have in common (Jaccard) to count as the same point
ONES = "two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen"
TENS = "twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety"
# "one" is left out on purpose: it is mostly a pronoun or article ("one concrete step"), not a quantity.
NUMBER_WORDS = re.compile(rf"\b(?:(?:{TENS})(?:[- ](?:{ONES}|one))?|{ONES}|hundreds?|thousands?|millions?)\b", re.IGNORECASE)


@dataclass
class Score:
    name: str
    failures: list[dict[str, Any]] = field(default_factory=list)
    total: int = 0

    @property
    def passed(self) -> bool:
        return not self.failures

    @property
    def value(self) -> float:
        return 1.0 if not self.total else (self.total - len(self.failures)) / self.total

    @property
    def explanation(self) -> str:
        if not self.failures:
            return f"all {self.total} findings pass"
        return "; ".join(f"finding {f['finding']}: {f['why']}" for f in self.failures)


def evidence_of(result: dict[str, Any]) -> dict[str, Any]:
    """The evidence the AI was shown, rebuilt the way pipeline.py builds it."""
    visited = {p["name"]: p["page"] for p in result.get("pages", []) if p.get("page")}
    return {"home": result["home"], **visited, "links": result["links"], "seo": result["seo"], "speed": result["speed"]}


def cited_evidence_is_real(result: dict[str, Any]) -> Score:
    score = Score("cited_evidence_is_real", total=len(result["findings"]))
    evidence = evidence_of(result)
    for i, finding in enumerate(result["findings"]):
        cited = finding["evidence"]
        value = resolve(evidence, cited["ref"])
        if value is _MISSING:
            score.failures.append({"finding": i, "why": f"{cited['ref']} no longer resolves"})
        elif value != cited["value"]:
            score.failures.append({"finding": i, "why": f"{cited['ref']} holds a different value than the proof shown"})
    return score


def no_duplicate_findings(result: dict[str, Any]) -> Score:
    findings = result["findings"]
    score = Score("no_duplicate_findings", total=len(findings))
    for i, later in enumerate(findings):
        for j, earlier in enumerate(findings[:i]):
            if later["evidence"]["ref"] == earlier["evidence"]["ref"]:
                score.failures.append({"finding": i, "why": f"cites {later['evidence']['ref']} like finding {j}"})
                break
            if _similarity(later["title"], earlier["title"]) >= DUPLICATE_SIMILARITY:
                score.failures.append({"finding": i, "why": f"title nearly the same as finding {j}"})
                break
    return score


def numbers_in_digits(result: dict[str, Any]) -> Score:
    score = Score("numbers_in_digits", total=len(result["findings"]))
    for i, finding in enumerate(result["findings"]):
        words = NUMBER_WORDS.findall(" ".join(finding[k] for k in ("title", "impact", "fix")))
        if words:
            score.failures.append({"finding": i, "why": f"number written as a word ({', '.join(words[:3])})"})
    return score


CHECKS = (cited_evidence_is_real, no_duplicate_findings, numbers_in_digits)


def score_result(result: dict[str, Any]) -> list[Score]:
    return [check(result) for check in CHECKS]


def _similarity(a: str, b: str) -> float:
    left, right = set(re.findall(r"\w+", a.lower())), set(re.findall(r"\w+", b.lower()))
    return len(left & right) / len(left | right) if left | right else 0.0
