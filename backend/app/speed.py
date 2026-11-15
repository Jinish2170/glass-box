"""Static check: page speed (DESIGN.md section 8).

With a working PageSpeed Insights API key we use Google's service. Without one we run Google's Lighthouse ourselves,
on our own gated browser: the same lab test, but no real-visitor data (that only comes from Google's API).

Two kinds of numbers, never mixed up in the report:
- Field data (CrUX): real Chrome users over the last 28 days, 75th percentile. The evidence clients can't dispute.
  Missing field data is itself a finding: Google doesn't see enough visitors.
- Lab data (Lighthouse): one simulated phone load run by Google. Useful for diagnosis, not a claim about visitors.
Every result carries a link the client can open to check it themselves.
"""

import asyncio
import json
import os
import socket
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode

import httpcore2
from playwright.async_api import async_playwright

from .browser import BROWSER_ARGS
from .gate_proxy import Connector, GateProxy, open_connection
from .url_safety import Resolver, system_resolver

PSI_ENDPOINT = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed"
TIMEOUTS = {"connect": 10.0, "read": 90.0, "write": 10.0, "pool": 10.0}  # Lighthouse runs take 10-60 s
RETRY_DELAY_SECONDS = 3.0
FIELD_METRICS = {  # CrUX metric name -> our name
    "LARGEST_CONTENTFUL_PAINT_MS": "lcp_ms",
    "INTERACTION_TO_NEXT_PAINT": "inp_ms",
    "CUMULATIVE_LAYOUT_SHIFT_SCORE": "cls",
    "FIRST_CONTENTFUL_PAINT_MS": "fcp_ms",
    "EXPERIMENTAL_TIME_TO_FIRST_BYTE": "ttfb_ms",
}
LAB_AUDITS = {  # Lighthouse audit id -> our name
    "largest-contentful-paint": "lcp_ms",
    "first-contentful-paint": "fcp_ms",
    "total-blocking-time": "tbt_ms",
    "cumulative-layout-shift": "cls",
    "speed-index": "speed_index_ms",
}


LIGHTHOUSE = Path(__file__).resolve().parent.parent / "lighthouse" / "node_modules" / ".bin" / "lighthouse"
LIGHTHOUSE_TIMEOUT_SECONDS = 150
LIGHTHOUSE_MAX_LOAD_MS = 45_000
INCOMPLETE_WARNING = "too slowly"  # Lighthouse's own warning that the page never finished loading


async def check_speed(
    url: str,
    api_key: str | None = None,
    *,
    resolve: Resolver = system_resolver,
    connect: Connector = open_connection,
) -> dict[str, Any]:
    api_key = api_key if api_key is not None else os.getenv("PAGESPEED_API_KEY")
    if api_key:
        result = await check_with_pagespeed(url, api_key)
        if result["status"] == "checked":
            return result
    return await check_with_lighthouse(url, resolve=resolve, connect=connect)


def verify_link(url: str) -> str:
    """Anyone can run Google's test on this page in a browser, free, and compare."""
    return f"https://pagespeed.web.dev/analysis?url={quote(url, safe='')}&form_factor=mobile"


async def check_with_lighthouse(
    url: str, *, resolve: Resolver = system_resolver, connect: Connector = open_connection
) -> dict[str, Any]:
    """Run Lighthouse (mobile, simulated slow 4G, like PageSpeed) against a fresh browser that only goes out through
    the safety gate."""
    verify = verify_link(url)
    port = _free_port()
    async with GateProxy(resolve, connect) as gate, async_playwright() as playwright:
        # Full Chromium: the stripped-down headless shell doesn't paint pages for Lighthouse ("NO_FCP").
        browser = await playwright.chromium.launch(
            channel="chromium",
            args=[*BROWSER_ARGS, f"--remote-debugging-port={port}"],
            proxy={"server": gate.server},
        )
        try:
            process = await asyncio.create_subprocess_exec(
                str(LIGHTHOUSE),
                url,
                f"--port={port}",
                "--output=json",
                "--only-categories=performance",
                "--quiet",
                f"--max-wait-for-load={LIGHTHOUSE_MAX_LOAD_MS}",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            try:
                async with asyncio.timeout(LIGHTHOUSE_TIMEOUT_SECONDS):
                    out, err = await process.communicate()
            except TimeoutError:
                return {"status": "unsure", "reason": "Lighthouse took too long", "verify_link": verify}
            finally:
                if process.returncode is None:  # timed out, or the scan was cancelled
                    process.kill()
                    await process.wait()
        finally:
            await browser.close()
    if process.returncode != 0:
        detail = err.decode("utf-8", "replace").strip().splitlines()[-1:] or ["no output"]
        return {"status": "unsure", "reason": f"Lighthouse failed: {detail[0][:200]}", "verify_link": verify}
    report = json.loads(out)
    summary = summarize({"lighthouseResult": report})
    warnings = report.get("runWarnings") or []
    if any(INCOMPLETE_WARNING in warning for warning in warnings):
        # Lighthouse says its own numbers may be wrong: keep them for debugging, claim nothing.
        return {
            "status": "unsure",
            "source": "lighthouse",
            "reason": "The page never finished loading during the test",
            "verify_link": verify,
            **summary,
        }
    return {
        "status": "checked",
        "source": "lighthouse",
        "note": "Lab test only; real-visitor data needs a working PageSpeed Insights API key",
        "verify_link": verify,
        **summary,
    }


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


async def check_with_pagespeed(url: str, api_key: str) -> dict[str, Any]:
    verify = verify_link(url)
    query = urlencode({"url": url, "strategy": "mobile", "category": "performance", "key": api_key})
    status, data = 0, {}
    async with httpcore2.AsyncConnectionPool() as pool:
        for attempt in (1, 2):
            try:
                status, data = await _get_json(pool, f"{PSI_ENDPOINT}?{query}")
            except (httpcore2.TimeoutException, httpcore2.NetworkError, json.JSONDecodeError):
                status, data = 0, {}
            temporary = status == 0 or status == 429 or status >= 500  # no answer, rate limit, server error
            if not temporary or attempt == 2:
                break
            await asyncio.sleep(RETRY_DELAY_SECONDS)
    if status != 200:
        # Google's message only; the request URL (which holds the key) is never stored.
        message = data.get("error", {}).get("message", "No answer from PageSpeed Insights")
        return {"status": "failed", "reason": f"PageSpeed Insights: {message[:200]}", "verify_link": verify}
    return {"status": "checked", "source": "pagespeed_insights", "verify_link": verify, **summarize(data)}


def summarize(data: dict[str, Any]) -> dict[str, Any]:
    """Pick the numbers we report from a PageSpeed Insights v5 response."""
    page, origin = data.get("loadingExperience") or {}, data.get("originLoadingExperience") or {}
    # Google falls back to whole-site data when this page alone has too few visitors.
    if page.get("metrics") and not page.get("origin_fallback"):
        field, scope = page, "page"
    elif origin.get("metrics"):
        field, scope = origin, "site"
    else:
        field, scope = {}, None
    lighthouse = data.get("lighthouseResult") or {}
    audits = lighthouse.get("audits") or {}
    score = (lighthouse.get("categories") or {}).get("performance", {}).get("score")
    return {
        "field": {
            "scope": scope,  # None = Google has no real-user data for this site
            "overall": field.get("overall_category"),
            "metrics": {
                ours: {
                    "p75": _field_value(name, metric["percentile"]),
                    "rating": metric.get("category"),
                }
                for name, ours in FIELD_METRICS.items()
                if (metric := (field.get("metrics") or {}).get(name)) and "percentile" in metric
            },
        },
        "lab": {
            "performance_score": round(score * 100) if score is not None else None,
            "metrics": {
                ours: round(audits[audit]["numericValue"], 3 if ours == "cls" else None)
                for audit, ours in LAB_AUDITS.items()
                if audits.get(audit, {}).get("numericValue") is not None
            },
        },
        "measured_at": lighthouse.get("fetchTime"),
        "tested_url": lighthouse.get("finalDisplayedUrl") or data.get("id"),
    }


def _field_value(name: str, percentile: float) -> float:
    return percentile / 100 if name == "CUMULATIVE_LAYOUT_SHIFT_SCORE" else percentile  # CLS is reported x100


async def _get_json(pool: httpcore2.AsyncConnectionPool, url: str) -> tuple[int, dict[str, Any]]:
    response = await pool.request("GET", url, extensions={"timeout": TIMEOUTS})
    return response.status, json.loads(response.content or b"{}")
