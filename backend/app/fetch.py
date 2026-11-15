"""Step 1 of a scan: can the site be reached, and where does it really end up? (DESIGN.md section 4)

Every request, including each redirect hop, passes the URL safety gate first, and its connection is pinned
to the exact IP addresses the gate approved. A DNS answer that changes in between (DNS rebinding) therefore
cannot send us somewhere else.
"""

import asyncio
import random
import ssl
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urljoin

import httpcore2

from .errors import ScanStopped
from .url_safety import Resolver, SafeUrl, check_url, system_resolver

MAX_REDIRECTS = 5
MAX_BODY_BYTES = 2_000_000
RETRY_DELAYS = (1.0, 2.0)  # seconds to wait before the 2nd and 3rd attempt (plus random jitter)
RETRY_STATUSES = (502, 503, 504)
REDIRECT_STATUSES = (301, 302, 303, 307, 308)
TIMEOUTS = {"connect": 10.0, "read": 15.0, "write": 10.0, "pool": 10.0}
SCANNER_TOKEN = "GlassBoxAudit/0.1"  # added to every user agent we send, so site owners can see who visited
# A real mobile browser string, so sites answer as they would for a customer, plus our own token so we are honest.
USER_AGENT = (
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) "
    f"Chrome/130.0.0.0 Mobile Safari/537.36 {SCANNER_TOKEN}"
)
TRANSIENT_ERRORS = (
    httpcore2.ConnectTimeout,
    httpcore2.ReadTimeout,
    httpcore2.WriteTimeout,
    httpcore2.ReadError,
    httpcore2.WriteError,
    httpcore2.RemoteProtocolError,
)

Emit = Callable[[str, dict[str, Any] | None], Awaitable[None]]


@dataclass(frozen=True)
class Hop:
    url: str
    status: int
    elapsed_ms: int


@dataclass(frozen=True)
class FetchResult:
    final_url: str
    status: int
    headers: dict[str, str]  # lowercase names
    body: bytes
    truncated: bool
    hops: tuple[Hop, ...]

    @property
    def content_type(self) -> str:
        return self.headers.get("content-type", "").split(";", 1)[0].strip().lower()


class PinnedBackend(httpcore2.AsyncNetworkBackend):
    """Opens connections only to IP addresses approved by the safety gate. It never looks names up itself."""

    def __init__(self, inner: httpcore2.AsyncNetworkBackend | None = None) -> None:
        self._inner = inner or httpcore2.AnyIOBackend()
        self._pins: dict[tuple[str, int], tuple[str, ...]] = {}

    def pin(self, safe: SafeUrl) -> None:
        self._pins[(safe.host, safe.port)] = safe.addresses

    async def connect_tcp(
        self,
        host: str,
        port: int,
        timeout: float | None = None,
        local_address: str | None = None,
        socket_options: Any = None,
    ) -> httpcore2.AsyncNetworkStream:
        addresses = self._pins.get((host, port))
        if not addresses:
            raise httpcore2.ConnectError(f"{host}:{port} was not approved by the safety gate")
        error: Exception | None = None
        for address in addresses:  # in the resolver's order, which prefers what works best on this machine
            try:
                return await self._inner.connect_tcp(
                    address, port, timeout=timeout, local_address=local_address, socket_options=socket_options
                )
            except (httpcore2.ConnectError, httpcore2.ConnectTimeout) as exc:
                error = exc
        assert error is not None
        raise error

    async def sleep(self, seconds: float) -> None:
        await self._inner.sleep(seconds)


async def fetch_page(
    raw_url: str,
    emit: Emit,
    resolve: Resolver = system_resolver,
    backend: PinnedBackend | None = None,
) -> FetchResult:
    """Fetch the page to audit; stop the scan if it is not a working web page."""
    result = await fetch(raw_url, emit, resolve, backend)
    try:
        _raise_if_unusable(result)
    except ScanStopped as stop:
        raise _with_hops(stop, list(result.hops)) from None
    return result


async def fetch(
    raw_url: str,
    emit: Emit,
    resolve: Resolver = system_resolver,
    backend: PinnedBackend | None = None,
    *,
    max_body_bytes: int | None = None,  # default: MAX_BODY_BYTES
) -> FetchResult:
    """Follow redirects through the safety gate and return whatever the final URL answers, any status."""
    backend = backend or PinnedBackend()
    hops: list[Hop] = []
    url = raw_url
    async with httpcore2.AsyncConnectionPool(network_backend=backend, max_connections=4) as pool:
        for _ in range(MAX_REDIRECTS + 1):
            try:
                safe = await check_url(url, resolve)  # the gate, before every request
            except ScanStopped as stop:
                if hops:  # the site itself sent us here
                    stop = ScanStopped(stop.reason, f"The site redirects to {url}. {stop.message}")
                raise _with_hops(stop, hops) from None
            backend.pin(safe)
            try:
                status, headers, body, truncated, elapsed_ms = await _get_with_retries(
                    pool, safe.url, MAX_BODY_BYTES if max_body_bytes is None else max_body_bytes
                )
            except ScanStopped as stop:
                raise _with_hops(stop, hops) from None
            hops.append(Hop(safe.url, status, elapsed_ms))

            location = headers.get("location")
            if status in REDIRECT_STATUSES and location:
                url = urljoin(safe.url, location)
                await emit(f"{safe.url} redirects to {url} ({status}, {elapsed_ms} ms)", None)
                continue
            await emit(f"{safe.url} answered {status} ({elapsed_ms} ms)", None)
            return FetchResult(safe.url, status, headers, body, truncated, tuple(hops))
    raise _with_hops(
        ScanStopped(
            "too_many_redirects",
            f"The site redirects more than {MAX_REDIRECTS} times in a row, so visitors may never reach a page.",
        ),
        hops,
    )


async def _get_with_retries(
    pool: httpcore2.AsyncConnectionPool, url: str, max_body_bytes: int
) -> tuple[int, dict[str, str], bytes, bool, int]:
    """Retry only problems that may go away by themselves (timeouts, dropped connections, 502/503/504)."""
    for attempt, delay in enumerate((0.0, *RETRY_DELAYS)):
        last_try = attempt == len(RETRY_DELAYS)
        if delay:
            await asyncio.sleep(delay + random.uniform(0, delay / 2))
        try:
            response = await _get(pool, url, max_body_bytes)
        except TRANSIENT_ERRORS:
            if last_try:
                raise ScanStopped(
                    "unreachable", "The site didn't respond in time, even after retrying.", {"url": url}
                ) from None
            continue
        except httpcore2.ConnectError as exc:
            if _is_dropped_connection(exc) and not last_try:
                continue
            raise _connect_failure(url, exc) from None
        if response[0] in RETRY_STATUSES and not last_try:
            continue
        return response
    raise AssertionError("unreachable")


async def _get(
    pool: httpcore2.AsyncConnectionPool, url: str, max_body_bytes: int
) -> tuple[int, dict[str, str], bytes, bool, int]:
    started = time.monotonic()
    headers = [
        (b"User-Agent", USER_AGENT.encode()),
        (b"Accept", b"text/html,application/xhtml+xml;q=0.9,*/*;q=0.8"),
        (b"Accept-Language", b"en"),
    ]
    async with pool.stream("GET", url, headers=headers, extensions={"timeout": TIMEOUTS}) as response:
        body = bytearray()
        truncated = False
        if response.status not in REDIRECT_STATUSES:
            async for chunk in response.aiter_stream():
                body += chunk
                if len(body) > max_body_bytes:
                    del body[max_body_bytes:]
                    truncated = True
                    break
    response_headers = {name.decode("latin-1").lower(): value.decode("latin-1") for name, value in response.headers}
    elapsed_ms = round((time.monotonic() - started) * 1000)
    return response.status, response_headers, bytes(body), truncated, elapsed_ms


def _connect_failure(url: str, exc: httpcore2.ConnectError) -> ScanStopped:
    ssl_error = _find_in_chain(exc, ssl.SSLError)
    if isinstance(ssl_error, ssl.SSLCertVerificationError):
        return ScanStopped(
            "tls_error",
            "The site's security certificate is not valid, so browsers show visitors a security warning.",
            {"url": url, "detail": ssl_error.verify_message},
        )
    if _is_dropped_connection(exc):
        return ScanStopped(
            "unreachable", "The connection to the site kept dropping, even after retrying.", {"url": url}
        )
    if ssl_error is not None:
        return ScanStopped(
            "tls_error", "A secure (HTTPS) connection to the site could not be set up.", {"url": url}
        )
    if _find_in_chain(exc, ConnectionRefusedError) is not None:
        return ScanStopped("unreachable", "The site refused the connection, so it looks offline.", {"url": url})
    return ScanStopped("unreachable", "We couldn't connect to the site.", {"url": url})


def _is_dropped_connection(exc: BaseException) -> bool:
    # The server hung up mid-connection (seen in practice as a TCP reset during the TLS handshake). Often temporary.
    if _find_in_chain(exc, ssl.SSLCertVerificationError) is not None:
        return False
    return _find_in_chain(exc, ConnectionResetError) is not None or _find_in_chain(exc, ssl.SSLEOFError) is not None


def _find_in_chain(exc: BaseException, kind: type[BaseException]) -> BaseException | None:
    # httpcore2 re-raises low-level errors implicitly, so the original sits in __context__, not __cause__.
    seen: set[int] = set()
    current: BaseException | None = exc
    while current is not None and id(current) not in seen:
        if isinstance(current, kind):
            return current
        seen.add(id(current))
        current = current.__cause__ or current.__context__
    return None


def _raise_if_unusable(result: FetchResult) -> None:
    status = result.status
    evidence = {"url": result.final_url, "status": status}
    if status in (401, 403, 429):
        raise ScanStopped(
            "blocked",
            f"The site refused our visit (status {status}). It may need a login or block automated visitors.",
            evidence,
        )
    if status in (404, 410):
        raise ScanStopped("page_not_found", f"This page doesn't exist (status {status}).", evidence)
    if status >= 500:
        raise ScanStopped(
            "server_error", f"The site's server is failing (status {status}), so visitors see an error.", evidence
        )
    if status >= 300:
        raise ScanStopped("http_error", f"The site answered with an unexpected status ({status}).", evidence)
    if result.content_type and result.content_type not in ("text/html", "application/xhtml+xml"):
        raise ScanStopped(
            "not_html",
            f"This address returns a {result.content_type} file, not a web page.",
            evidence | {"content_type": result.content_type},
        )


def _with_hops(stop: ScanStopped, hops: list[Hop]) -> ScanStopped:
    stop.evidence = stop.evidence | {"hops": [hop_view(h) for h in hops]}
    return stop


def hop_view(hop: Hop) -> dict[str, Any]:
    return {"url": hop.url, "status": hop.status, "elapsed_ms": hop.elapsed_ms}


def html_word_count(body: bytes) -> int:
    """Words in the raw HTML: roughly what a crawler that does not run JavaScript can read."""
    parser = _TextCounter()
    parser.feed(body.decode("utf-8", "replace"))
    parser.close()
    return parser.words


class _TextCounter(HTMLParser):
    HIDDEN = {"script", "style", "template", "svg"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.words = 0
        self._hidden_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in self.HIDDEN:
            self._hidden_depth += 1

    def handle_endtag(self, tag: str) -> None:
        if tag in self.HIDDEN and self._hidden_depth:
            self._hidden_depth -= 1

    def handle_data(self, data: str) -> None:
        if not self._hidden_depth:
            self.words += len(data.split())
