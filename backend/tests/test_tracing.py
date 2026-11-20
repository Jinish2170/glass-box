"""Tracing: spans carry what Phoenix needs, nest under one root per scan, and cost nothing when off."""

import asyncio

import pytest

from app import llm, pipeline, tracing

sdk = pytest.importorskip("opentelemetry.sdk.trace")
from opentelemetry.sdk.trace.export import SimpleSpanProcessor  # noqa: E402
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter  # noqa: E402


@pytest.fixture
def spans(monkeypatch):
    exporter = InMemorySpanExporter()
    provider = sdk.TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(exporter))
    monkeypatch.setattr(tracing, "_provider", provider)
    return exporter


def test_steps_nest_under_a_root_and_carry_openinference_attributes(spans):
    with tracing.span("scan", "CHAIN", session="job1", root=True):
        with tracing.span("ai review", "AGENT") as agent:
            agent.set(agent__steps=3)
            with tracing.span("llm call", "LLM") as call:
                call.messages("llm.input_messages", [{"role": "user", "content": "hi"}])
                call.set(llm__token_count__total=7)
    by_name = {s.name: s for s in spans.get_finished_spans()}
    assert by_name["scan"].parent is None
    assert by_name["ai review"].parent.span_id == by_name["scan"].context.span_id
    assert by_name["llm call"].parent.span_id == by_name["ai review"].context.span_id
    llm_attributes = by_name["llm call"].attributes
    assert llm_attributes["openinference.span.kind"] == "LLM"
    assert llm_attributes["llm.input_messages.0.message.content"] == "hi"
    assert llm_attributes["llm.token_count.total"] == 7
    assert by_name["scan"].attributes["session.id"] == "job1"
    assert by_name["ai review"].attributes["agent.steps"] == 3


def test_an_exception_marks_the_span_failed_and_still_propagates(spans):
    with pytest.raises(ValueError):
        with tracing.span("speed test"):
            raise ValueError("boom")
    (finished,) = spans.get_finished_spans()
    assert finished.status.status_code.name == "ERROR" and finished.events[0].name == "exception"


def test_huge_prompts_are_cut_to_a_readable_size(spans):
    with tracing.span("llm call", "LLM") as call:
        call.messages("m", [{"role": "user", "content": "x" * (tracing.MAX_TEXT + 500)}])
    content = spans.get_finished_spans()[0].attributes["m.0.message.content"]
    assert len(content) < tracing.MAX_TEXT + 100 and content.endswith("[500 more characters]")


def test_the_model_call_records_model_fallback_and_tokens(spans, monkeypatch):
    monkeypatch.setenv("TOKEN_HARBOR_BASE_URL", "https://llm.test/v1")
    monkeypatch.setenv("TOKEN_HARBOR_API_KEY", "secret-key")

    async def post(url, body, headers):
        reply = b'{"choices":[{"message":{"content":"ok"}}],"usage":{"prompt_tokens":10,"completion_tokens":2}}'
        return 200, {}, reply

    asyncio.run(llm.call([{"role": "user", "content": "hi"}], post=post))
    attributes = spans.get_finished_spans()[0].attributes
    assert attributes["llm.model_name"] == llm.MAIN_MODEL and attributes["llm.fallback_used"] is False
    assert attributes["llm.token_count.total"] == 12
    assert "secret-key" not in str(dict(attributes))  # the key is a header; it must never reach a trace


def test_off_by_default_nothing_is_recorded():
    assert tracing._provider is None
    with tracing.span("scan") as traced:
        traced.set(a=1)
        traced.output("x")


def test_a_scan_starts_its_own_trace_unless_told_to_join_the_callers(spans, monkeypatch):
    async def fake_scan(job, **options):
        return {"outcome": "incomplete"}

    monkeypatch.setattr(pipeline, "_scan", fake_scan)
    job = type("J", (), {"url": "https://x.example", "mode": "quick", "id": "job1"})()

    async def go(new_trace):
        with tracing.span("outer", root=True):
            await pipeline.run_scan(job, new_trace=new_trace)

    for new_trace in (True, False):
        spans.clear()
        asyncio.run(go(new_trace))
        by_name = {s.name: s for s in spans.get_finished_spans()}
        joined = by_name["scan"].context.trace_id == by_name["outer"].context.trace_id
        assert joined is (not new_trace)
