"""Drives the hologram previews (/preview/lab) on a finished scan in real Chromium and fails on what a visitor would notice.

Run from backend/ (it uses the backend's Playwright):
  uv run python ../scripts/hologram_harness.py --scan <job id> [--base http://localhost:3132] [--out DIR]

Per scene (projection, layers): the canvas draws, the console stays clean, a pinned label opens its proof and closes it,
the wheel moves the page, another page and the laptop screen load, and dragging orbits. Layers also: the sheets slide
together and each can be hidden.
"""

import argparse
import asyncio
import sys
from pathlib import Path

from playwright.async_api import async_playwright

GPU = ["--use-angle=vulkan", "--ignore-gpu-blocklist", "--enable-gpu", "--enable-features=Vulkan"]
STAGE = "[data-testid=holo-stage]"
TABS = "[data-testid=holo-tabs]"


async def run_scene(browser, base: str, scan: str, variant: str, out: Path, ok) -> None:
    page = await browser.new_page(viewport={"width": 1440, "height": 900})
    errors: list[str] = []
    page.on("console", lambda m: errors.append(m.text[:160]) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(f"page error: {str(e)[:160]}"))
    response = await page.goto(f"{base}/preview/lab?scan={scan}&v={variant}", wait_until="networkidle", timeout=90_000)
    ok(f"{variant}: page loads", bool(response and response.ok), f"status {response.status if response else None}")
    try:
        await page.wait_for_selector(f"{STAGE} canvas", timeout=30_000)
    except Exception:
        ok(f"{variant}: the scene draws", False)
        return
    await page.wait_for_timeout(3_500)
    area = {"x": 0, "y": 60, "width": 1440, "height": 780}
    first = await page.screenshot(clip=area)
    ok(f"{variant}: the scene draws", len(first) > 30_000, f"{len(first)} bytes")

    labels = page.locator("button[class*=card]")
    if await labels.count():
        await labels.first.click()
        await page.wait_for_timeout(600)
        panel = page.locator("[data-testid=holo-detail]")
        ok(f"{variant}: a label opens its proof", await panel.count() == 1 and len((await panel.inner_text()).strip()) > 40)
        await page.get_by_role("button", name="Close").click()
        await page.wait_for_timeout(250)
        ok(f"{variant}: the proof closes", await panel.count() == 0)

    await page.mouse.move(720, 450)
    for _ in range(6):
        await page.mouse.wheel(0, 500)
        await page.wait_for_timeout(100)
    await page.wait_for_timeout(1_500)
    ok(f"{variant}: the wheel moves the page", await page.screenshot(clip=area) != first)

    tabs = page.locator(f"{TABS} button[class*=tab]")
    if await tabs.count() > 1:
        await tabs.nth(1).click()
        await page.wait_for_timeout(2_500)
        ok(f"{variant}: another page loads", await tabs.nth(1).get_attribute("aria-pressed") == "true")
    laptop = page.locator(TABS).get_by_role("button", name="Laptop")
    if await laptop.count() and await laptop.is_enabled():
        await laptop.click()
        await page.wait_for_timeout(3_000)
        ok(f"{variant}: the laptop screen loads", await laptop.get_attribute("aria-pressed") == "true")
        await page.screenshot(path=out / f"{variant}-laptop.png")

    before = await page.screenshot(clip=area)
    await page.mouse.move(700, 500)
    await page.mouse.down()
    await page.mouse.move(520, 470, steps=8)
    await page.mouse.up()
    await page.wait_for_timeout(900)
    ok(f"{variant}: dragging orbits the scene", await page.screenshot(clip=area) != before)

    if variant == "layers":
        stack = page.get_by_role("button", name="Stack")
        await stack.click()
        await page.wait_for_timeout(1_500)
        ok("layers: the sheets slide together", await page.get_by_role("button", name="Explode").count() == 1)
        look = page.locator("[data-testid=holo-layers]").get_by_role("button", name="Look", exact=True)
        await look.click()
        ok("layers: a sheet can be hidden", await look.get_attribute("aria-pressed") == "false")
    await page.screenshot(path=out / f"{variant}.png")
    ok(f"{variant}: the console stays clean", not errors, "; ".join(errors[:3]))
    await page.close()


async def main(args: argparse.Namespace) -> int:
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    failures: list[str] = []
    passed = 0

    def ok(name: str, good: bool, detail: str = "") -> None:
        nonlocal passed
        print(f"{'PASS' if good else 'FAIL'}  {name}{f'  ({detail})' if detail else ''}")
        if good:
            passed += 1
        else:
            failures.append(name)

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(args=GPU)
        for variant in ("projection", "layers"):
            await run_scene(browser, args.base, args.scan, variant, out, ok)
        await browser.close()
    print(f"{passed}/{passed + len(failures)} checks passed. Screenshots in {out}")
    return 1 if failures else 0


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--scan", required=True)
    parser.add_argument("--base", default="http://localhost:3132")
    parser.add_argument("--out", default="/tmp/glassbox-hologram")
    sys.exit(asyncio.run(main(parser.parse_args())))
