"""The model adapter against a scripted server: no network, no real model."""

import asyncio
import json

import httpcore2
import pytest

from app import llm

KEY = "test-key-not-real"
HANG = object()


def answer(status=200, headers=None, *, tool_calls=(), content=None, usage=(120, 30)):
    body = {
        "choices": [{"message": {"role": "assistant", "content": content, "tool_calls": list(tool_calls) or None}}],
        "usage": {"prompt_tokens": usage[0], "completion_tokens": usage[1]},
    }
    return status, headers or {}, json.dumps(body).encode()


def error(status, message="", code="error"):
    return status, {}, json.dumps({"error": {"message": message, "code": code}}).encode()


class Server:
    """Plays back answers in order and records each request."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.requests = []

    async def __call__(self, url, body, headers):
        self.requests.append((url, body, headers))
        reply = self.answers.pop(0)
        if reply is HANG:
            await asyncio.sleep(10)
        if isinstance(reply, BaseException):
            raise reply
        return reply

    @property
    def models(self):
        return [body["model"] for _, body, _ in self.requests]


@pytest.fixture(autouse=True)
def configured(monkeypatch):
    monkeypatch.setenv("TOKEN_HARBOR_BASE_URL", "https://llm.example/v1/")
    for name in llm.API_KEY_VARIABLES[1:]:
        monkeypatch.delenv(name, raising=False)  # a real second key in the environment must not leak into tests
    monkeypatch.setenv("TOKEN_HARBOR_API_KEY", KEY)
    monkeypatch.setattr(llm, "RETRY_DELAYS", (0.0, 0.0))
    monkeypatch.setattr(llm, "_active_key", 0)


def call(server, tools=None):
    return asyncio.run(llm.call([{"role": "user", "content": "hi"}], tools, post=server))


def test_reply_carries_tool_calls_tokens_and_allowance():
    tool_call = {"id": "c1", "type": "function", "function": {"name": "finish", "arguments": "{}"}}
    headers = {"x-th-free-used-pct": "7", "x-th-free-resets": "2026-11-20T00:00:00Z"}
    server = Server(answer(headers=headers, tool_calls=[tool_call]))
    tools = [{"type": "function", "function": {"name": "finish", "parameters": {"type": "object"}}}]
    reply = call(server, tools)
    assert reply.model == llm.MAIN_MODEL
    assert reply.tool_calls == (llm.ToolCall("c1", "finish", "{}"),)
    assert (reply.usage.prompt_tokens, reply.usage.completion_tokens, reply.usage.total) == (120, 30, 150)
    assert reply.allowance == {"used_pct": "7", "resets": "2026-11-20T00:00:00Z"}
    assert reply.as_message() == {"role": "assistant", "content": None, "tool_calls": [tool_call]}
    url, body, sent_headers = server.requests[0]
    assert url == "https://llm.example/v1/chat/completions"
    assert body["tools"] == tools and body["max_tokens"] == llm.MAX_OUTPUT_TOKENS
    assert sent_headers["Authorization"] == f"Bearer {KEY}"


def test_outage_is_retried_then_falls_back_to_the_second_model():
    server = Server(error(503), httpcore2.ReadTimeout("slow"), error(502), answer(content="hello"))
    reply = call(server)
    assert server.models == [llm.MAIN_MODEL] * 3 + [llm.FALLBACK_MODEL]
    assert reply.model == llm.FALLBACK_MODEL
    assert reply.content == "hello"
    assert reply.allowance is None  # MiMo routes send no allowance headers


def test_rate_limit_and_hung_calls_are_retried_on_the_same_model(monkeypatch):
    monkeypatch.setitem(llm.CALL_TIMEOUT_SECONDS, llm.MAIN_MODEL, 0.05)
    server = Server(error(429, "slow down"), HANG, answer())
    assert call(server).model == llm.MAIN_MODEL
    assert server.models == [llm.MAIN_MODEL] * 3


def test_permanent_errors_fail_fast_without_fallback():
    server = Server(error(403, "Please confirm free-model data sharing", "free_models_disabled"))
    with pytest.raises(llm.LlmError) as raised:
        call(server)
    assert len(server.requests) == 1
    assert "HTTP 403" in str(raised.value) and "data sharing" in str(raised.value)
    assert KEY not in str(raised.value)


def test_gives_up_when_both_models_keep_failing():
    server = Server(*[error(500)] * 6)
    with pytest.raises(llm.LlmError, match="after retries"):
        call(server)
    assert server.models == [llm.MAIN_MODEL] * 3 + [llm.FALLBACK_MODEL] * 3


def test_unexpected_reply_shape_counts_as_a_failed_attempt():
    server = Server((200, {}, b"<html>gateway</html>"), (200, {}, b'{"choices": []}'), answer())
    assert call(server).model == llm.MAIN_MODEL
    assert len(server.requests) == 3


def test_missing_configuration_is_reported_before_any_request(monkeypatch):
    monkeypatch.delenv("TOKEN_HARBOR_API_KEY")
    server = Server()
    with pytest.raises(llm.LlmError, match="not configured"):
        call(server)
    assert server.requests == []


def test_dropped_and_refused_connections_are_retried_then_fall_back():
    dropped = httpcore2.RemoteProtocolError("Server disconnected without sending a response.")
    server = Server(dropped, httpcore2.ConnectError("refused"), httpcore2.ReadError("reset"), answer(content="hi"))
    assert call(server).model == llm.FALLBACK_MODEL
    assert server.models == [llm.MAIN_MODEL] * 3 + [llm.FALLBACK_MODEL]


def test_a_connection_that_keeps_failing_is_reported_as_such():
    server = Server(*[httpcore2.ConnectError("refused")] * 6)
    with pytest.raises(llm.LlmError, match="connection failed"):
        call(server)


def test_odd_error_bodies_fail_fast_with_a_readable_reason():
    for reply, reason in [
        ((401, {}, json.dumps({"error": "Unauthorized"}).encode()), "HTTP 401): Unauthorized"),
        ((403, {}, b"<html>blocked by the CDN</html>"), "HTTP 403)"),
    ]:
        server = Server(reply)
        with pytest.raises(llm.LlmError) as raised:
            call(server)
        assert reason in str(raised.value)
        assert len(server.requests) == 1


def test_a_reply_with_no_message_counts_as_a_failed_attempt():
    function_not_object = {"choices": [{"message": {"tool_calls": [{"id": "c1", "function": "finish"}]}}]}
    server = Server(
        (200, {}, b'{"choices": [{"message": null}]}'), (200, {}, json.dumps(function_not_object).encode()), answer()
    )
    assert call(server).model == llm.MAIN_MODEL
    assert len(server.requests) == 3


SECOND_KEY = "second-test-key-not-real"


def bearer(server):
    return [headers["Authorization"] for _, _, headers in server.requests]


def test_a_429_moves_to_the_next_key_at_once_and_later_calls_start_there(monkeypatch):
    monkeypatch.setenv("TOKEN_HARBOR_API_KEY_2", SECOND_KEY)
    monkeypatch.setattr(llm, "RETRY_DELAYS", (60.0, 60.0))  # a wait would hang the test: switching must not wait
    server = Server(error(429, "allowance used"), answer(content="ok"), answer(content="again"))
    assert call(server).content == "ok"
    assert call(server).content == "again"
    assert bearer(server) == [f"Bearer {KEY}", f"Bearer {SECOND_KEY}", f"Bearer {SECOND_KEY}"]
    assert server.models == [llm.MAIN_MODEL] * 3  # no model fallback was needed


def test_when_every_key_is_limited_it_waits_and_retries_like_with_one_key(monkeypatch):
    monkeypatch.setenv("TOKEN_HARBOR_API_KEY_2", SECOND_KEY)
    server = Server(error(429), error(429), answer(content="ok"))
    assert call(server).content == "ok"
    assert bearer(server) == [f"Bearer {KEY}", f"Bearer {SECOND_KEY}", f"Bearer {SECOND_KEY}"]  # then retries the key in use


def test_when_every_key_keeps_failing_the_error_names_no_key(monkeypatch):
    monkeypatch.setenv("TOKEN_HARBOR_API_KEY_2", SECOND_KEY)
    server = Server(*[error(429)] * 12)
    with pytest.raises(llm.LlmError) as caught:
        call(server)
    assert "HTTP 429" in str(caught.value) and KEY not in str(caught.value) and SECOND_KEY not in str(caught.value)


def test_blank_and_repeated_keys_are_ignored(monkeypatch):
    monkeypatch.setenv("TOKEN_HARBOR_API_KEY_2", "")
    monkeypatch.setenv("TOKEN_HARBOR_API_KEY_3", KEY)
    assert llm.api_keys() == [KEY]
    monkeypatch.setenv("TOKEN_HARBOR_API_KEY_2", SECOND_KEY)
    assert llm.api_keys() == [KEY, SECOND_KEY]
