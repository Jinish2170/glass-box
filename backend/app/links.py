"""Static check: do the page's links work? (DESIGN.md section 8)

Each link is opened like the first URL: through the safety gate, following redirects. Only clear failures count as
broken. A site refusing automated visitors (401/403/429) is "blocked": we can't tell, so it isn't reported as broken.
"""

import asyncio
from typing import Any
from urllib.parse import urldefrag

from .errors import ScanStopped
from .fetch import PinnedBackend, fetch
from .url_safety import Resolver, system_resolver

MAX_LINKS = 40  # per scan when only the homepage is read; internal links first; each costs a request
MAX_LINKS_PER_EXTRA_PAGE = 20
CONCURRENCY = 6
MAX_BODY_BYTES = 1  # only the status matters
BROKEN_REASONS = {"not_found": "domain_not_found", "tls_error": "tls_error", "too_many_redirects": "redirect_loop"}


async def check_links(
    links: list[dict[str, Any]],
    resolve: Resolver = system_resolver,
    backend: PinnedBackend | None = None,
    max_links: int = MAX_LINKS,
) -> dict[str, Any]:
    """Check `links` (from every page visited, homepage first), each address once."""
    targets = _targets(links, max_links)
    slots = asyncio.Semaphore(CONCURRENCY)

    async def check(url: str) -> dict[str, Any]:
        async with slots:
            return {"url": url, **await _check_one(url, resolve, backend)}

    results = await asyncio.gather(*(check(url) for url in targets))
    counts: dict[str, int] = {}
    for result in results:
        counts[result["result"]] = counts.get(result["result"], 0) + 1
    return {
        "checked": len(results),
        "skipped": len(_unique_web_links(links)) - len(results),
        "counts": counts,
        "problems": [r for r in results if r["result"] not in ("ok", "blocked")],
        "results": results,
    }


async def _check_one(url: str, resolve: Resolver, backend: PinnedBackend | None) -> dict[str, Any]:
    async def quiet(message: str, data: dict[str, Any] | None) -> None:
        pass

    try:
        response = await fetch(url, quiet, resolve, backend, max_body_bytes=MAX_BODY_BYTES)
    except ScanStopped as stop:
        return {"status": None, "result": BROKEN_REASONS.get(stop.reason, stop.reason)}
    status = response.status
    if status < 400:
        result = "ok"
    elif status in (404, 410):
        result = "broken"
    elif status in (401, 403, 429):
        result = "blocked"
    elif status >= 500:
        result = "server_error"
    else:
        result = "http_error"
    return {"status": status, "result": result, "final_url": response.final_url}


def _targets(links: list[dict[str, Any]], max_links: int) -> list[str]:
    unique = _unique_web_links(links)
    internal = [url for url, is_internal in unique.items() if is_internal]
    external = [url for url, is_internal in unique.items() if not is_internal]
    return (internal + external)[:max_links]


def _unique_web_links(links: list[dict[str, Any]]) -> dict[str, bool]:
    unique: dict[str, bool] = {}
    for link in links:
        if "internal" in link:  # set only for http(s) links
            unique.setdefault(urldefrag(link["href"]).url, link["internal"])
    return unique
