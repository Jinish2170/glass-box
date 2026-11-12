import asyncio
import datetime
import socket
import ssl
import struct
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpcore2
import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

from app import fetch
from app.errors import ScanStopped
from app.fetch import PinnedBackend, fetch_page

PUBLIC_IP = "93.184.215.14"
DNS = {
    "site.example": [PUBLIC_IP],
    "shop.example": [PUBLIC_IP],
    "internal.example": ["10.0.0.1"],
    "localhost": ["127.0.0.1"],
}
HTML = b"<html><head><title>Home</title></head><body>Hello</body></html>"


class Site(BaseHTTPRequestHandler):
    hits: dict[str, int] = {}

    def do_GET(self) -> None:
        Site.hits[self.path] = Site.hits.get(self.path, 0) + 1
        routes = {
            "/": (200, {"Content-Type": "text/html; charset=utf-8"}, HTML),
            "/redirect": (301, {"Location": "/final"}, b""),
            "/final": (200, {"Content-Type": "text/html"}, HTML),
            "/other-host": (302, {"Location": "http://shop.example/landing"}, b""),
            "/landing": (200, {"Content-Type": "text/html"}, HTML),
            "/to-private": (302, {"Location": "http://internal.example/secret"}, b""),
            "/to-localhost": (302, {"Location": "http://localhost/admin"}, b""),
            "/loop": (302, {"Location": "/loop"}, b""),
            "/no-location": (302, {}, b""),
            "/missing": (404, {"Content-Type": "text/html"}, b"nope"),
            "/forbidden": (403, {"Content-Type": "text/html"}, b"no"),
            "/broken": (500, {"Content-Type": "text/html"}, b"oops"),
            "/down": (503, {"Content-Type": "text/html"}, b"busy"),
            "/pdf": (200, {"Content-Type": "application/pdf"}, b"%PDF-1.4"),
            "/big": (200, {"Content-Type": "text/html"}, b"x" * 5000),
        }
        if self.path == "/flaky":  # fails once, then works
            status, headers, body = (503, {}, b"") if Site.hits["/flaky"] == 1 else routes["/"]
        elif self.path == "/slow":
            time.sleep(1)
            status, headers, body = routes["/"]
        else:
            status, headers, body = routes.get(self.path, routes["/missing"])
        self.send_response(status)
        for name, value in headers.items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args) -> None:
        pass


@pytest.fixture(scope="module")
def server_port():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Site)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_address[1]
    server.shutdown()


@pytest.fixture(autouse=True)
def fast_retries(monkeypatch):
    Site.hits.clear()
    monkeypatch.setattr(fetch, "RETRY_DELAYS", (0.01, 0.01))


class LocalSite(httpcore2.AnyIOBackend):
    """Plays the approved public IP using the local test server, and records every connection we were asked for."""

    def __init__(self, port: int) -> None:
        self.port = port
        self.connected_to: list[str] = []

    async def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        self.connected_to.append(host)
        assert host == PUBLIC_IP, f"connection to an unapproved address: {host}"
        return await super().connect_tcp("127.0.0.1", self.port, timeout=timeout)


def resolver(table):
    async def resolve(host: str, port: int) -> list[str]:
        if host not in table:
            raise socket.gaierror("not found")
        return table[host]

    return resolve


def fetch_path(path: str, port: int, resolve=resolver(DNS)):
    site = LocalSite(port)
    events: list[str] = []

    async def emit(message, data):
        events.append(message)

    async def go():
        return await fetch_page(f"http://site.example{path}", emit, resolve, PinnedBackend(site))

    try:
        return asyncio.run(go()), events, site
    except ScanStopped as stop:
        return stop, events, site


def test_reachable_page_returns_body_and_evidence(server_port):
    result, events, site = fetch_path("/", server_port)
    assert result.status == 200
    assert result.final_url == "http://site.example/"
    assert result.content_type == "text/html"
    assert result.body == HTML
    assert [h.status for h in result.hops] == [200]
    assert events[0].startswith("http://site.example/ answered 200")
    assert site.connected_to == [PUBLIC_IP]


def test_redirects_are_followed_and_recorded(server_port):
    result, events, _ = fetch_path("/redirect", server_port)
    assert result.final_url == "http://site.example/final"
    assert [(h.url, h.status) for h in result.hops] == [
        ("http://site.example/redirect", 301),
        ("http://site.example/final", 200),
    ]
    assert "redirects to http://site.example/final" in events[0]


def test_redirect_to_another_public_host_is_checked_and_followed(server_port):
    result, _, _ = fetch_path("/other-host", server_port)
    assert result.final_url == "http://shop.example/landing"


@pytest.mark.parametrize("path", ["/to-private", "/to-localhost"])
def test_redirect_to_private_address_stops_before_visiting(server_port, path):
    stop, _, site = fetch_path(path, server_port)
    assert isinstance(stop, ScanStopped)
    assert stop.reason == "unsafe_url"
    assert stop.message.startswith("The site redirects to http://")
    assert site.connected_to == [PUBLIC_IP]  # only the first, approved hop was ever visited
    assert [h["status"] for h in stop.evidence["hops"]] == [302]


def test_dns_rebinding_cannot_move_the_connection(server_port):
    answers = iter([[PUBLIC_IP], ["127.0.0.1"]])  # attacker flips the DNS answer after our first check

    async def rebinding(host: str, port: int) -> list[str]:
        return next(answers)

    stop, _, site = fetch_path("/redirect", server_port, resolve=rebinding)
    # Hop 1 went to the pinned public IP; hop 2's fresh check saw 127.0.0.1 and stopped before connecting.
    assert site.connected_to == [PUBLIC_IP]
    assert isinstance(stop, ScanStopped) and stop.reason == "unsafe_url"


def test_redirect_loop_stops(server_port):
    stop, _, _ = fetch_path("/loop", server_port)
    assert stop.reason == "too_many_redirects"
    assert len(stop.evidence["hops"]) == fetch.MAX_REDIRECTS + 1


@pytest.mark.parametrize(
    "path, reason",
    [
        ("/missing", "page_not_found"),
        ("/forbidden", "blocked"),
        ("/broken", "server_error"),
        ("/no-location", "http_error"),
        ("/pdf", "not_html"),
    ],
)
def test_unusable_answers_stop_with_reason_and_evidence(server_port, path, reason):
    stop, _, _ = fetch_path(path, server_port)
    assert isinstance(stop, ScanStopped)
    assert stop.reason == reason
    assert stop.evidence["hops"][-1]["url"] == f"http://site.example{path}"


def test_temporary_failure_is_retried(server_port):
    result, _, _ = fetch_path("/flaky", server_port)
    assert result.status == 200
    assert Site.hits["/flaky"] == 2


def test_persistent_failure_gives_up_after_retries(server_port):
    stop, _, _ = fetch_path("/down", server_port)
    assert stop.reason == "server_error"
    assert Site.hits["/down"] == 1 + len(fetch.RETRY_DELAYS)


def test_permanent_errors_are_not_retried(server_port):
    fetch_path("/missing", server_port)
    assert Site.hits["/missing"] == 1


def test_slow_site_is_unreachable(server_port, monkeypatch):
    monkeypatch.setattr(fetch, "TIMEOUTS", fetch.TIMEOUTS | {"read": 0.2})
    stop, _, _ = fetch_path("/slow", server_port)
    assert stop.reason == "unreachable"
    assert Site.hits["/slow"] == 1 + len(fetch.RETRY_DELAYS)


def test_refused_connection_is_unreachable_without_retry():
    with socket.socket() as probe:  # find a port nobody listens on
        probe.bind(("127.0.0.1", 0))
        closed_port = probe.getsockname()[1]
    stop, _, site = fetch_path("/", closed_port)
    assert stop.reason == "unreachable"
    assert stop.message == "The site refused the connection, so it looks offline."
    assert site.connected_to == [PUBLIC_IP]


def test_large_pages_are_truncated(server_port, monkeypatch):
    monkeypatch.setattr(fetch, "MAX_BODY_BYTES", 1000)
    result, _, _ = fetch_path("/big", server_port)
    assert result.truncated
    assert len(result.body) == 1000


def test_backend_refuses_hosts_the_gate_did_not_approve():
    site = LocalSite(1)
    with pytest.raises(httpcore2.ConnectError):
        asyncio.run(PinnedBackend(site).connect_tcp("evil.example", 80))
    assert site.connected_to == []


class QuietServer(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address) -> None:
        pass  # failed TLS handshakes are expected in these tests


@pytest.fixture(scope="module")
def self_signed_context(tmp_path_factory) -> ssl.SSLContext:
    """Server-side TLS settings with a self-signed certificate, so tests exercise the real TLS library."""
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "site.example")])
    now = datetime.datetime.now(datetime.UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)  # issued by itself = self-signed
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now)
        .not_valid_after(now + datetime.timedelta(days=1))
        .add_extension(x509.SubjectAlternativeName([x509.DNSName("site.example")]), critical=False)
        .sign(key, hashes.SHA256())
    )
    folder = tmp_path_factory.mktemp("tls")
    cert_file, key_file = folder / "cert.pem", folder / "key.pem"
    cert_file.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    key_file.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
        )
    )
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert_file, key_file)
    return context


@pytest.fixture(scope="module")
def self_signed_port(self_signed_context):
    server = QuietServer(("127.0.0.1", 0), Site)
    server.socket = self_signed_context.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_address[1]
    server.shutdown()


@pytest.fixture
def resets_first_handshake(self_signed_context):
    """Like the flaky server seen in practice: the first connection is reset mid TLS handshake, later ones work."""
    listener = socket.create_server(("127.0.0.1", 0))
    connections: list[socket.socket] = []

    def serve() -> None:
        while True:
            try:
                conn, _ = listener.accept()
            except OSError:
                return
            connections.append(conn)
            if len(connections) == 1:
                conn.recv(4096)  # read the client's hello, then hang up with a TCP reset
                conn.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
            else:
                try:
                    self_signed_context.wrap_socket(conn, server_side=True)
                except (ssl.SSLError, OSError):
                    pass  # the client rejects our self-signed certificate, as expected
            conn.close()

    threading.Thread(target=serve, daemon=True).start()
    yield listener.getsockname()[1], connections
    listener.close()


def fetch_https(port: int):
    async def go():
        return await fetch_page(
            "https://site.example/", lambda *_: asyncio.sleep(0), resolver(DNS), PinnedBackend(LocalSite(port))
        )

    with pytest.raises(ScanStopped) as stopped:
        asyncio.run(go())
    return stopped.value


def test_invalid_certificate_is_reported_as_tls_error(self_signed_port):
    stop = fetch_https(self_signed_port)
    assert stop.reason == "tls_error"
    assert "self-signed" in stop.evidence["detail"]


def test_connection_reset_during_handshake_is_retried(resets_first_handshake):
    port, connections = resets_first_handshake
    stop = fetch_https(port)
    # Attempt 1 was reset; attempt 2 got far enough to see (and reject) the certificate.
    assert len(connections) == 2
    assert stop.reason == "tls_error"


@pytest.mark.parametrize(
    "html, words",
    [
        (b"<p>one two</p><script>var a = 'not words';</script><style>.x { color: red }</style>", 2),
        (b"<template><p>hidden template</p></template><svg><text>chart label</text></svg><p>three</p>", 1),
        (b"<p>caf\xc3\xa9 &amp; bar</p>", 3),
        (b"", 0),
    ],
)
def test_html_word_count_counts_readable_text_only(html, words):
    assert fetch.html_word_count(html) == words
