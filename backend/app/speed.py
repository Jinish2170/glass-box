"""Static check: page speed from Google PageSpeed Insights (DESIGN.md section 8).

Two kinds of numbers, never mixed up in the report:
- Field data (CrUX): real Chrome users over the last 28 days, 75th percentile. The evidence clients can't dispute.
  Missing field data is itself a finding: Google doesn't see enough visitors.
- Lab data (Lighthouse): one simulated phone load run by Google. Useful for diagnosis, not a claim about visitors.
Every result carries a link the client can open to check it themselves.
"""

import asyncio
import json
import os
from typing import Any
from urllib.parse import quote, urlencode

import httpcore2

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


async def check_speed(url: str, api_key: str | None = None) -> dict[str, Any]:
    api_key = api_key if api_key is not None else os.getenv("PAGESPEED_API_KEY")
    verify = f"https://pagespeed.web.dev/analysis?url={quote(url, safe='')}&form_factor=mobile"
    if not api_key:
        return {"status": "not_checked", "reason": "No PageSpeed API key configured", "verify_link": verify}
    query = urlencode({"url": url, "strategy": "mobile", "category": "performance", "key": api_key})
    status, data = 0, {}
    async with httpcore2.AsyncConnectionPool() as pool:
        for attempt in (1, 2):
            try:
                status, data = await _get_json(pool, f"{PSI_ENDPOINT}?{query}")
            except (httpcore2.TimeoutException, httpcore2.NetworkError, json.JSONDecodeError):
                status, data = 0, {}
            if status == 200 or (status and status < 500 and status != 429) or attempt == 2:
                break
            await asyncio.sleep(RETRY_DELAY_SECONDS)
    if status != 200:
        # Google's message only; the request URL (which holds the key) is never stored.
        message = data.get("error", {}).get("message", "No answer from PageSpeed Insights")
        return {"status": "failed", "reason": f"PageSpeed Insights: {message[:200]}", "verify_link": verify}
    return {"status": "checked", "verify_link": verify, **summarize(data)}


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
