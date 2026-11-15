"""Static check: technical SEO (DESIGN.md section 8). Facts only, each with the raw value as evidence.

Reads robots.txt and the sitemap through the safety gate, and combines them with what the browser saw on the page.
"""

import re
from typing import Any
from urllib.parse import urlsplit
from urllib.robotparser import RobotFileParser

from .errors import ScanStopped
from .fetch import FetchResult, PinnedBackend, fetch
from .url_safety import Resolver, system_resolver

MAX_ROBOTS_BYTES = 500_000
MAX_SITEMAP_BYTES = 5_000_000
SEARCH_CRAWLERS = ("Googlebot", "Bingbot")
AI_CRAWLERS = ("GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended", "CCBot", "Applebot-Extended")


async def check_seo(
    page: FetchResult,
    home: dict[str, Any],
    resolve: Resolver = system_resolver,
    backend: PinnedBackend | None = None,
) -> dict[str, Any]:
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(page.final_url))
    robots_url = f"{origin}/robots.txt"
    robots = await _get(robots_url, MAX_ROBOTS_BYTES, resolve, backend)
    robots_found = robots is not None and robots.status == 200
    parser = RobotFileParser()
    parser.parse(robots.body.decode("utf-8", "replace").splitlines() if robots_found else [])

    sitemap_urls = (parser.site_maps() or []) if robots_found else []
    sitemap = await _check_sitemap(sitemap_urls or [f"{origin}/sitemap.xml"], resolve, backend)

    facts = home["facts"]
    headings = facts["headings"]
    meta_robots = (facts.get("meta_robots") or "").lower()
    header_robots = page.headers.get("x-robots-tag", "").lower()
    return {
        "robots_txt": {
            "url": robots_url,
            "found": robots_found,
            "status": robots.status if robots else None,
            # Can each crawler read the homepage? (An empty or missing robots.txt allows everyone.)
            "search_crawlers_allowed": {bot: parser.can_fetch(bot, page.final_url) for bot in SEARCH_CRAWLERS},
            "ai_crawlers_allowed": {bot: parser.can_fetch(bot, page.final_url) for bot in AI_CRAWLERS},
        },
        "sitemap": sitemap,
        "indexing": {
            "noindex": "noindex" in meta_robots or "noindex" in header_robots,
            "meta_robots": facts.get("meta_robots"),
            "x_robots_tag": page.headers.get("x-robots-tag"),
            "canonical": facts.get("canonical"),
            "canonical_points_elsewhere": bool(facts.get("canonical"))
            and facts["canonical"].rstrip("/") != home["url"].rstrip("/"),
        },
        "page": {
            "https": urlsplit(page.final_url).scheme == "https",
            "title": facts["title"],
            "title_length": len(facts["title"]),
            "meta_description": facts["meta_description"],
            "meta_description_length": len(facts["meta_description"] or ""),
            "h1_count": sum(h["level"] == 1 for h in headings),
            "h1_visible_count": sum(h["level"] == 1 and h["visible"] for h in headings),
            "lang": facts["lang"],
            "mobile_viewport_tag": bool(facts["meta_viewport"]),
            "structured_data_types": facts["structured_data_types"],
            "images_missing_alt": facts["images"]["missing_alt"],
            "images_total": facts["images"]["total"],
        },
    }


async def _check_sitemap(candidates: list[str], resolve: Resolver, backend: PinnedBackend | None) -> dict[str, Any]:
    for url in candidates[:3]:
        response = await _get(url, MAX_SITEMAP_BYTES, resolve, backend)
        if response is None or response.status != 200:
            continue
        is_index = b"<sitemapindex" in response.body  # a list of sitemaps rather than of pages
        if is_index or b"<urlset" in response.body:
            return {
                "found": True,
                "url": response.final_url,
                "is_index": is_index,
                "entries": len(re.findall(rb"<loc>", response.body)),
                "entries_cut": response.truncated,
            }
    return {"found": False, "tried": candidates[:3]}


async def _get(url: str, max_bytes: int, resolve: Resolver, backend: PinnedBackend | None) -> FetchResult | None:
    async def quiet(message: str, data: dict[str, Any] | None) -> None:
        pass

    try:
        return await fetch(url, quiet, resolve, backend, max_body_bytes=max_bytes)
    except ScanStopped:
        return None
