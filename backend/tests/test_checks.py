"""Static checks: links, technical SEO, speed. Sites are local servers reached as public names, as in test_fetch.py."""

import asyncio
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpcore2
import pytest

from app import fetch
from app.fetch import PinnedBackend, fetch_page
from app.links import check_links
from app.seo import check_seo
from app.speed import check_speed, summarize

PUBLIC_IP = "93.184.215.14"
DNS = {"site.example": [PUBLIC_IP], "nosite.example": [PUBLIC_IP], "internal.example": ["10.0.0.1"]}
ROBOTS = b"""User-agent: GPTBot
Disallow: /

User-agent: *
Disallow: /admin

Sitemap: http://site.example/sitemap-main.xml
"""
SITEMAP = b"""<?xml version="1.0"?><urlset><url><loc>http://site.example/</loc></url>
<url><loc>http://site.example/menu</loc></url></urlset>"""
ROUTES = {
    "site.example": {
        "/": (200, {"Content-Type": "text/html"}, b"<title>Home</title>"),
        "/ok": (200, {"Content-Type": "text/html"}, b"fine"),
        "/moved": (301, {"Location": "/ok"}, b""),
        "/gone": (404, {}, b""),
        "/members": (403, {}, b""),
        "/crash": (500, {}, b""),
        "/to-private": (302, {"Location": "http://internal.example/"}, b""),
        "/robots.txt": (200, {"Content-Type": "text/plain"}, ROBOTS),
        "/sitemap-main.xml": (200, {"Content-Type": "application/xml"}, SITEMAP),
    },
    "nosite.example": {  # a site with neither robots.txt nor sitemap, set to noindex by header
        "/": (200, {"Content-Type": "text/html", "X-Robots-Tag": "noindex"}, b"<title>Hidden</title>"),
    },
}


class Site(BaseHTTPRequestHandler):
    def do_GET(self):
        host = self.headers["Host"].split(":")[0]
        status, headers, body = ROUTES[host].get(self.path, (404, {}, b""))
        self.send_response(status)
        for name, value in headers.items():
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


@pytest.fixture(scope="module")
def backend_factory():
    server = ThreadingHTTPServer(("127.0.0.1", 0), Site)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    port = server.server_address[1]

    class LocalSite(httpcore2.AnyIOBackend):
        async def connect_tcp(self, host, port_, timeout=None, local_address=None, socket_options=None):
            assert host == PUBLIC_IP, f"connection to an unapproved address: {host}"
            return await super().connect_tcp("127.0.0.1", port, timeout=timeout)

    def make() -> PinnedBackend:
        return PinnedBackend(LocalSite())

    make.port = port
    yield make
    server.shutdown()


@pytest.fixture(autouse=True)
def fast_retries(monkeypatch):
    monkeypatch.setattr(fetch, "RETRY_DELAYS", (0.01, 0.01))


async def resolve(host: str, port: int) -> list[str]:
    if host not in DNS:
        raise socket.gaierror("not found")
    return DNS[host]


def link(href: str, internal: bool = True) -> dict:
    return {"text": href, "href": href, "visible": True, "above_fold": False, "internal": internal}


def test_links_are_classified_by_what_visitors_would_get(backend_factory):
    links = [
        link("http://site.example/ok"),
        link("http://site.example/ok#reviews"),  # same page as /ok
        link("http://site.example/moved"),
        link("http://site.example/gone"),
        link("http://site.example/members"),
        link("http://site.example/crash"),
        link("http://site.example/to-private"),
        link("http://dead.example/", internal=False),
        {"text": "Call", "href": "tel:+15550100", "visible": True, "above_fold": False},  # not a web link
    ]
    report = asyncio.run(check_links(links, resolve, backend_factory()))
    results = {r["url"].removeprefix("http://"): r["result"] for r in report["results"]}
    assert results == {
        "site.example/ok": "ok",
        "site.example/moved": "ok",
        "site.example/gone": "broken",
        "site.example/members": "blocked",  # we can't tell, so not counted as a problem
        "site.example/crash": "server_error",
        "site.example/to-private": "unsafe_url",
        "dead.example/": "domain_not_found",
    }
    assert report["checked"] == 7
    assert {r["result"] for r in report["problems"]} == {"broken", "server_error", "unsafe_url", "domain_not_found"}


def page_and_home(url: str, backend, **facts):
    async def quiet(message, data):
        pass

    page = asyncio.run(fetch_page(url, quiet, resolve, backend))
    home = {
        "url": page.final_url,
        "facts": {
            "title": "Home",
            "meta_description": None,
            "meta_robots": None,
            "meta_viewport": "width=device-width",
            "canonical": None,
            "lang": "en",
            "headings": [{"level": 1, "text": "Home", "visible": False}],
            "structured_data_types": [],
            "images": {"total": 2, "missing_alt": 1, "broken": 0},
        }
        | facts,
    }
    return page, home


def test_seo_reads_robots_rules_and_sitemap(backend_factory):
    page, home = page_and_home("http://site.example/", backend_factory(), canonical="http://site.example/other")
    seo = asyncio.run(check_seo(page, home, resolve, backend_factory()))
    assert seo["robots_txt"]["found"] is True
    assert seo["robots_txt"]["search_crawlers_allowed"] == {"Googlebot": True, "Bingbot": True}
    assert seo["robots_txt"]["ai_crawlers_allowed"]["GPTBot"] is False
    assert seo["robots_txt"]["ai_crawlers_allowed"]["ClaudeBot"] is True
    assert seo["sitemap"] == {
        "found": True,
        "url": "http://site.example/sitemap-main.xml",  # taken from robots.txt, not guessed
        "is_index": False,
        "entries": 2,
        "entries_cut": False,
    }
    assert seo["indexing"]["noindex"] is False
    assert seo["indexing"]["canonical_points_elsewhere"] is True
    assert seo["page"]["https"] is False
    assert (seo["page"]["h1_count"], seo["page"]["h1_visible_count"]) == (1, 0)


def test_seo_reports_missing_files_and_noindex_header(backend_factory):
    page, home = page_and_home("http://nosite.example/", backend_factory())
    seo = asyncio.run(check_seo(page, home, resolve, backend_factory()))
    assert seo["robots_txt"]["found"] is False
    assert seo["robots_txt"]["status"] == 404
    assert all(seo["robots_txt"]["ai_crawlers_allowed"].values())  # no robots.txt = nobody is blocked
    assert seo["sitemap"] == {"found": False, "tried": ["http://nosite.example/sitemap.xml"]}
    assert seo["indexing"]["noindex"] is True
    assert seo["indexing"]["x_robots_tag"] == "noindex"


PSI_RESPONSE = {  # shape of a real PageSpeed Insights v5 answer, trimmed
    "id": "https://example.com/",
    "loadingExperience": {
        "metrics": {
            "LARGEST_CONTENTFUL_PAINT_MS": {"percentile": 3100, "category": "AVERAGE"},
            "CUMULATIVE_LAYOUT_SHIFT_SCORE": {"percentile": 12, "category": "AVERAGE"},
            "INTERACTION_TO_NEXT_PAINT": {"percentile": 180, "category": "FAST"},
        },
        "overall_category": "AVERAGE",
    },
    "lighthouseResult": {
        "finalDisplayedUrl": "https://example.com/",
        "fetchTime": "2026-11-15T10:00:00.000Z",
        "categories": {"performance": {"score": 0.62}},
        "audits": {
            "largest-contentful-paint": {"numericValue": 4523.7},
            "cumulative-layout-shift": {"numericValue": 0.10234},
        },
    },
}


def test_speed_report_keeps_real_visitor_and_lab_numbers_apart():
    summary = summarize(PSI_RESPONSE)
    assert summary["field"] == {
        "scope": "page",
        "overall": "AVERAGE",
        "metrics": {
            "lcp_ms": {"p75": 3100, "rating": "AVERAGE"},
            "cls": {"p75": 0.12, "rating": "AVERAGE"},  # Google sends CLS x100
            "inp_ms": {"p75": 180, "rating": "FAST"},
        },
    }
    assert summary["lab"] == {"performance_score": 62, "metrics": {"lcp_ms": 4524, "cls": 0.102}}
    assert summary["measured_at"] == "2026-11-15T10:00:00.000Z"


def test_speed_falls_back_to_site_data_or_reports_none():
    only_origin = {
        "loadingExperience": {"origin_fallback": True, "metrics": PSI_RESPONSE["loadingExperience"]["metrics"]},
        "originLoadingExperience": PSI_RESPONSE["loadingExperience"],
        "lighthouseResult": PSI_RESPONSE["lighthouseResult"],
    }
    assert summarize(only_origin)["field"]["scope"] == "site"
    no_data = {"loadingExperience": {}, "lighthouseResult": PSI_RESPONSE["lighthouseResult"]}
    assert summarize(no_data)["field"] == {"scope": None, "overall": None, "metrics": {}}


def test_without_api_key_lighthouse_runs_on_our_gated_browser(backend_factory):
    # Real Lighthouse + Chromium. The site is reached only through the gate (DNS table + local connector).
    asked: list[tuple[str, int]] = []
    server_port = backend_factory.port

    async def connect(address: str, port: int):
        asked.append((address, port))
        if (address, port) != (PUBLIC_IP, 80):
            raise ConnectionRefusedError(address)
        return await asyncio.open_connection("127.0.0.1", server_port)

    result = asyncio.run(check_speed("http://site.example/ok", api_key="", resolve=resolve, connect=connect))
    assert result["status"] == "checked", result
    assert result["source"] == "lighthouse"
    assert 0 <= result["lab"]["performance_score"] <= 100
    assert "lcp_ms" in result["lab"]["metrics"]
    assert result["field"]["scope"] is None  # no real-visitor data without Google's API
    assert result["verify_link"] == "https://pagespeed.web.dev/analysis?url=http%3A%2F%2Fsite.example%2Fok&form_factor=mobile"
    assert set(asked) == {(PUBLIC_IP, 80)}
