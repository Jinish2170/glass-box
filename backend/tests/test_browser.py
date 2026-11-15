"""Real Chromium tests. The test site is served locally but reached as "site.example" -> PUBLIC_IP through the gate,
exactly like a real public site. A canary server on 127.0.0.1 records anything that slips past the gate."""

import asyncio
import functools
import socket
import socketserver
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpcore2
import pytest
from fastapi.testclient import TestClient
from playwright.async_api import async_playwright

from app.browser import BrowserSession
from app.errors import ScanStopped
from app.fetch import PinnedBackend
from app.llm import Reply, ToolCall, Usage
from app.main import create_app
from app.pipeline import run_scan

PUBLIC_IP = "93.184.215.14"
DNS = {"site.example": [PUBLIC_IP], "evil.example": ["10.0.0.5"]}

HOME = b"""<!doctype html><html lang="en"><head><title>Rosa's Kitchen</title>
<meta name="description" content="Wood-fired pizza in Ahmedabad">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script type="application/ld+json">{"@context": "https://schema.org", "@type": "Restaurant",
 "address": {"@type": "PostalAddress", "addressLocality": "Ahmedabad"}}</script></head>
<body><h1>Rosa's Kitchen</h1><h2 style="display: none">Hidden offer</h2><button>Book a table</button>
<a href="/about">About us</a> <a href="https://other.example/">Partner</a>
<a href="tel:+15550100">Call</a> <a href="mailto:hello@site.example?subject=hi">Email</a>
<img src="/missing.png"><form><label for="e">Your email</label><input id="e" type="email" required></form>
<div id="menu"></div>
<script>document.getElementById("menu").innerText = "Menu built by JavaScript: margherita pizza and more";</script>
</body></html>"""


def attack_page(canary_port: int, udp_port: int) -> bytes:
    target = f"http://127.0.0.1:{canary_port}"
    return f"""<!doctype html><title>attack</title><p id="ran"></p>
<img src="{target}/img"><img src="http://evil.example/img"><img src="http://127.0.0.1/img">
<link rel="stylesheet" href="{target}/css"><iframe src="{target}/iframe"></iframe>
<script>
fetch("{target}/fetch", {{mode: "no-cors"}}).catch(() => {{}});
navigator.sendBeacon("{target}/beacon");
try {{ new WebSocket("ws://127.0.0.1:{canary_port}/ws"); }} catch (e) {{}}
const pc = new RTCPeerConnection({{iceServers: [{{urls: "stun:127.0.0.1:{udp_port}"}},
  {{urls: "turn:127.0.0.1:{canary_port}?transport=tcp", username: "u", credential: "p"}}]}});
pc.createDataChannel("x");
pc.createOffer().then((offer) => pc.setLocalDescription(offer));
document.getElementById("ran").innerText = "attack script ran";
</script>""".encode()


class Canary:
    """Records every TCP connection and UDP packet that reaches it."""

    def __init__(self) -> None:
        self.hits: list[str] = []
        hits = self.hits

        class Tcp(socketserver.BaseRequestHandler):
            def handle(self):
                hits.append(f"tcp {self.request.recv(200)[:40]!r}")

        class Udp(socketserver.BaseRequestHandler):
            def handle(self):
                hits.append(f"udp {len(self.request[0])} bytes")

        self.tcp = socketserver.ThreadingTCPServer(("127.0.0.1", 0), Tcp)
        self.udp = socketserver.ThreadingUDPServer(("127.0.0.1", 0), Udp)
        for server in (self.tcp, self.udp):
            server.daemon_threads = True
            threading.Thread(target=server.serve_forever, daemon=True).start()


@pytest.fixture(scope="module")
def canary():
    canary = Canary()
    yield canary
    canary.tcp.shutdown()
    canary.udp.shutdown()


@pytest.fixture(scope="module")
def site_port(canary):
    attack = attack_page(canary.tcp.server_address[1], canary.udp.server_address[1])
    routes = {
        "/": (200, {"Content-Type": "text/html"}, HOME),
        "/attack": (200, {"Content-Type": "text/html"}, attack),
        "/to-private": (302, {"Location": "http://evil.example/secret"}, b""),
        "/script-to-private": (
            200,
            {"Content-Type": "text/html"},
            b"<p>hi</p><script>setTimeout(() => { location.href = 'http://evil.example/secret'; }, 50)</script>",
        ),
    }

    class Site(BaseHTTPRequestHandler):
        def do_GET(self):
            status, headers, body = routes.get(self.path, (404, {"Content-Type": "text/plain"}, b"missing"))
            self.send_response(status)
            for name, value in headers.items():
                self.send_header(name, value)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Site)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server.server_address[1]
    server.shutdown()


@pytest.fixture(autouse=True)
def fresh_canary(canary):
    canary.hits.clear()


async def resolve(host: str, port: int) -> list[str]:
    if host not in DNS:
        raise socket.gaierror("not found")
    return DNS[host]


class LocalNetwork:
    """Plays the approved public IP with the local site, and records every connection the gate let through."""

    def __init__(self, site_port: int) -> None:
        self.site_port = site_port
        self.asked: list[tuple[str, int]] = []

    async def connect(self, address: str, port: int):
        self.asked.append((address, port))
        if (address, port) != (PUBLIC_IP, 80):
            raise ConnectionRefusedError(f"unapproved address {address}:{port}")
        return await asyncio.open_connection("127.0.0.1", self.site_port)


class LocalSiteBackend(httpcore2.AnyIOBackend):
    """The same mapping for step 1's HTTP client (see test_fetch.py)."""

    def __init__(self, port: int) -> None:
        self.port = port

    async def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        assert host == PUBLIC_IP, f"connection to an unapproved address: {host}"
        return await super().connect_tcp("127.0.0.1", self.port, timeout=timeout)


def visit(path: str, site_port: int, files_dir):
    network = LocalNetwork(site_port)

    async def go():
        async with BrowserSession(files_dir, resolve=resolve, connect=network.connect) as browser:
            try:
                page = await browser.open_page(f"http://site.example{path}", "home")
            except ScanStopped as stop:
                page = stop
            return page, browser.network()

    page, gate_log = asyncio.run(go())
    return page, gate_log, network.asked


def test_page_is_read_as_a_visitor_on_a_phone_sees_it(site_port, tmp_path):
    page, gate_log, asked = visit("/", site_port, tmp_path)
    facts = page["facts"]
    assert page["url"] == "http://site.example/"
    assert page["status"] == 200
    assert page["device"] == {"name": "Pixel 7", "viewport": {"width": 412, "height": 839}}
    assert facts["title"] == "Rosa's Kitchen"
    assert facts["meta_description"] == "Wood-fired pizza in Ahmedabad"
    assert facts["lang"] == "en"
    assert facts["headings"] == [
        {"level": 1, "text": "Rosa's Kitchen", "visible": True},
        {"level": 2, "text": "Hidden offer", "visible": False},  # kept: search engines still read it
    ]
    assert "Menu built by JavaScript" in facts["text"]  # only exists after the page's script ran
    assert {"text": "Book a table", "above_fold": True} in facts["buttons"]
    links = {link["text"]: link for link in facts["links"]}
    assert links["About us"]["internal"] is True
    assert links["Partner"]["internal"] is False
    assert page["contact"] == {"phone_links": ["+15550100"], "email_links": ["hello@site.example"]}
    assert facts["forms"] == [{"fields": [{"type": "email", "label": "Your email", "required": True}]}]
    assert facts["images"] == {"total": 1, "missing_alt": 1, "broken": 1}
    assert set(facts["structured_data_types"]) == {"Restaurant", "PostalAddress"}
    assert "404 http://site.example/missing.png" in page["problems"]["error_responses"]
    for name in ("home-top.jpg", "home-full.jpg"):
        assert (tmp_path / name).read_bytes()[:3] == b"\xff\xd8\xff"  # JPEG
    assert page["screenshots"] == {"top": "home-top.jpg", "full": "home-full.jpg", "full_page_cut": False}
    assert set(asked) == {(PUBLIC_IP, 80)}
    assert gate_log["refused"] == []


def test_page_cannot_reach_private_addresses(site_port, canary, tmp_path):
    page, gate_log, asked = visit("/attack", site_port, tmp_path)
    assert "attack script ran" in page["facts"]["text"]  # the attempts really happened
    assert canary.hits == []  # nothing reached the private server: no HTTP, WebSocket, TURN or WebRTC UDP
    assert set(asked) == {(PUBLIC_IP, 80)}  # the only connections opened went to the approved IP
    refused = {(r["host"], r["port"], r["reason"]) for r in gate_log["refused"]}
    assert ("127.0.0.1", canary.tcp.server_address[1], "unsafe_url") in refused
    assert ("evil.example", 80, "unsafe_url") in refused
    assert ("127.0.0.1", 80, "unsafe_url") in refused


def test_canary_catches_a_browser_without_the_gate(site_port, canary):
    # Control for the test above: the same page in a plain browser does reach the canary, so "no hits" means blocked.
    async def go():
        async with async_playwright() as p:
            browser = await p.chromium.launch()
            page = await browser.new_page()
            await page.goto(f"http://127.0.0.1:{site_port}/attack")
            await page.wait_for_timeout(2000)
            await browser.close()

    asyncio.run(go())
    assert any(hit.startswith("tcp") for hit in canary.hits)
    assert any(hit.startswith("udp") for hit in canary.hits)  # WebRTC goes around any proxy unless told not to


@pytest.mark.parametrize("path", ["/to-private", "/script-to-private"])
def test_navigation_to_a_private_address_stops_the_scan(path, site_port, tmp_path):
    stop, _, asked = visit(path, site_port, tmp_path)
    assert isinstance(stop, ScanStopped)
    assert stop.reason == "unsafe_url"
    assert stop.evidence["url"] == "http://evil.example/secret"
    assert "private network" in stop.message
    assert set(asked) == {(PUBLIC_IP, 80)}


def test_scan_saves_screenshots_and_serves_them(site_port):
    network = LocalNetwork(site_port)
    async def no_speed_check(url: str) -> dict:
        return {"status": "not_checked", "reason": "test"}

    async def model(messages, tools):
        assert '<page_content url="http://site.example/">' in messages[1]["content"]
        finding = '{"area": "Clarity", "title": "The title names the business", "evidence_ref": "home.facts.title", ' \
            '"impact": "Visitors know where they are.", "fix": "Keep it"}'  # fmt: skip
        calls = (ToolCall("1", "record_finding", finding), ToolCall("2", "finish", "{}"))
        return Reply("fake", None, calls, Usage(100, 20), None)

    pipeline = functools.partial(
        run_scan,
        resolve=resolve,
        backend=PinnedBackend(LocalSiteBackend(site_port)),
        connect=network.connect,
        speed_check=no_speed_check,
        model=model,
    )
    with TestClient(create_app(pipeline=pipeline)) as client:
        job_id = client.post("/api/scans", json={"url": "http://site.example/"}).json()["job_id"]
        deadline = time.monotonic() + 60
        while (job := client.get(f"/api/scans/{job_id}").json())["status"] not in ("done", "failed"):
            assert time.monotonic() < deadline
            time.sleep(0.1)
        result = job["result"]
        assert job["status"] == "done", job
        assert result["home"]["facts"]["title"] == "Rosa's Kitchen"
        assert result["words"]["raw_html"] < result["words"]["in_browser"]  # the page's script added content
        assert result["links"]["counts"] == {"broken": 1, "domain_not_found": 1}  # /about is 404, other.example unknown
        assert result["seo"]["robots_txt"]["found"] is False
        assert result["seo"]["page"]["h1_count"] == 1
        assert result["speed"] == {"status": "not_checked", "reason": "test"}
        assert result["findings"][0]["evidence"] == {"ref": "home.facts.title", "value": "Rosa's Kitchen"}
        assert result["agent"]["stop_reason"] == "finished"
        assert result["agent"]["tokens"]["total"] == 120
        image = client.get(f"/api/scans/{job_id}/files/home-top.jpg")
        assert image.status_code == 200
        assert image.headers["content-type"] == "image/jpeg"
        assert image.content[:3] == b"\xff\xd8\xff"
        for name in ("nothing.jpg", "home-top.png", "..%2F..%2Fetc%2Fpasswd", "HOME-TOP.JPG"):
            assert client.get(f"/api/scans/{job_id}/files/{name}").status_code == 404
        assert client.get(f"/api/scans/{'0' * 32}/files/home-top.jpg").status_code == 404
