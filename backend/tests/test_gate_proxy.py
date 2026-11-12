import asyncio
import socket

import pytest

from app import gate_proxy
from app.gate_proxy import GateProxy, Refusal

PUBLIC_IP = "93.184.215.14"
DNS = {
    "site.example": [PUBLIC_IP],
    "evil.example": ["10.0.0.5"],
    "mixed.example": [PUBLIC_IP, "127.0.0.1"],
}


def resolver(table):
    async def resolve(host: str, port: int) -> list[str]:
        if host not in table:
            raise socket.gaierror("not found")
        return table[host]

    return resolve


class Upstream:
    """Plays every site the gate approves with a local echo server, and records each connection it was asked for."""

    def __init__(self) -> None:
        self.asked: list[tuple[str, int]] = []

    async def __aenter__(self) -> "Upstream":
        self._server = await asyncio.start_server(self._echo, "127.0.0.1", 0)
        return self

    async def __aexit__(self, *exc_info) -> None:
        self._server.close()

    async def connect(self, address: str, port: int):
        self.asked.append((address, port))
        return await asyncio.open_connection("127.0.0.1", self._server.sockets[0].getsockname()[1])

    async def _echo(self, reader, writer) -> None:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
        writer.close()


async def socks_connect(gate: GateProxy, host: str, port: int, *, methods=b"\x00", command=1, address_type=3):
    """Speak SOCKS5 the way a browser does. Returns (reply code, reader, writer)."""
    proxy_host, proxy_port = gate.server.removeprefix("socks5://").rsplit(":", 1)
    reader, writer = await asyncio.open_connection(proxy_host, int(proxy_port))
    writer.write(bytes([5, len(methods)]) + methods)
    _, method = await reader.readexactly(2)
    if method != 0:
        return method, reader, writer
    address = {
        1: lambda: socket.inet_pton(socket.AF_INET, host),
        3: lambda: bytes([len(host.encode())]) + host.encode(),
        4: lambda: socket.inet_pton(socket.AF_INET6, host),
    }[address_type]()
    writer.write(bytes([5, command, 0, address_type]) + address + port.to_bytes(2, "big"))
    reply = await reader.readexactly(10)
    return reply[1], reader, writer


def test_approved_host_is_relayed_to_the_approved_ip():
    async def scenario():
        async with Upstream() as upstream, GateProxy(resolver(DNS), upstream.connect) as gate:
            code, reader, writer = await socks_connect(gate, "site.example", 443)
            writer.write(b"hello through the gate")
            echoed = await reader.readexactly(22)
            writer.close()
        return code, echoed, upstream.asked, gate

    code, echoed, asked, gate = asyncio.run(scenario())
    assert code == gate_proxy.SUCCEEDED
    assert echoed == b"hello through the gate"
    assert asked == [(PUBLIC_IP, 443)]
    assert gate.hosts == {"site.example": 1}
    assert gate.downloaded_bytes == 22
    assert not gate.refused


@pytest.mark.parametrize(
    "host, port, address_type, code, reason",
    [
        ("evil.example", 80, 3, gate_proxy.NOT_ALLOWED, "unsafe_url"),  # name pointing to a private IP
        ("mixed.example", 443, 3, gate_proxy.NOT_ALLOWED, "unsafe_url"),  # one private IP among public ones
        ("127.0.0.1", 80, 1, gate_proxy.NOT_ALLOWED, "unsafe_url"),
        ("169.254.169.254", 80, 1, gate_proxy.NOT_ALLOWED, "unsafe_url"),  # cloud metadata service
        ("::1", 443, 4, gate_proxy.NOT_ALLOWED, "unsafe_url"),
        ("site.example", 8080, 3, gate_proxy.NOT_ALLOWED, "unsafe_url"),  # non-web port on a public host
        ("site.example", 22, 3, gate_proxy.NOT_ALLOWED, "unsafe_url"),
        ("nowhere.example", 443, 3, gate_proxy.HOST_UNREACHABLE, "not_found"),
    ],
)
def test_unsafe_or_unknown_targets_are_refused_before_any_connection(host, port, address_type, code, reason):
    async def scenario():
        async with Upstream() as upstream, GateProxy(resolver(DNS), upstream.connect) as gate:
            reply, reader, writer = await socks_connect(gate, host, port, address_type=address_type)
            closed = await reader.read() == b""
            writer.close()
        return reply, closed, upstream.asked, gate

    reply, closed, asked, gate = asyncio.run(scenario())
    assert reply == code
    assert closed
    assert asked == []
    assert gate.refused == {Refusal(host, port, reason): 1}


@pytest.mark.parametrize(
    "methods, command, expected",
    [
        (b"\x02", 1, 0xFF),  # username/password only: we only offer "no authentication"
        (b"\x00", 2, gate_proxy.COMMAND_NOT_SUPPORTED),  # BIND
        (b"\x00", 3, gate_proxy.COMMAND_NOT_SUPPORTED),  # UDP ASSOCIATE: no UDP through the gate
    ],
)
def test_only_plain_connect_is_offered(methods, command, expected):
    async def scenario():
        async with Upstream() as upstream, GateProxy(resolver(DNS), upstream.connect) as gate:
            reply, _, writer = await socks_connect(gate, "site.example", 443, methods=methods, command=command)
            writer.close()
        return reply, upstream.asked

    reply, asked = asyncio.run(scenario())
    assert reply == expected
    assert asked == []


def test_download_budget_cuts_tunnels_and_refuses_new_ones():
    async def scenario():
        async with Upstream() as upstream, GateProxy(resolver(DNS), upstream.connect, max_download_bytes=1000) as gate:
            _, reader, writer = await socks_connect(gate, "site.example", 443)
            writer.write(b"x" * 5000)  # echoed back: 5000 bytes downloaded, over the 1000-byte budget
            received = await reader.read()  # tunnel is closed instead of passing the bytes on
            writer.close()
            refused, _, writer = await socks_connect(gate, "site.example", 443)
            writer.close()
        return received, refused, gate

    received, refused, gate = asyncio.run(scenario())
    assert len(received) < 5000
    assert gate.over_budget
    assert refused == gate_proxy.GENERAL_FAILURE
    assert gate.refused == {Refusal("site.example", 443, "over_budget"): 1}


def test_closing_the_proxy_closes_open_tunnels():
    async def scenario():
        async with Upstream() as upstream:
            gate = GateProxy(resolver(DNS), upstream.connect)
            async with gate:
                _, reader, writer = await socks_connect(gate, "site.example", 443)
            async with asyncio.timeout(2):
                leftover = await reader.read()  # returns at once because the proxy closed its side
            writer.close()
        return leftover

    assert asyncio.run(scenario()) == b""


def test_addresses_are_tried_in_the_resolvers_order_with_fallback():
    ipv6 = "2606:4700:4700::1111"

    async def scenario():
        async def resolve(host: str, port: int) -> list[str]:
            return [ipv6, PUBLIC_IP]  # the system's preferred order

        async with Upstream() as upstream:

            async def connect(address: str, port: int):
                if address == ipv6:
                    upstream.asked.append((address, port))
                    raise OSError("network unreachable")
                return await upstream.connect(address, port)

            async with GateProxy(resolve, connect) as gate:
                code, _, writer = await socks_connect(gate, "site.example", 443)
                writer.close()
        return code, upstream.asked

    code, asked = asyncio.run(scenario())
    assert code == gate_proxy.SUCCEEDED
    assert asked == [(ipv6, 443), (PUBLIC_IP, 443)]
