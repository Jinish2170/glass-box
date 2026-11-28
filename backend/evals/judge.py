"""LLM judge for usefulness (evals/rubric.md): is a finding correct, relevant and actionable?

A reference-free evaluator: it sees one finding, the evidence values it cites and the site's business type, and answers
the three rubric questions with a reason each. Deliberately independent of the agent it grades:
- a different model family (default: Mistral Large on NVIDIA NIM; the agent runs DeepSeek),
- its own prompt, written from the rubric, and no import from app/ (not the agent prompt, not the record-time gate).

Configuration (environment): JUDGE_API_KEY (required), JUDGE_BASE_URL (default NVIDIA NIM), JUDGE_MODEL,
JUDGE_REASONING_EFFORT (low, medium or high; default medium).
The key is only ever sent as a request header; it is never logged or written anywhere.
"""

import http.client
import json
import os
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

CRITERIA = ("correct", "relevant", "actionable")
RUBRIC = (Path(__file__).resolve().parent / "rubric.md").read_text()
DEFAULT_BASE_URL = "https://integrate.api.nvidia.com/v1"
DEFAULT_MODEL = "mistralai/mistral-large-4-1t-a52b"
MAX_TOKENS = 8000  # includes the model's hidden reasoning, which cannot be switched off on this model
DEFAULT_EFFORT = "medium"  # low | medium | high; choose by agreement with the gold labels on the dev split
RETRIES = 4

SYSTEM = f"""You grade one finding from an automated website audit, using this rubric.

{RUBRIC}

Answer each of the three questions independently, with a short reason that points at the evidence or the wording.
Judge only from what you are given: the finding, the evidence values it cites, and the site's business type. If the
cited values do not show the claim, the finding is not correct, even if it might be true."""

SCHEMA = {
    "type": "object",
    "properties": {
        c: {
            "type": "object",
            "properties": {"reason": {"type": "string"}, "answer": {"type": "boolean"}},
            "required": ["reason", "answer"],
        }
        for c in CRITERIA
    },
    "required": list(CRITERIA),
}


def judge_prompt(finding: dict[str, Any]) -> str:
    evidence = "\n".join(
        f"- {e['ref']}: {e['value']}" + (f"\n  (in: {e['context']})" if e.get("context") else "") for e in finding["evidence"]
    )
    return (
        f"Site: {finding['url']} (business type: {finding['type']})\n"
        f"Area: {finding['area']}\n"
        f"Title: {finding['title']}\n"
        f"Impact: {finding['impact']}\n"
        f"Fix: {finding['fix']}\n"
        f"Cited evidence:\n{evidence}"
    )


@dataclass
class Verdict:
    answers: dict[str, bool]
    reasons: dict[str, str]
    seconds: float
    tokens: dict[str, int] = field(default_factory=dict)

    @property
    def useful(self) -> bool:
        return all(self.answers[c] for c in CRITERIA)


Transport = Callable[[dict[str, Any]], dict[str, Any]]


def http_transport(base_url: str, key: str) -> Transport:
    def send(body: dict[str, Any]) -> dict[str, Any]:
        request = urllib.request.Request(
            f"{base_url.rstrip('/')}/chat/completions",
            data=json.dumps(body).encode(),
            headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
        )
        # Reasoning at medium effort took up to ~8 minutes on a busy provider; a short timeout cut good answers off.
        with urllib.request.urlopen(request, timeout=600) as response:
            return json.load(response)

    return send


class Judge:
    def __init__(self, transport: Transport | None = None, model: str | None = None) -> None:
        self.model = model or os.getenv("JUDGE_MODEL", DEFAULT_MODEL)
        self.effort = os.getenv("JUDGE_REASONING_EFFORT", DEFAULT_EFFORT)
        if transport is None:
            key = os.getenv("JUDGE_API_KEY")
            if not key:
                raise RuntimeError("Set JUDGE_API_KEY to the judge provider's key (NVIDIA NIM by default).")
            transport = http_transport(os.getenv("JUDGE_BASE_URL", DEFAULT_BASE_URL), key)
        self.send = transport

    def __call__(self, finding: dict[str, Any]) -> Verdict:
        body = {
            "model": self.model,
            "temperature": 0,
            "max_tokens": MAX_TOKENS,
            "messages": [{"role": "system", "content": SYSTEM}, {"role": "user", "content": judge_prompt(finding)}],
            "response_format": {"type": "json_schema", "json_schema": {"name": "usefulness", "schema": SCHEMA}},
            # Mistral Large 4 on NIM always reasons before answering ("none" is rejected, the thinking switch is ignored),
            # and at its default effort it used a whole 700-token budget on reasoning alone. MAX_TOKENS leaves room for
            # the reasoning plus the answer; the effort level is a setting, picked by agreement with human labels.
            "reasoning_effort": self.effort,
        }
        start = time.monotonic()
        reply = self._send_with_retries(body)
        choice = reply["choices"][0]
        content = choice["message"].get("content")
        if not content or "{" not in content:
            raise RuntimeError(f"judge gave no answer (finish_reason={choice.get('finish_reason')})")
        parsed = json.loads(content[content.index("{") : content.rindex("}") + 1])
        return Verdict(
            answers={c: bool(parsed[c]["answer"]) for c in CRITERIA},
            reasons={c: str(parsed[c]["reason"]) for c in CRITERIA},
            seconds=time.monotonic() - start,
            tokens={k: int(v) for k, v in (reply.get("usage") or {}).items() if isinstance(v, int)},
        )

    def _send_with_retries(self, body: dict[str, Any]) -> dict[str, Any]:
        for attempt in range(RETRIES + 1):
            try:
                return self.send(body)
            except urllib.error.HTTPError as error:
                if error.code not in (429, 500, 502, 503, 504) or attempt == RETRIES:
                    raise RuntimeError(f"judge request failed with HTTP {error.code}") from None
            except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException):
                # Includes a dropped connection (RemoteDisconnected), which NIM does under load.
                if attempt == RETRIES:
                    raise RuntimeError("judge request failed: provider unreachable") from None
            time.sleep(2 * 2**attempt)
        raise AssertionError("unreachable")
