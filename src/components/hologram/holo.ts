import { themeHex as t } from "../preview/theme";

// The hologram reads the preview's own theme: one palette for the page, the scene and the proof.
export const holo = {
  void: t.sunk,
  deep: t.bg,
  cyan: t.accent,
  cyanDim: t["accent-dim"],
  ice: t.text,
  blue: t.blue,
  violet: t.violet,
  indigo: t.indigo,
  good: t.good,
  warn: t.warn,
  bad: t.bad,
} as const;

export const toneColor = { neutral: holo.cyan, good: holo.good, warn: holo.warn, bad: holo.bad } as const;

export type Tone = keyof typeof toneColor;

/** Phone and laptop capture widths in CSS pixels: the screen the boxes in the scan result were measured on. */
export const VIEWPORT_W = { phone: 412, desktop: 1440 } as const;
/** How wide a page is drawn in the scene, in world units. */
export const PAGE_W = { phone: 2.9, desktop: 4.6 } as const;

/** Seconds on a steady clock, for the shaders' animation. */
export const seconds = () => performance.now() / 1000;

/** The page shows fully between SOLID x band above the middle of the stage and SOLID / BELOW_SCALE x band under it, and
 * fades out beyond (sooner below, so it never reaches the emitter). Shaders, labels, scrolling and the rail all use this. */
export const SOLID = 0.75;
export const BELOW_SCALE = 1.3;

/** The readable window, in page pixels: how far it reaches above and below the middle of the stage. */
export function readable(band: number, U: number) {
  const above = (SOLID * band) / U;
  const below = (SOLID * band) / BELOW_SCALE / U;
  return { above, below, height: above + below };
}

/** Fade for a point at world y, 1 inside the readable window and 0 where the page has faded out. */
export function fadeAt(y: number, band: number): number {
  const d = y < 0 ? -y * BELOW_SCALE : y;
  return 1 - Math.min(1, Math.max(0, (d - SOLID * band) / ((1 - SOLID) * band)));
}
