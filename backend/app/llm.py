"""One adapter for every model call (DESIGN.md sections 10 and 12), so the model can be swapped or fall back.

Token Harbor speaks the OpenAI chat-completions format. Short outages and rate limits (timeouts, dropped connections,
429, 5xx) are retried with backoff and jitter, then the same request goes to the fallback model. Anything else, such
as a bad key or a malformed request, fails at once: retrying or switching models would not fix it.

More than one API key can be set (TOKEN_HARBOR_API_KEY, TOKEN_HARBOR_API_KEY_2, ...). When the key in use answers 429
the call moves to the next key at once, and later calls start from the key that worked. Only when every key has answered
429 does the usual wait-and-retry apply.
"""

import asyncio
import json
import os
import random
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

import httpcore2

from . import tracing

MAIN_MODEL = "deepseek-v4.1-flash:free"
FALLBACK_MODEL = "mimo-v2.5:free"  # works, but 20-60 s per call
MAX_OUTPUT_TOKENS = 8_000  # a reply of several long findings reached 4,000 and was cut off mid-call
RETRY_DELAYS = (1.0, 3.0)  # seconds before the 2nd and 3rd attempt on each model (plus random jitter)
CALL_TIMEOUT_SECONDS = {MAIN_MODEL: 90.0, FALLBACK_MODEL: 150.0}  # whole request, start to last byte
HTTP_TIMEOUTS = {"connect": 10.0, "read": 150.0, "write": 10.0, "pool": 10.0}
ALLOWANCE_HEADERS = {"x-th-free-used-pct": "used_pct", "x-th-free-resets": "resets"}  # DeepSeek routes only
API_KEY_VARIABLES = ("TOKEN_HARBOR_API_KEY", *(f"TOKEN_HARBOR_API_KEY_{n}" for n in range(2, 6)))
_active_key = 0  # position in api_keys() of the key that last worked; later calls start there

# (url, json body, headers) -> (status, lowercase headers, body). The seam tests replace with a scripted server.
Post = Callable[[str, dict[str, Any], dict[str, str]], Awaitable[tuple[int, dict[str, str], bytes]]]


class LlmError(Exception):
    """No model answered. The message is safe to show: it never holds the API key."""


class _Transient(Exception):
    pass


class _RateLimited(_Transient):
    pass


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: str  # JSON text exactly as the model wrote it; parsed (and checked) by whoever runs the tool


@dataclass(frozen=True)
class Usage:
    prompt_tokens: int
    completion_tokens: int

    @property
    def total(self) -> int:
        return self.prompt_tokens + self.completion_tokens


@dataclass(frozen=True)
class Reply:
    model: str
    content: str | None
    tool_calls: tuple[ToolCall, ...]
    usage: Usage
    # Share of the account-wide free weekly allowance used before this call, and when it resets. None on MiMo.
    allowance: dict[str, str] | None

    def as_message(self) -> dict[str, Any]:
        """The assistant turn, ready to append to the conversation."""
        message: dict[str, Any] = {"role": "assistant", "content": self.content}
        if self.tool_calls:
            message["tool_calls"] = [
                {"id": c.id, "type": "function", "function": {"name": c.name, "arguments": c.arguments}}
                for c in self.tool_calls
            ]
        return message


Model = Callable[[list[dict[str, Any]], list[dict[str, Any]] | None], Awaitable[Reply]]


async def call(
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]] | None = None,
    *,
    max_tokens: int = MAX_OUTPUT_TOKENS,
    post: Post | None = None,
) -> Reply:
    """One model call, retries and fallback included, as one LLM span in the trace."""
    with tracing.span("llm call", "LLM") as traced:
        traced.messages("llm.input_messages", messages)
        reply = await _call(messages, tools, max_tokens=max_tokens, post=post)
        traced.set(
            llm__model_name=reply.model,
            llm__fallback_used=reply.model != MAIN_MODEL,
            llm__key_slot=_active_key + 1,  # which configured key answered (1 = TOKEN_HARBOR_API_KEY); never the key
            llm__token_count__prompt=reply.usage.prompt_tokens,
            llm__token_count__completion=reply.usage.completion_tokens,
            llm__token_count__total=reply.usage.total,
        )
        traced.messages("llm.output_messages", [reply.as_message()])
        traced.output(reply.content or [c.name for c in reply.tool_calls])
        return reply


async def _call(
    messages: list[dict[str, Any]],
    tools: list[dict[str, Any]] | None,
    *,
    max_tokens: int,
    post: Post | None,
) -> Reply:
    global _active_key
    base_url, keys = os.getenv("TOKEN_HARBOR_BASE_URL"), api_keys()
    if not base_url or not keys:
        raise LlmError("The AI model is not configured (TOKEN_HARBOR_BASE_URL / TOKEN_HARBOR_API_KEY)")
    url = f"{base_url.rstrip('/')}/chat/completions"
    post = post or _post
    problem = ""
    for model in (MAIN_MODEL, FALLBACK_MODEL):
        body: dict[str, Any] = {"model": model, "messages": messages, "max_tokens": max_tokens}
        if tools:
            body["tools"] = tools
        for delay in (0.0, *RETRY_DELAYS):
            if delay:
                await asyncio.sleep(delay + random.uniform(0, delay / 2))
            limited: set[int] = set()  # keys that answered 429 in this attempt
            while True:
                slot = _active_key if _active_key < len(keys) else 0
                headers = {"Authorization": f"Bearer {keys[slot]}", "Content-Type": "application/json"}
                try:
                    async with asyncio.timeout(CALL_TIMEOUT_SECONDS[model]):
                        status, response_headers, raw = await post(url, body, headers)
                    reply = _parse(model, status, response_headers, raw)
                    _active_key = slot
                    return reply
                except _RateLimited as exc:
                    problem = f"{model}: {exc}"
                    limited.add(slot)
                    spare = next((i for i in range(len(keys)) if i not in limited), None)
                    if spare is None:
                        break  # every key is limited: wait and retry, as with one key
                    _active_key = spare
                except (TimeoutError, httpcore2.TimeoutException):
                    problem = f"{model}: no answer in time"
                    break
                except (httpcore2.NetworkError, httpcore2.RemoteProtocolError) as exc:
                    problem = f"{model}: connection failed ({type(exc).__name__})"
                    break
                except (httpcore2.LocalProtocolError, httpcore2.UnsupportedProtocol) as exc:
                    raise LlmError(f"The request to the AI model could not be sent ({type(exc).__name__})") from None
                except _Transient as exc:
                    problem = f"{model}: {exc}"
                    break
    raise LlmError(f"No AI model answered after retries ({problem})")


def api_keys() -> list[str]:
    """Every configured key, in order, without repeats. The first is TOKEN_HARBOR_API_KEY."""
    keys: list[str] = []
    for name in API_KEY_VARIABLES:
        value = os.getenv(name)
        if value and value not in keys:
            keys.append(value)
    return keys


def _parse(model: str, status: int, headers: dict[str, str], raw: bytes) -> Reply:
    if status == 429:
        raise _RateLimited(f"HTTP {status}")
    if status >= 500:
        raise _Transient(f"HTTP {status}")
    if status != 200:
        reason = _error_message(raw)[:200]
        raise LlmError(f"The AI model refused the request (HTTP {status})" + (f": {reason}" if reason else ""))
    try:
        data = json.loads(raw)
        message = data["choices"][0]["message"]
        calls = tuple(
            ToolCall(c["id"], c["function"]["name"], c["function"].get("arguments") or "{}")
            for c in message.get("tool_calls") or []
        )
        usage = data.get("usage") or {}
        allowance = {ours: headers[name] for name, ours in ALLOWANCE_HEADERS.items() if name in headers}
        return Reply(
            model=model,
            content=message.get("content"),
            tool_calls=calls,
            usage=Usage(int(usage.get("prompt_tokens", 0)), int(usage.get("completion_tokens", 0))),
            allowance=allowance or None,
        )
    except (KeyError, IndexError, TypeError, ValueError, AttributeError):  # ValueError covers unreadable JSON
        raise _Transient("a reply in an unexpected shape") from None


def _error_message(raw: bytes) -> str:
    """The provider's reason for a refusal: {"error": {"message": ...}}, {"error": "..."}, or "" for anything else."""
    try:
        error = json.loads(raw).get("error")
    except (ValueError, AttributeError):
        return ""
    return str(error.get("message", "") if isinstance(error, dict) else error or "")


async def _post(url: str, body: dict[str, Any], headers: dict[str, str]) -> tuple[int, dict[str, str], bytes]:
    async with httpcore2.AsyncConnectionPool() as pool:
        response = await pool.request(
            "POST",
            url,
            headers=[(name.encode(), value.encode()) for name, value in headers.items()],
            content=json.dumps(body).encode(),
            extensions={"timeout": HTTP_TIMEOUTS},
        )
    return (
        response.status,
        {name.decode("latin-1").lower(): value.decode("latin-1") for name, value in response.headers},
        response.content,
    )
