"""Drives the real frontend against the real backend in Chromium and saves screenshots as evidence.

Run from backend/ (uses its Playwright):  uv run python ../scripts/ui_harness.py
It builds the frontend for the chosen backend port, starts both servers, runs the scenarios,
stops only the processes it started, and exits non-zero if any check failed.
"""

import argparse
import json
import os
import signal
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from playwright.sync_api import Browser, Page, sync_playwright
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

ROOT = Path(__file__).resolve().parent.parent
PHONE = {"width": 390, "height": 844}
DESKTOP = {"width": 1280, "height": 800}
SCAN_TIMEOUT_MS = {"quick": 200_000, "standard": 320_000, "deep": 620_000}


class Harness:
    def __init__(self, args: argparse.Namespace) -> None:
        self.args = args
        self.out = Path(args.out)
        self.out.mkdir(parents=True, exist_ok=True)
        self.api = f"http://localhost:{args.backend_port}"
        self.web = f"http://localhost:{args.frontend_port}"
        self.procs: dict[str, subprocess.Popen[bytes]] = {}
        self.results: list[dict[str, object]] = []
        self.shots: list[str] = []

    def start(self, name: str, cmd: list[str], cwd: Path, env: dict[str, str], ready_url: str) -> None:
        log = open(self.out / f"{name}.log", "wb")
        # Own process group, so stopping it also stops the children it spawned (uvicorn, next).
        self.procs[name] = subprocess.Popen(cmd, cwd=cwd, env={**os.environ, **env}, stdout=log, stderr=log, start_new_session=True)
        deadline = time.time() + 90
        while time.time() < deadline:
            try:
                urllib.request.urlopen(ready_url, timeout=2)
                return
            except OSError:
                time.sleep(0.5)
        raise RuntimeError(f"{name} did not start; see {self.out / f'{name}.log'}")

    def stop(self, name: str, crash: bool = False) -> None:
        proc = self.procs.pop(name, None)
        if proc and proc.poll() is None:
            os.killpg(proc.pid, signal.SIGKILL if crash else signal.SIGTERM)
            try:
                proc.wait(15)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()

    def start_backend(self) -> None:
        self.start(
            "backend",
            ["uv", "run", "uvicorn", "app.main:app", "--host", "localhost", "--port", str(self.args.backend_port)],
            ROOT / "backend",
            {"FRONTEND_ORIGIN": self.web},
            f"{self.api}/api/health",
        )

    def start_frontend(self) -> None:
        env = {"NEXT_PUBLIC_API_URL": self.api}
        if not self.args.skip_build:
            subprocess.run(["npm", "run", "build"], cwd=ROOT, env={**os.environ, **env}, check=True, capture_output=True)
        self.start("frontend", ["npx", "--no-install", "next", "start", "-p", str(self.args.frontend_port)], ROOT, env, self.web)

    def check(self, name: str, ok: bool, detail: str = "") -> bool:
        self.results.append({"check": name, "ok": ok, "detail": detail})
        print(f"{'PASS' if ok else 'FAIL'}  {name}{f'  ({detail})' if detail else ''}", flush=True)
        return ok

    def shot(self, page: Page, name: str, full_page: bool = True) -> None:
        path = self.out / f"{name}.png"
        page.screenshot(path=path, full_page=full_page)
        self.shots.append(str(path))

    def no_horizontal_scroll(self, page: Page, label: str) -> None:
        width = page.evaluate("document.scrollingElement.scrollWidth")
        self.check(f"{label}: no sideways scroll", width <= page.viewport_size["width"], f"scrollWidth={width}")

    def submit(self, page: Page, url: str, mode: str) -> None:
        page.goto(self.web)
        page.get_by_label("Website address").fill(url)
        page.locator(f"input[name=mode][value={mode}]").check(force=True)
        page.get_by_role("button", name="Scan site").click()
        page.wait_for_url("**/report/*", timeout=20_000)

    def log_items(self, page: Page) -> list[str]:
        return page.locator("[data-testid=progress-log] > li").all_inner_texts()

    def scan_site(
        self, browser: Browser, site: str, mode: str, viewport: dict[str, int], tag: str, allow_stop: bool = False
    ) -> None:
        page = browser.new_page(viewport=viewport)
        errors: list[str] = []
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(str(e)))
        self.submit(page, site, mode)
        page.locator("[data-testid=progress-log] li").first.wait_for(timeout=20_000)
        self.check(f"{tag}: live progress shows", len(self.log_items(page)) >= 1, self.log_items(page)[0][:80])
        self.shot(page, f"{tag}-progress", full_page=False)
        page.locator("[data-testid=report], [data-testid=stop-card], [data-testid=scan-failed]").first.wait_for(
            timeout=SCAN_TIMEOUT_MS[mode]
        )
        badge = page.get_by_test_id("status-badge").inner_text()
        if page.get_by_test_id("report").count():
            images = page.locator("#screenshots img")
            page.locator("#screenshots").scroll_into_view_if_needed()  # the images load lazily, like a visitor scrolling
            try:
                page.wait_for_function(
                    "() => [...document.querySelectorAll('#screenshots img')].every(i => i.complete && i.naturalWidth > 0)",
                    timeout=15_000,
                )
            except PlaywrightTimeoutError:
                pass
            loaded = images.evaluate_all("imgs => imgs.map(i => i.complete && i.naturalWidth > 0)")
            self.check(f"{tag}: report rendered", True, f"badge={badge}")
            self.check(f"{tag}: both screenshots loaded", len(loaded) == 2 and all(loaded), str(loaded))
            for section in ("findings", "facts", "links", "seo", "speed"):
                self.check(f"{tag}: section #{section}", page.locator(f"#{section}").count() == 1)
            self.check(f"{tag}: findings say coming soon", "Coming soon" in page.locator("#findings").inner_text())
            speed = page.locator("#speed").inner_text()
            self.check(f"{tag}: speed labels lab vs real visitors", "Lab test" in speed and "Real visitors" in speed or "No speed result" in speed)
            self.check(f"{tag}: speed has verify link", page.locator("#speed a[href^='https://pagespeed.web.dev/']").count() == 1)
        elif allow_stop and page.get_by_test_id("stop-card").count():
            card = page.get_by_test_id("stop-card").inner_text()
            self.check(f"{tag}: stopped with a plain reason and evidence", "evidence" in card.lower(), card.splitlines()[0])
        else:
            self.check(f"{tag}: report rendered", False, f"badge={badge}")
        if viewport == PHONE:
            self.no_horizontal_scroll(page, tag)
        self.shot(page, f"{tag}-report")
        self.check(f"{tag}: no console errors", not errors, "; ".join(errors)[:300])

        page.reload()
        page.locator("[data-testid=report], [data-testid=stop-card]").first.wait_for(timeout=20_000)
        self.check(f"{tag}: refresh keeps the report", page.get_by_test_id("status-badge").inner_text() == badge)
        page.close()

    def run(self) -> int:
        self.start_backend()
        self.start_frontend()
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            try:
                self.scenarios(browser)
            finally:
                browser.close()
        failed = [r for r in self.results if not r["ok"]]
        (self.out / "results.json").write_text(json.dumps({"results": self.results, "screenshots": self.shots}, indent=2))
        print(f"\n{len(self.results) - len(failed)}/{len(self.results)} checks passed. Screenshots:")
        print("\n".join(self.shots))
        return 1 if failed else 0

    def scenarios(self, browser: Browser) -> None:
        page = browser.new_page(viewport=DESKTOP)
        page.goto(self.web)
        self.check("home: title", page.title() == "Glass Box · Website audit with proof", page.title())
        self.shot(page, "home-desktop")
        page.close()
        page = browser.new_page(viewport=PHONE)
        page.goto(self.web)
        self.no_horizontal_scroll(page, "home phone")
        self.shot(page, "home-phone")
        page.close()

        for mode in self.args.modes:
            self.scan_site(browser, self.args.site, mode, DESKTOP, f"{mode}-desktop")
        self.scan_site(browser, self.args.site, "quick", PHONE, "quick-phone")
        for site in self.args.extra_sites:
            name = site.split("//")[-1].strip("/").replace("/", "_")
            self.scan_site(browser, site, "quick", PHONE, f"quick-phone-{name}", allow_stop=True)

        self.error_case(browser)
        self.mid_scan_refresh(browser)
        self.missing_report(browser)
        self.backend_outage(browser)

    def error_case(self, browser: Browser) -> None:
        for tag, viewport in (("tls-error-desktop", DESKTOP), ("tls-error-phone", PHONE)):
            page = browser.new_page(viewport=viewport)
            self.submit(page, self.args.error_site, "quick")
            card = page.get_by_test_id("stop-card")
            card.wait_for(timeout=60_000)
            text = card.inner_text()
            self.check(f"{tag}: plain-language stop reason", "certificate" in text.lower(), text.splitlines()[0])
            self.check(f"{tag}: evidence shown", "tls_error" in text)
            self.check(f"{tag}: scan-again button", page.get_by_role("button", name="Scan again").count() == 1)
            if viewport == PHONE:
                self.no_horizontal_scroll(page, tag)
            self.shot(page, tag)
            page.close()

    def mid_scan_refresh(self, browser: Browser) -> None:
        page = browser.new_page(viewport=DESKTOP)
        self.submit(page, self.args.site, "quick")
        page.locator("[data-testid=progress-log] li").nth(2).wait_for(timeout=30_000)
        page.reload()
        page.get_by_test_id("report").wait_for(timeout=SCAN_TIMEOUT_MS["quick"])
        page.locator("[data-testid=progress-log]").evaluate("ol => ol.closest('details').open = true")
        items = self.log_items(page)
        self.check("refresh mid-scan: progress resumes without duplicates", len(items) == len(set(items)), f"{len(items)} steps")
        page.close()

    def missing_report(self, browser: Browser) -> None:
        page = browser.new_page(viewport=PHONE)
        page.goto(f"{self.web}/report/0123456789abcdef0123456789abcdef")
        error = page.get_by_test_id("load-error")
        error.wait_for(timeout=20_000)
        self.check("unknown report: clear message", "doesn't exist" in error.inner_text())
        self.check("unknown report: link to new scan", page.get_by_role("link", name="Start a new scan").count() == 1)
        self.shot(page, "missing-report-phone")
        page.close()

    def backend_outage(self, browser: Browser) -> None:
        page = browser.new_page(viewport=DESKTOP)
        self.submit(page, self.args.site, "quick")
        page.locator("[data-testid=progress-log] li").first.wait_for(timeout=20_000)
        # A graceful stop waits for open event streams, i.e. for the scan to end, so crash it instead.
        self.stop("backend", crash=True)
        page.get_by_test_id("reconnecting").wait_for(timeout=20_000)
        badge = page.get_by_test_id("status-badge").inner_text()
        self.check("backend down mid-scan: reconnecting banner", badge == "Scanning", f"badge={badge}")
        self.shot(page, "outage-reconnecting", full_page=False)
        self.start_backend()
        # Scans live in memory, so after a restart the page should land on a clear "doesn't exist" state.
        page.get_by_test_id("load-error").wait_for(timeout=30_000)
        self.check("backend back: page recovers to a clear state", "doesn't exist" in page.get_by_test_id("load-error").inner_text())
        self.shot(page, "outage-recovered", full_page=False)
        self.stop("backend")
        page.goto(self.web)
        page.get_by_label("Website address").fill(self.args.site)
        page.get_by_role("button", name="Scan site").click()
        alert = page.locator("form [role=alert]")
        alert.wait_for(timeout=20_000)
        self.check("backend down: form shows a recoverable error", "reach" in alert.inner_text(), alert.inner_text())
        self.check("backend down: form still usable", page.get_by_role("button", name="Scan site").is_enabled())
        self.shot(page, "outage-form-error", full_page=False)
        page.close()

    def close(self) -> None:
        for name in list(self.procs):
            self.stop(name)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--backend-port", type=int, default=8813)
    parser.add_argument("--frontend-port", type=int, default=3113)
    parser.add_argument("--out", default="/tmp/glassbox-ui")
    parser.add_argument("--site", default="example.com")
    parser.add_argument("--error-site", default="https://expired.badssl.com")
    parser.add_argument("--modes", nargs="+", default=["quick", "standard", "deep"])
    parser.add_argument("--extra-sites", nargs="*", default=[], help="more sites to scan in Quick mode")
    parser.add_argument("--skip-build", action="store_true", help="reuse an existing build made for the same backend port")
    harness = Harness(parser.parse_args())
    try:
        return harness.run()
    finally:
        harness.close()


if __name__ == "__main__":
    sys.exit(main())
