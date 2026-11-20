"""Opens pages in a real browser (DESIGN.md sections 4 and 7): what a visitor actually sees, with screenshots as proof.

Raw HTML is not enough. Many sites build their content with JavaScript, and only a browser shows what is on
screen, what is above the fold, and what a cookie banner covers. The browser's only way out to the network is
GateProxy, so a page cannot make it visit private addresses.
"""

import asyncio
from contextlib import AsyncExitStack
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from playwright.async_api import BrowserContext, Page, Request, Response, async_playwright
from playwright.async_api import Error as PlaywrightError
from playwright.async_api import TimeoutError as PlaywrightTimeoutError

from .errors import ScanStopped
from .fetch import SCANNER_TOKEN
from .gate_proxy import Connector, GateProxy, open_connection
from .render import crash_text
from .url_safety import Resolver, system_resolver

DEVICE = "Pixel 7"  # a mid-size Android phone (Playwright's built-in profile)
DESKTOP = "Desktop Chrome"
DESKTOP_VIEWPORT = {"width": 1440, "height": 900}  # a common laptop screen
DEVICES = {"phone": DEVICE, "desktop": DESKTOP}
BROWSER_ARGS = [
    # WebRTC (video calls) sends UDP packets straight to any address, around the proxy. This keeps it on the proxy.
    # Shown by test_browser.py: without it, packets reach a private address.
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    # QUIC (HTTP/3) is UDP as well; with it off, every connection is TCP through the proxy.
    "--disable-quic",
]
NAVIGATION_TIMEOUT_MS = 30_000
LOAD_TIMEOUT_MS = 10_000  # one slow image should not stop the audit; visitors see the page anyway
RELOAD_DELAY_SECONDS = 1.5  # before reopening a page whose own scripts or styles failed with a server error
SETTLE_TIMEOUT_MS = 5_000  # wait for the network to go quiet; chat widgets and ads may never be quiet
MAX_SCROLL_STEPS = 20  # one screen height each, to trigger lazy-loaded images and sections
# CSS pixels. The full page is saved as several images of FULL_PAGE_SEGMENT each, which keeps every file and every
# capture small; pages longer than MAX_FULL_PAGE_HEIGHT (usually endless feeds) are cut there.
FULL_PAGE_SEGMENT = 4_000
MAX_FULL_PAGE_HEIGHT = 40_000
MAX_TEXT_CHARS = 20_000
MAX_LOG_ENTRIES = 30

SCROLL_JS = """async (maxSteps) => {
  const pause = () => new Promise((resolve) => setTimeout(resolve, 250));
  for (let step = 0; step < maxSteps; step++) {
    const before = window.scrollY;
    window.scrollBy({ top: window.innerHeight, behavior: "instant" });
    await pause();
    if (window.scrollY === before) break;
  }
  window.scrollTo({ top: 0, behavior: "instant" });
  await pause();
}"""

FACTS_JS = """(maxTextChars) => {
  const clean = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const cut = (s, n) => clean(s).slice(0, n);
  const all = (selector) => Array.from(document.querySelectorAll(selector));
  const meta = (selector) => document.querySelector(selector)?.getAttribute("content") ?? null;
  const isVisible = (el) => {
    const box = el.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0.05;
  };
  // The page is scrolled to the top, so anything starting above the window's bottom edge is above the fold.
  const aboveFold = (el) => isVisible(el) && el.getBoundingClientRect().top < window.innerHeight;
  // Where the element sits on the full page, in CSS pixels: [x, y, width, height]. The report draws proof on it.
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return r.width < 1 || r.height < 1 ? null : [r.left + scrollX, r.top + scrollY, r.width, r.height].map(Math.round);
  };
  const labelOf = (el) => cut(el.innerText || el.value || el.getAttribute("aria-label") ||
    el.getAttribute("title") || el.querySelector("img[alt]")?.alt, 120);

  const types = new Set();
  const collectTypes = (node) => {
    if (Array.isArray(node)) return node.forEach(collectTypes);
    if (!node || typeof node !== "object") return;
    [].concat(node["@type"] || []).forEach((type) => types.add(String(type)));
    Object.values(node).forEach(collectTypes);
  };
  for (const script of all('script[type="application/ld+json" i]')) {
    try { collectTypes(JSON.parse(script.textContent)); } catch {}
  }

  const text = clean(document.body?.innerText);
  // Words in the page's text including menus hidden behind a button, skipping what fetch.html_word_count skips, so
  // the render check compares the same thing on both sides.
  let domWords = 0;
  const walker = document.createTreeWalker(document.body || document, NodeFilter.SHOW_TEXT, {
    acceptNode: (t) => t.parentElement?.closest("script,style,template,svg") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  for (let t = walker.nextNode(); t; t = walker.nextNode()) domWords += (t.nodeValue.match(/\\S+/g) || []).length;
  const images = all("img");
  const nav = performance.getEntriesByType("navigation")[0];
  return {
    title: clean(document.title),
    lang: document.documentElement.lang || null,
    meta_description: meta('meta[name="description" i]'),
    meta_viewport: meta('meta[name="viewport" i]'),
    meta_robots: meta('meta[name="robots" i]'),
    canonical: document.querySelector('link[rel="canonical" i]')?.href ?? null,
    og_title: meta('meta[property="og:title" i]'),
    og_image: meta('meta[property="og:image" i]'),
    structured_data_types: [...types].slice(0, 50),
    // Hidden headings are kept: search engines still read them, but visitors on this screen do not see them.
    headings: all("h1, h2, h3").slice(0, 60)
      .map((h) => ({ level: Number(h.tagName[1]), text: cut(h.innerText || h.textContent, 200), visible: isVisible(h), box: box(h) })),
    links: all("a[href]").slice(0, 300)
      .map((a) => ({ text: labelOf(a), href: a.href, visible: isVisible(a), above_fold: aboveFold(a), box: box(a) })),
    buttons: all('button, [role="button"], input[type="submit"], input[type="button"]').filter(isVisible).slice(0, 60)
      .map((b) => ({ text: labelOf(b), above_fold: aboveFold(b), box: box(b) })),
    forms: all("form").slice(0, 20).map((form) => ({
      box: box(form),
      fields: Array.from(form.elements)
        .filter((f) => !["BUTTON", "FIELDSET", "OBJECT", "OUTPUT"].includes(f.tagName) &&
          !["hidden", "submit", "button", "reset", "image"].includes(f.type))
        .slice(0, 30)
        .map((f) => ({
          type: f.type || f.tagName.toLowerCase(),
          label: cut(f.labels?.[0]?.innerText || f.getAttribute("aria-label") || f.placeholder || f.name, 80),
          required: f.required,
        })),
    })),
    images: {
      total: images.length,
      missing_alt: images.filter((img) => !img.hasAttribute("alt")).length,
      broken: images.filter((img) => img.complete && img.currentSrc && img.naturalWidth === 0).length,
    },
    text: text.slice(0, maxTextChars),
    text_truncated: text.length > maxTextChars,
    word_count: (text.match(/\\S+/g) || []).length,
    dom_word_count: domWords,
    page_height: document.documentElement.scrollHeight,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    // Measured by our browser on our server, through the proxy: not what real visitors experience.
    timing_ms: nav ? {
      first_byte: Math.round(nav.responseStart),
      dom_ready: Math.round(nav.domContentLoadedEventEnd),
      loaded: Math.round(nav.loadEventEnd),
    } : null,
  };
}"""


class BrowserSession:
    """One fresh browser per scan, closed when the scan ends: scans never share cookies, cache or a crashed tab.

    Use as `async with BrowserSession(files_dir) as browser:` then `await browser.open_page(url, "home")`.
    """

    def __init__(
        self, files_dir: Path, *, resolve: Resolver = system_resolver, connect: Connector = open_connection
    ) -> None:
        self.files_dir = files_dir
        self.gate = GateProxy(resolve, connect)
        self._stack = AsyncExitStack()
        self._contexts: dict[str, BrowserContext] = {}

    async def __aenter__(self) -> "BrowserSession":
        try:
            await self._stack.enter_async_context(self.gate)
            playwright = await self._stack.enter_async_context(async_playwright())
            browser = await playwright.chromium.launch(args=BROWSER_ARGS, proxy={"server": self.gate.server})
            self._stack.push_async_callback(browser.close)
            # One context per device: separate cookies and caches, the same gate.
            for kind, profile_name in DEVICES.items():
                profile = playwright.devices[profile_name]
                if kind == "desktop":
                    profile = {**profile, "viewport": DESKTOP_VIEWPORT, "screen": DESKTOP_VIEWPORT}
                self._contexts[kind] = await browser.new_context(
                    **{**profile, "user_agent": f"{profile['user_agent']} {SCANNER_TOKEN}"},
                    locale="en-US",
                    service_workers="block",  # every request stays visible to the gate log, nothing cached between pages
                    accept_downloads=False,
                )
        except BaseException:
            await self._stack.aclose()
            raise
        return self

    async def __aexit__(self, *exc_info: object) -> None:
        await self._stack.aclose()

    async def open_page(self, url: str, name: str, device: str = "phone") -> dict[str, Any]:
        """Load `url` as a visitor on a phone (or a desktop screen) would. Saves `<name>-top.jpg` and
        `<name>-full-<n>.jpg` as proof; the desktop visit's files are `<name>-desktop-...`.

        If the site's own scripts or styles fail with a server error (a CDN hiccup) or the page shows a crash screen,
        it is opened once more before anything is judged, as a visitor would reload; `reloaded_after` records what
        failed the first time and `broken_assets` what still fails (app/render.py decides if the scan can go on)."""
        assert self._contexts, "use BrowserSession as an async context manager"
        files = name if device == "phone" else f"{name}-{device}"
        reloaded_after: list[str] = []
        for attempt in (1, 2):
            page = await self._contexts[device].new_page()
            watch = _PageWatch(page)
            try:
                response = await self._navigate(page, url, watch)
                crashed = crash_text(await _visible_text(page))
                if (watch.broken_assets or crashed) and attempt == 1:
                    reloaded_after = list(watch.broken_assets) or [f"error screen: {crashed}"]
                    await asyncio.sleep(RELOAD_DELAY_SECONDS)
                    continue
                try:
                    visit = await self._capture(page, response, files, watch, device)
                except PlaywrightError as exc:
                    if "context was destroyed" not in str(exc):
                        raise
                    # A script sent the page somewhere else while we were reading it: read where it ended up.
                    await _settle(page)
                    visit = await self._capture(page, response, files, watch, device)
                return visit | {"reloaded_after": reloaded_after, "broken_assets": list(watch.broken_assets)}
            finally:
                await page.close()
        raise AssertionError("unreachable: the second attempt always returns")

    def network(self) -> dict[str, Any]:
        """Every connection the pages asked for: who they talk to, and what the gate refused."""
        return {
            "hosts": dict(self.gate.hosts.most_common()),
            "refused": [
                {"host": r.host, "port": r.port, "reason": r.reason, "attempts": n}
                for r, n in self.gate.refused.most_common()
            ],
            "downloaded_bytes": self.gate.downloaded_bytes,
            "over_budget": self.gate.over_budget,
        }

    async def _navigate(self, page: Page, url: str, watch: "_PageWatch") -> Response | None:
        try:
            response = await page.goto(url, wait_until="domcontentloaded", timeout=NAVIGATION_TIMEOUT_MS)
        except PlaywrightTimeoutError:
            raise ScanStopped(
                "unreachable",
                f"The page didn't open in a real browser within {NAVIGATION_TIMEOUT_MS // 1000} seconds.",
                {"url": url},
            ) from None
        except PlaywrightError:
            raise self._failed_navigation(watch, url) from None
        await _settle(page)
        return response

    async def _capture(
        self, page: Page, response: Response | None, name: str, watch: "_PageWatch", device: str = "phone"
    ) -> dict[str, Any]:
        self._ensure_web_page(page, watch)
        self.files_dir.mkdir(parents=True, exist_ok=True)
        top = f"{name}-top.jpg"
        # The first impression, before any scrolling (scrolling can change a page, e.g. open a pop-up),
        # at the device's real pixel density.
        await page.screenshot(path=self.files_dir / top, type="jpeg", quality=80, animations="disabled")
        await page.evaluate(SCROLL_JS, MAX_SCROLL_STEPS)
        await _settle(page)
        self._ensure_web_page(page, watch)
        facts = await page.evaluate(FACTS_JS, MAX_TEXT_CHARS)
        viewport = facts.pop("viewport")
        page_height = facts["page_height"]
        full_height = max(1, min(page_height, MAX_FULL_PAGE_HEIGHT))
        full = [f"{name}-full-{n}.jpg" for n in range(1, -(-full_height // FULL_PAGE_SEGMENT) + 1)]
        for n, file in enumerate(full):
            top_y = n * FULL_PAGE_SEGMENT
            await page.screenshot(
                path=self.files_dir / file,
                type="jpeg",
                quality=70,
                animations="disabled",
                scale="css",  # one image pixel per CSS pixel keeps long pages a reasonable size
                full_page=True,
                clip={"x": 0, "y": top_y, "width": viewport["width"], "height": min(FULL_PAGE_SEGMENT, full_height - top_y)},
            )
        screenshots = {
            "top": top,
            "full": full,  # top to bottom; together they show the first `full_height` CSS pixels of the page
            "full_height": full_height,
            "full_page_cut": page_height > full_height,
        }
        links = facts["links"]
        site = _site(page.url)
        for link in links:
            if urlsplit(link["href"]).scheme in ("http", "https"):
                link["internal"] = _site(link["href"]) == site
        return {
            "url": page.url,
            "status": response.status if response else None,
            "captured_at": datetime.now(UTC).isoformat(),
            "device": {"name": DEVICES[device], "viewport": viewport},
            "screenshots": screenshots,
            "facts": facts,
            "contact": {
                "phone_links": sorted({link["href"][4:] for link in links if link["href"].startswith("tel:")}),
                "email_links": sorted(
                    {link["href"][7:].split("?")[0] for link in links if link["href"].startswith("mailto:")}
                ),
            },
            "problems": {
                "console_errors": watch.console_errors,
                "failed_requests": watch.failed_requests,
                "error_responses": watch.error_responses,
            },
        }

    def _ensure_web_page(self, page: Page, watch: "_PageWatch") -> None:
        if urlsplit(page.url).scheme not in ("http", "https"):  # e.g. chrome-error://: a script navigation failed
            raise self._failed_navigation(watch, page.url)

    def _failed_navigation(self, watch: "_PageWatch", url: str) -> ScanStopped:
        target = watch.navigations[-1] if watch.navigations else url
        host = urlsplit(target).hostname or ""
        reasons = {refusal.reason for refusal in self.gate.refused if refusal.host == host}
        if "unsafe_url" in reasons:
            message = f"The page sends visitors to {target}, which points to a private network, so the scan stopped."
            return ScanStopped("unsafe_url", message, {"url": target})
        if "not_found" in reasons:
            return ScanStopped("not_found", f"The page sends visitors to {target}, which doesn't exist.", {"url": target})
        return ScanStopped("unreachable", "The page couldn't be opened in a real browser.", {"url": target})


class _PageWatch:
    """Records what happened while a page was open: where the tab went, and errors a visitor would run into."""

    def __init__(self, page: Page) -> None:
        self._page = page
        self.navigations: list[str] = []
        self.console_errors: list[str] = []
        self.failed_requests: list[str] = []
        self.error_responses: list[str] = []
        self.broken_assets: list[str] = []  # the page's own scripts or styles that failed with a server error
        page.on("request", self._on_request)
        page.on("requestfailed", self._on_request_failed)
        page.on("console", lambda message: message.type == "error" and _add(self.console_errors, message.text))
        page.on("pageerror", lambda error: _add(self.console_errors, str(error)))
        page.on("response", self._on_response)

    def _on_request(self, request: Request) -> None:
        if request.is_navigation_request() and request.frame is self._page.main_frame:
            self.navigations.append(request.url)

    def _on_response(self, response: Response) -> None:
        if response.status < 400:
            return
        _add(self.error_responses, f"{response.status} {response.url}")
        same_site = urlsplit(response.url).hostname == urlsplit(self._page.url).hostname
        if response.status >= 500 and same_site and response.request.resource_type in ("script", "stylesheet"):
            _add(self.broken_assets, f"{response.status} {response.url}")

    def _on_request_failed(self, request: Request) -> None:
        # ERR_ABORTED means the browser itself cancelled the request (e.g. a video preload), not that the site failed.
        if request.failure != "net::ERR_ABORTED":
            _add(self.failed_requests, f"{request.url} ({request.failure})")


async def _visible_text(page: Page) -> str:
    try:
        return await page.evaluate("() => (document.body?.innerText || '').slice(0, 3000)")
    except PlaywrightError:  # the page navigated while we read it; the capture step handles that case
        return ""


async def _settle(page: Page) -> None:
    """Give late content a moment: wait for the load event and a quiet network, but never wait forever."""
    for state, timeout in (("load", LOAD_TIMEOUT_MS), ("networkidle", SETTLE_TIMEOUT_MS)):
        try:
            await page.wait_for_load_state(state, timeout=timeout)
        except PlaywrightTimeoutError:
            pass


def _site(url: str) -> str:
    return (urlsplit(url).hostname or "").removeprefix("www.")


def _add(log: list[str], entry: str) -> None:
    if len(log) < MAX_LOG_ENTRIES:
        log.append(entry[:300])
