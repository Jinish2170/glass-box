"""Puts every connection the browser makes through the URL safety gate (DESIGN.md section 4).

A browser opening one page fetches dozens of other things by itself: images, scripts, iframes, fetch() calls,
WebSockets, redirects. The browser is launched with this small SOCKS5 proxy as its only way out, so each of those
connections passes the same check as the first URL (public IPs, ports 80/443) and goes to the exact addresses the
check approved (DNS pinning, as in fetch.py).
"""

import asyncio
import ipaddress
from collections import Counter
from collections.abc import Awaitable, Callable, Hashable
from dataclasses import dataclass

from .errors import ScanStopped
from .url_safety import Resolver, check_host, system_resolver

HANDSHAKE_TIMEOUT_SECONDS = 10.0
CONNECT_TIMEOUT_SECONDS = 10.0
MAX_DOWNLOAD_BYTES = 50_000_000  # per browser session: a cost limit, and a finding when a site needs more
MAX_RECORDED = 200  # distinct entries kept per log below; a page can invent endless host names

# SOCKS5 reply codes (RFC 1928, section 6)
SUCCEEDED = 0
GENERAL_FAILURE = 1
NOT_ALLOWED = 2
HOST_UNREACHABLE = 4
COMMAND_NOT_SUPPORTED = 7
ADDRESS_TYPE_NOT_SUPPORTED = 8

Streams = tuple[asyncio.StreamReader, asyncio.StreamWriter]
Connector = Callable[[str, int], Awaitable[Streams]]


@dataclass(frozen=True)
class Refusal:
    host: str
    port: int
    reason: str  # "unsafe_url" or "not_found" (from the gate), "unreachable", or "over_budget"


async def open_connection(address: str, port: int) -> Streams:
    return await asyncio.open_connection(address, port)


class GateProxy:
    """Use as `async with GateProxy() as gate:` and give the browser `gate.server` as its proxy."""

    def __init__(
        self,
        resolve: Resolver = system_resolver,
        connect: Connector = open_connection,
        max_download_bytes: int = MAX_DOWNLOAD_BYTES,
    ) -> None:
        self._resolve = resolve
        self._connect = connect
        self._max_download_bytes = max_download_bytes
        self.refused: Counter[Refusal] = Counter()
        self.hosts: Counter[str] = Counter()  # connections per approved host: who the page talks to
        self.downloaded_bytes = 0
        self._server: asyncio.Server | None = None
        self._handlers: set[asyncio.Task[None]] = set()

    @property
    def server(self) -> str:
        assert self._server is not None, "use GateProxy as an async context manager"
        host, port = self._server.sockets[0].getsockname()[:2]
        return f"socks5://{host}:{port}"

    @property
    def over_budget(self) -> bool:
        return self.downloaded_bytes > self._max_download_bytes

    async def __aenter__(self) -> "GateProxy":
        self._server = await asyncio.start_server(self._handle, "127.0.0.1", 0)
        return self

    async def __aexit__(self, *exc_info: object) -> None:
        assert self._server is not None
        self._server.close()
        for task in self._handlers:
            task.cancel()
        await asyncio.gather(*self._handlers, return_exceptions=True)
        await self._server.wait_closed()

    async def _handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        task = asyncio.current_task()
        assert task is not None
        self._handlers.add(task)
        site: Streams | None = None
        try:
            async with asyncio.timeout(HANDSHAKE_TIMEOUT_SECONDS):
                target = await _read_connect_request(reader, writer)
            if target is not None:
                site = await self._open(*target, writer)  # DNS and connect have their own timeouts
            if site is not None:
                writer.write(_reply(SUCCEEDED))
                await self._relay(reader, writer, *site)
        except (OSError, asyncio.IncompleteReadError, TimeoutError):
            pass  # one side hung up or stalled; the browser sees a failed request
        finally:
            self._handlers.discard(task)
            writer.close()
            if site is not None:
                site[1].close()

    async def _open(self, host: str, port: int, writer: asyncio.StreamWriter) -> Streams | None:
        if self.over_budget:
            return self._refuse(writer, Refusal(host, port, "over_budget"), GENERAL_FAILURE)
        try:
            addresses = await check_host(host, port, self._resolve)  # the gate, before every connection
        except ScanStopped as stop:
            code = HOST_UNREACHABLE if stop.reason == "not_found" else NOT_ALLOWED
            return self._refuse(writer, Refusal(host, port, stop.reason), code)
        for address in addresses:  # in the resolver's order, which prefers what works best on this machine
            try:
                async with asyncio.timeout(CONNECT_TIMEOUT_SECONDS):
                    streams = await self._connect(address, port)
            except (OSError, TimeoutError):
                continue
            _count(self.hosts, host)
            return streams
        return self._refuse(writer, Refusal(host, port, "unreachable"), HOST_UNREACHABLE)

    def _refuse(self, writer: asyncio.StreamWriter, refusal: Refusal, code: int) -> None:
        _count(self.refused, refusal)
        writer.write(_reply(code))

    async def _relay(
        self,
        browser_reader: asyncio.StreamReader,
        browser_writer: asyncio.StreamWriter,
        site_reader: asyncio.StreamReader,
        site_writer: asyncio.StreamWriter,
    ) -> None:
        # Bytes are copied as they are: HTTPS stays encrypted end to end, and the browser checks the certificate.
        uploads = asyncio.create_task(self._pipe(browser_reader, site_writer, counted=False))
        downloads = asyncio.create_task(self._pipe(site_reader, browser_writer, counted=True))
        try:
            await asyncio.wait((uploads, downloads), return_when=asyncio.FIRST_COMPLETED)
        finally:
            uploads.cancel()
            downloads.cancel()
            await asyncio.gather(uploads, downloads, return_exceptions=True)

    async def _pipe(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter, *, counted: bool) -> None:
        while data := await reader.read(65536):
            if counted:
                self.downloaded_bytes += len(data)
                if self.over_budget:
                    return
            writer.write(data)
            await writer.drain()


async def _read_connect_request(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> tuple[str, int] | None:
    """Read a SOCKS5 greeting and CONNECT request (RFC 1928). Returns (host, port), or None after refusing."""
    version, method_count = await reader.readexactly(2)
    methods = await reader.readexactly(method_count)
    if version != 5 or 0 not in methods:  # we only offer "no authentication" (method 0)
        writer.write(bytes([5, 0xFF]))
        return None
    writer.write(bytes([5, 0]))

    version, command, _, address_type = await reader.readexactly(4)
    if address_type == 1:
        host = str(ipaddress.IPv4Address(await reader.readexactly(4)))
    elif address_type == 4:
        host = str(ipaddress.IPv6Address(await reader.readexactly(16)))
    elif address_type == 3:
        name = await reader.readexactly((await reader.readexactly(1))[0])
        if not name.isascii():  # browsers send international names in ASCII form ("xn--...")
            writer.write(_reply(GENERAL_FAILURE))
            return None
        host = name.decode("ascii")
    else:
        writer.write(_reply(ADDRESS_TYPE_NOT_SUPPORTED))
        return None
    port = int.from_bytes(await reader.readexactly(2), "big")
    if version != 5 or command != 1:  # CONNECT only: no BIND, no UDP relay
        writer.write(_reply(COMMAND_NOT_SUPPORTED))
        return None
    return host, port


def _reply(code: int) -> bytes:
    return bytes([5, code, 0, 1, 0, 0, 0, 0, 0, 0])  # bound address 0.0.0.0:0 (browsers ignore it)


def _count(counter: Counter, key: Hashable) -> None:
    if key in counter or len(counter) < MAX_RECORDED:
        counter[key] += 1
