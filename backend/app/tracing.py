"""Optional tracing: one trace per scan, sent to a Phoenix server (Arize's open-source LLM observability tool).

Off unless PHOENIX_COLLECTOR_ENDPOINT is set (for example http://localhost:6006) and the `observability` dependency
group is installed (`uv sync --group observability`). When off, `span()` does nothing, so the scan code is the same
either way. Spans follow the OpenInference attribute names Phoenix reads: the span kind (CHAIN, LLM, TOOL, AGENT),
input.value / output.value, and the llm.* attributes for model, messages and token counts.

The trace of a scan answers "what happened in this run": which stage was slow, what the AI was shown, what it
replied, which findings were rejected and why. The scan id is the session id, so every trace of one scan groups
together.
"""

import contextlib
import json
import os
from collections.abc import Iterator
from typing import Any

try:
    from opentelemetry.context import Context
    from opentelemetry.trace import Status, StatusCode
except ImportError:  # the observability group is not installed
    Context = None

MAX_TEXT = 30_000  # one prompt can hold a whole site's evidence; keep a trace readable and bounded
PROJECT = "glass-box"
_provider: Any = None  # ours alone, not the global one, so FastAPI's own request spans stay out of the project


def setup() -> bool:
    """Connect to the Phoenix server named by PHOENIX_COLLECTOR_ENDPOINT. Returns whether tracing is on."""
    global _provider
    if Context is None or not os.getenv("PHOENIX_COLLECTOR_ENDPOINT"):
        return False
    from phoenix.otel import register

    _provider = register(
        project_name=os.getenv("PHOENIX_PROJECT_NAME", PROJECT), batch=True, verbose=False, set_global_tracer_provider=False
    )
    return True


class Span:
    """What the code inside `span()` can add to the trace. Every method is safe when tracing is off."""

    def __init__(self, otel_span: Any = None) -> None:
        self._span = otel_span

    def set(self, **attributes: Any) -> None:
        """Attach attributes; dots in a name are written as double underscores (llm__model_name)."""
        if self._span is not None:
            for name, value in attributes.items():
                if (cleaned := _clean(value)) is not None:
                    self._span.set_attribute(name.replace("__", "."), cleaned)

    def output(self, value: Any) -> None:
        self.set(output__value=_text(value))

    def messages(self, prefix: str, messages: list[dict[str, Any]]) -> None:
        """Chat messages, flattened the way OpenInference expects (llm.input_messages.0.message.role ...)."""
        for i, message in enumerate(messages):
            base = f"{prefix}.{i}.message"
            self.set(**{f"{base}__role": message.get("role")})
            if message.get("content") is not None:
                self.set(**{f"{base}__content": _text(message["content"])})
            for j, call in enumerate(message.get("tool_calls") or []):
                function = call.get("function", {})
                tool = f"{base}.tool_calls.{j}.tool_call.function"
                self.set(**{f"{tool}__name": function.get("name"), f"{tool}__arguments": function.get("arguments")})
            if message.get("tool_call_id"):
                self.set(**{f"{base}__tool_call_id": message["tool_call_id"]})


@contextlib.contextmanager
def span(
    name: str, kind: str = "CHAIN", *, input: Any = None, session: str | None = None, root: bool = False
) -> Iterator[Span]:
    """A step of the scan. `kind` is the OpenInference span kind; `root` starts a new trace instead of joining the
    caller's. An exception marks the span as failed."""
    if _provider is None:
        yield Span()
        return
    with _provider.get_tracer(PROJECT).start_as_current_span(name, context=Context() if root else None) as otel_span:
        handle = Span(otel_span)
        handle.set(openinference__span__kind=kind, session__id=session)
        if input is not None:
            handle.set(input__value=_text(input))
        try:
            yield handle
        except BaseException as exc:
            otel_span.record_exception(exc)
            otel_span.set_status(Status(StatusCode.ERROR, type(exc).__name__))
            raise


def _text(value: Any) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, default=str)
    return text if len(text) <= MAX_TEXT else f"{text[:MAX_TEXT]}... [{len(text) - MAX_TEXT} more characters]"


def _clean(value: Any) -> str | bool | int | float | None:
    if value is None or isinstance(value, str | bool | int | float):
        return value
    return _text(value)
