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

from app import browser as browser_module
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


# A long page: 9,500 CSS pixels in bands, the last one a footer.
TALL = (
    b'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0">'
    + b"".join(f'<div style="height:1000px;background:hsl({n * 36},70%,60%)">Band {n}</div>'.encode() for n in range(9))
    + b'<footer style="height:500px;background:#123">Footer</footer></body>'
)

# A small site for Standard scans: a homepage whose links lead to good, missing, unsafe and skipped pages.
SMALL_SITE_HOME = b"""<!doctype html><title>Rosa's</title><nav><a href="/contact">Contact</a> <a href="/about">About</a>
<a href="/to-private">Specials</a> <a href="/menu.pdf">Menu (PDF)</a> <a href="/login">Log in</a></nav>"""
CONTACT = b"""<!doctype html><title>Contact Rosa's</title><a href="tel:+15550100">Call</a>
<a href="/old-menu">Old menu</a>"""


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
        "/tall": (200, {"Content-Type": "text/html"}, TALL),
        "/rosa": (200, {"Content-Type": "text/html"}, SMALL_SITE_HOME),
        "/contact": (200, {"Content-Type": "text/html"}, CONTACT),
        # A site whose own script fails once with a server error, like a CDN hiccup, then works.
        "/flaky": (
            200,
            {"Content-Type": "text/html"},
            b"<h1>Shell</h1><script src='/flaky.js'></script>",
        ),
        # A JavaScript app that crashes on every load, like a Next.js build with a missing chunk.
        "/crashes": (
            200,
            {"Content-Type": "text/html"},
            ("<main>" + "Our studio builds production AI systems. " * 40 + "</main><script>document.body.innerHTML ="
             " '<h2>Application error: a client-side exception has occurred while loading site.example</h2>'</script>").encode(),
        ),
        "/to-private": (302, {"Location": "http://evil.example/secret"}, b""),
        "/script-to-private": (
            200,
            {"Content-Type": "text/html"},
            b"<p>hi</p><script>setTimeout(() => { location.href = 'http://evil.example/secret'; }, 50)</script>",
        ),
    }

    flaky_hits = []

    class Site(BaseHTTPRequestHandler):
        def do_GET(self):
            status, headers, body = routes.get(self.path, (404, {"Content-Type": "text/plain"}, b"missing"))
            if self.path == "/flaky.js":
                flaky_hits.append(1)
                status, headers = (503, {}) if len(flaky_hits) == 1 else (200, {"Content-Type": "text/javascript"})
                body = b"" if status == 503 else b"document.body.insertAdjacentHTML('beforeend', '<p>Real content from the app</p>')"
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
    h1, hidden = facts["headings"]
    assert {k: h1[k] for k in ("level", "text", "visible")} == {"level": 1, "text": "Rosa's Kitchen", "visible": True}
    # kept: search engines still read it; it has no box because nothing is drawn on screen
    assert {k: hidden[k] for k in ("level", "text", "visible", "box")} == {"level": 2, "text": "Hidden offer", "visible": False, "box": None}
    x, y, w, h = h1["box"]  # where the report draws its proof: on the page, inside the phone width
    assert 0 <= x < 412 and y >= 0 and 0 < w <= 412 and h > 0
    assert "Menu built by JavaScript" in facts["text"]  # only exists after the page's script ran
    assert {"text": "Book a table", "above_fold": True} in [{k: b[k] for k in ("text", "above_fold")} for b in facts["buttons"]]
    links = {link["text"]: link for link in facts["links"]}
    assert links["About us"]["internal"] is True
    assert links["Partner"]["internal"] is False
    assert page["contact"] == {"phone_links": ["+15550100"], "email_links": ["hello@site.example"]}
    [form] = facts["forms"]
    assert form["fields"] == [{"type": "email", "label": "Your email", "required": True}]
    assert form["box"][1] > h1["box"][1]  # the form sits below the main heading on the page
    assert facts["images"] == {"total": 1, "missing_alt": 1, "broken": 1}
    assert set(facts["structured_data_types"]) == {"Restaurant", "PostalAddress"}
    assert "404 http://site.example/missing.png" in page["problems"]["error_responses"]
    for name in ("home-top.jpg", "home-full-1.jpg"):
        assert (tmp_path / name).read_bytes()[:3] == b"\xff\xd8\xff"  # JPEG
    assert page["screenshots"] == {
        "top": "home-top.jpg", "full": ["home-full-1.jpg"], "full_height": facts["page_height"], "full_page_cut": False
    }  # fmt: skip
    assert set(asked) == {(PUBLIC_IP, 80)}
    assert gate_log["refused"] == []


def test_a_server_error_on_the_sites_own_script_gets_one_reload(site_port, canary, tmp_path):
    page, _, _ = visit("/flaky", site_port, tmp_path)
    assert "Real content from the app" in page["facts"]["text"]  # judged on the reload, not the broken first load
    assert page["reloaded_after"] == ["503 http://site.example/flaky.js"]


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


def jpeg_size(data: bytes) -> tuple[int, int]:
    """(width, height) from a JPEG's start-of-frame header."""
    i = 2
    while True:
        marker, length = data[i + 1], int.from_bytes(data[i + 2 : i + 4])
        if marker in (0xC0, 0xC1, 0xC2):
            return int.from_bytes(data[i + 7 : i + 9]), int.from_bytes(data[i + 5 : i + 7])
        i += 2 + length


def test_long_pages_are_saved_whole_in_segments(site_port, tmp_path):
    page, _, _ = visit("/tall", site_port, tmp_path)
    shots = page["screenshots"]
    assert page["facts"]["page_height"] == 9_500
    assert shots == {
        "top": "home-top.jpg", "full": ["home-full-1.jpg", "home-full-2.jpg", "home-full-3.jpg"],
        "full_height": 9_500, "full_page_cut": False,
    }  # fmt: skip
    sizes = [jpeg_size((tmp_path / name).read_bytes()) for name in shots["full"]]
    assert sizes == [(412, 4_000), (412, 4_000), (412, 1_500)]  # together: the whole page, footer included


def test_pages_past_the_height_limit_say_where_they_were_cut(site_port, tmp_path, monkeypatch):
    monkeypatch.setattr(browser_module, "MAX_FULL_PAGE_HEIGHT", 6_000)
    page, _, _ = visit("/tall", site_port, tmp_path)
    shots = page["screenshots"]
    assert (shots["full"], shots["full_height"], shots["full_page_cut"]) == (["home-full-1.jpg", "home-full-2.jpg"], 6_000, True)
    assert jpeg_size((tmp_path / "home-full-2.jpg").read_bytes()) == (412, 2_000)


def test_standard_scan_visits_the_sites_main_pages_and_records_failures(site_port):
    network = LocalNetwork(site_port)
    prompts = []

    async def no_speed_check(url: str) -> dict:
        return {"status": "not_checked", "reason": "test"}

    async def model(messages, tools):
        prompts.append(messages[1]["content"])
        return Reply("fake", None, (ToolCall("1", "finish", "{}"),), Usage(100, 20), None)

    pipeline = functools.partial(
        run_scan, resolve=resolve, backend=PinnedBackend(LocalSiteBackend(site_port)), connect=network.connect,
        speed_check=no_speed_check, model=model,
    )  # fmt: skip
    with TestClient(create_app(pipeline=pipeline)) as client:
        job_id = client.post("/api/scans", json={"url": "http://site.example/rosa", "mode": "standard"}).json()["job_id"]
        deadline = time.monotonic() + 90
        while (job := client.get(f"/api/scans/{job_id}").json())["status"] not in ("done", "failed"):
            assert time.monotonic() < deadline
            time.sleep(0.1)
        assert job["status"] == "done", job
        pages = job["result"]["pages"]
        assert [(p["name"], p["url"], p["label"]) for p in pages] == [
            ("page2", "http://site.example/contact", "Contact"),
            ("page3", "http://site.example/about", "About"),
            ("page4", "http://site.example/to-private", "To private"),
        ]  # the PDF and the login page are not pages to audit
        assert pages[0]["page"]["facts"]["title"] == "Contact Rosa's"
        assert pages[0]["page"]["screenshots"]["full"] == ["page2-full-1.jpg"]
        assert pages[1]["page"]["status"] == 404  # opened: a missing page is what a visitor would see
        assert "private network" in pages[2]["error"] and "page" not in pages[2]
        messages = [e["message"] for e in job["events"]]
        assert "Visiting page 2 of 4: Contact (http://site.example/contact)" in messages
        assert any(m.startswith("Couldn't open page 4 of 4 (http://site.example/to-private)") for m in messages)
        assert "Visited 3 of 4 pages" in messages
        links = {r["url"]: r["result"] for r in job["result"]["links"]["results"]}
        assert links["http://site.example/old-menu"] == "broken"  # found on the contact page
        assert '{"page2": ' in prompts[0] and '{"page3": ' in prompts[0] and "page4" not in prompts[0]
        assert client.get(f"/api/scans/{job_id}/files/page2-full-1.jpg").status_code == 200
        # The same pages on a laptop screen: their own visit, their own proof.
        home_desktop = job["result"]["home"]["desktop"]
        assert home_desktop["device"] == {"name": "Desktop Chrome", "viewport": {"width": 1440, "height": 900}}
        assert home_desktop["screenshots"]["top"] == "home-desktop-top.jpg"
        shot = client.get(f"/api/scans/{job_id}/files/home-desktop-full-1.jpg")
        assert shot.status_code == 200 and jpeg_size(shot.content)[0] == 1440
        assert pages[0]["page"]["desktop"]["screenshots"]["top"] == "page2-desktop-top.jpg"
        assert any(e["message"].startswith("Desktop view of http://site.example/contact") for e in job["events"])
        assert '"desktop": {' in prompts[0]


def test_a_page_that_only_shows_an_error_screen_stops_before_links_speed_and_ai(site_port):
    network = LocalNetwork(site_port)
    later_steps = []

    async def speed_check(url: str) -> dict:
        later_steps.append("speed")
        return {"status": "not_checked", "reason": "test"}

    async def model(messages, tools):
        later_steps.append("ai")
        return Reply("fake", None, (ToolCall("1", "finish", "{}"),), Usage(100, 20), None)

    pipeline = functools.partial(
        run_scan, resolve=resolve, backend=PinnedBackend(LocalSiteBackend(site_port)), connect=network.connect,
        speed_check=speed_check, model=model,
    )  # fmt: skip
    with TestClient(create_app(pipeline=pipeline)) as client:
        job_id = client.post("/api/scans", json={"url": "http://site.example/crashes", "mode": "standard"}).json()["job_id"]
        deadline = time.monotonic() + 90
        while (job := client.get(f"/api/scans/{job_id}").json())["status"] not in ("done", "failed"):
            assert time.monotonic() < deadline
            time.sleep(0.1)
    result = job["result"]
    assert (result["outcome"], result["reason"]) == ("stopped", "render_failed"), result
    assert result["evidence"]["error_screen"].startswith("Application error") and result["evidence"]["reloaded"] is True
    assert result["evidence"]["words_in_html"] > 200 > result["evidence"]["words_in_browser"]
    assert later_steps == []  # no speed test and no AI tokens spent on an error screen
    assert not any(e["message"].startswith(("Checking links", "Visiting page")) for e in job["events"])
