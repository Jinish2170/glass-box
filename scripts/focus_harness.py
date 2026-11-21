"""Drives /preview focus mode on a finished scan in real Chromium and fails on anything a client would notice.

Run from backend/ (it uses the backend's Playwright):
  uv run python ../scripts/focus_harness.py --scan <job id> [--base http://localhost:3132] [--out DIR]

Checks, per opened point: the page loads (a CSS or build error shows as a 500), focus mode opens from a deep link,
nothing draws over the dossier, findings about a page element get a reticle, the console stays clean. Then arrow
keys, scrolling the page window (wheel, drag, ruler, keys), Esc, the address bar, phone width and reduced motion.
"""

import argparse
import asyncio
import json
import sys
import urllib.request
from pathlib import Path

from playwright.async_api import async_playwright

GPU = ["--use-angle=vulkan", "--ignore-gpu-blocklist", "--enable-gpu", "--enable-features=Vulkan"]
STRIP_Y = """() => {
  const strip = document.querySelector('[data-testid=specimen] [class*=strip]');
  return strip ? Math.round(new DOMMatrix(getComputedStyle(strip).transform).m42) : null;
}"""
ON_TOP = """() => {
  const layer = document.querySelector('[data-testid=focus-mode] article');
  if (!layer) return 'no dossier';
  const r = layer.getBoundingClientRect();
  const bottom = Math.min(r.bottom, innerHeight) - 4;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 6; j++) {
    const x = r.left + 12 + ((r.width - 24) * i) / 3;
    const y = r.top + 12 + ((bottom - r.top - 24) * j) / 5;
    const hit = document.elementFromPoint(x, y);
    if (hit && !hit.closest('[data-testid=focus-mode]')) return `covered at ${Math.round(x)},${Math.round(y)} by ${hit.tagName}.${hit.className}`;
  }
  return 'ok';
}"""


def evidence_root(result: dict) -> dict:
    visited = {p["name"]: p["page"] for p in result.get("pages", []) if p.get("page")}
    return {"home": result["home"], **visited, "links": result["links"], "seo": result["seo"], "speed": result["speed"]}


def positioned(root: dict, ref: str) -> bool:
    """Same rule as anchorOf/locate in signals.ts: an item on the path, or in the list it names, has a box."""
    node = root
    for part in ref.split("."):
        if isinstance(node, list) and part.isdigit() and int(part) < len(node):
            node = node[int(part)]
        elif isinstance(node, dict) and part in node:
            node = node[part]
        else:
            return False
        if isinstance(node, dict) and isinstance(node.get("box"), list):
            return True
    return isinstance(node, list) and any(isinstance(i, dict) and isinstance(i.get("box"), list) for i in node)


def has_twin(root: dict, ref: str) -> bool:
    """A phone heading, link or button whose exact text also appears, positioned, on the laptop page."""
    parts = ref.split(".")
    if len(parts) < 4 or parts[1] != "facts" or parts[2] not in ("headings", "links", "buttons"):
        return False
    page = root.get(parts[0], {})
    items = page.get("facts", {}).get(parts[2], [])
    text = items[int(parts[3])].get("text") if parts[3].isdigit() and int(parts[3]) < len(items) else None
    others = page.get("desktop", {}).get("facts", {}).get(parts[2], [])
    return bool(text) and any(o.get("text") == text and o.get("box") for o in others)


class Harness:
    def __init__(self) -> None:
        self.failures: list[str] = []
        self.passed = 0

    def check(self, name: str, ok: bool, detail: str = "") -> None:
        print(f"{'PASS' if ok else 'FAIL'}  {name}{f'  ({detail})' if detail else ''}")
        if ok:
            self.passed += 1
        else:
            self.failures.append(name)


async def main(args: argparse.Namespace) -> int:
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    job = json.load(urllib.request.urlopen(f"{args.api}/api/scans/{args.scan}"))
    findings = job["result"]["findings"]
    with_element = {f"finding-{i}" for i, f in enumerate(findings) if positioned(evidence_root(job["result"]), f["evidence"]["ref"])}
    ids = [f"finding-{i}" for i in range(len(findings))] + ["server", "links", "robots", "sitemap", "indexing", "speed"]
    base = f"{args.base}/preview?scan={args.scan}"
    h = Harness()

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(args=GPU)
        page = await browser.new_page(viewport={"width": 1440, "height": 900})
        errors: list[str] = []
        page.on("console", lambda m: errors.append(m.text[:160]) if m.type == "error" else None)
        page.on("pageerror", lambda e: errors.append(f"page error: {str(e)[:160]}"))

        for sid in ids:
            response = await page.goto(f"{base}&signal={sid}", wait_until="networkidle", timeout=90_000)
            h.check(f"{sid}: page loads", bool(response and response.ok), f"status {response.status if response else None}")
            try:
                await page.wait_for_selector("[data-testid=focus-mode]", timeout=20_000)
            except Exception:
                h.check(f"{sid}: focus mode opens from the link", False)
                continue
            await page.wait_for_timeout(1_900)
            title = (await page.locator("[data-testid=focus-mode] h2").inner_text()).strip()
            h.check(f"{sid}: has a claim", len(title) > 10, title[:70])
            h.check(f"{sid}: nothing draws over the dossier", (cover := await page.evaluate(ON_TOP)) == "ok", cover)
            if sid in with_element:
                paths = await page.locator("[data-testid=specimen] svg path").count()
                h.check(f"{sid}: proof drawn on the element", paths == 4, f"{paths} bracket paths")
            await page.screenshot(path=out / f"{sid}.png")

        await page.goto(f"{base}&signal=finding-0", wait_until="networkidle")
        await page.wait_for_selector("[data-testid=focus-mode]")
        await page.keyboard.press("ArrowRight")
        await page.wait_for_timeout(500)
        h.check("right arrow moves to the next point", page.url.endswith("signal=finding-1"), page.url[-24:])
        await page.keyboard.press("ArrowLeft")
        await page.wait_for_timeout(500)
        h.check("left arrow moves back", page.url.endswith("signal=finding-0"), page.url[-24:])
        # The page window scrolls: the wheel, a drag, a click on the ruler and the keys all move it.
        window = page.locator("[data-testid=specimen] [class*=window]")
        frame = await window.bounding_box()
        if frame:
            cx, cy = frame["x"] + frame["width"] / 2, frame["y"] + frame["height"] / 2
            before = await page.evaluate(STRIP_Y)
            await page.mouse.move(cx, cy)
            await page.mouse.wheel(0, 200)
            await page.wait_for_timeout(450)
            wheeled = await page.evaluate(STRIP_Y)
            h.check("scroll: the wheel moves the page window", before - wheeled >= 150, f"{before} -> {wheeled}")
            await page.mouse.down()
            await page.mouse.move(cx, cy - 80, steps=6)
            await page.mouse.up()
            await page.wait_for_timeout(450)
            dragged = await page.evaluate(STRIP_Y)
            h.check("scroll: dragging the page moves it", wheeled - dragged >= 60, f"{wheeled} -> {dragged}")
            ruler = await page.locator("[data-testid=specimen] [class*=altimeter]").bounding_box()
            await page.mouse.click(ruler["x"] + ruler["width"] / 2, ruler["y"] + ruler["height"] * 0.9)
            await page.wait_for_timeout(450)
            sought = await page.evaluate(STRIP_Y)
            h.check("scroll: clicking the ruler jumps to that place", sought < dragged - 200, f"{dragged} -> {sought}")
            await window.focus()
            await page.keyboard.press("Home")
            await page.wait_for_timeout(450)
            h.check("scroll: Home returns to the top", await page.evaluate(STRIP_Y) == 0)
            await page.goto(f"{base}&signal=finding-0", wait_until="networkidle")
            await page.wait_for_selector("[data-testid=focus-mode]")
        await page.keyboard.press("Escape")
        await page.wait_for_timeout(600)
        h.check("Esc closes focus mode", await page.locator("[data-testid=focus-mode]").count() == 0)
        h.check("closing clears the address", "signal=" not in page.url)
        h.check("console stays clean", not errors, "; ".join(errors[:3]))

        if job["result"]["home"].get("desktop", {}).get("facts"):
            await page.goto(base, wait_until="networkidle")
            laptop = page.locator("[data-testid=holo-tabs]").get_by_role("button", name="Laptop")
            await laptop.click()
            await page.wait_for_timeout(1_500)
            pressed = await laptop.get_attribute("aria-pressed")
            h.check("case view switches to the laptop capture", pressed == "true")
            twin = next((sid for sid in sorted(with_element, key=lambda s: int(s[8:])) if has_twin(evidence_root(job["result"]), findings[int(sid[8:])]["evidence"]["ref"])), None)
            if twin:
                await page.goto(f"{base}&signal={twin}", wait_until="networkidle")
                await page.wait_for_selector("[data-testid=focus-mode]")
                await page.locator("[data-testid=specimen] button", has_text="Laptop").click()
                await page.wait_for_timeout(1_900)
                device = await page.get_attribute("[data-testid=specimen]", "data-device")
                paths = await page.locator("[data-testid=specimen] svg path").count()
                h.check(f"{twin}: the same element is found on the laptop page", device == "desktop" and paths == 4, f"{device}, {paths} paths")
                await page.screenshot(path=out / f"{twin}-laptop.png")

        phone = await browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        await phone.goto(f"{base}&signal=finding-0", wait_until="networkidle")
        await phone.wait_for_selector("[data-testid=focus-mode]", timeout=20_000)
        await phone.wait_for_timeout(1_800)
        await phone.screenshot(path=out / "phone.png", full_page=True)
        width = await phone.evaluate("document.documentElement.scrollWidth")
        h.check("phone: no sideways scroll", width <= 390, f"scrollWidth {width}")

        calm = await browser.new_page(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
        await calm.goto(f"{base}&signal=finding-0", wait_until="networkidle")
        await calm.wait_for_selector("[data-testid=focus-mode]", timeout=20_000)
        await calm.wait_for_timeout(400)
        sweeps = await calm.evaluate("document.querySelectorAll('[data-testid=specimen] [class*=sweep]').length")
        h.check("reduced motion: no scan sweep", sweeps == 0, f"{sweeps} sweeps")
        await browser.close()

    print(f"{h.passed}/{h.passed + len(h.failures)} checks passed. Screenshots in {out}")
    return 1 if h.failures else 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--scan", required=True)
    parser.add_argument("--base", default="http://localhost:3132")
    parser.add_argument("--api", default="http://127.0.0.1:8832")
    parser.add_argument("--out", default="/tmp/glassbox-focus")
    sys.exit(asyncio.run(main(parser.parse_args())))
