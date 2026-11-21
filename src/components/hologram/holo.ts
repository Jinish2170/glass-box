// The hologram previews' palette: a blue-black void lit by one cyan, with amber and red kept for what needs attention.
// Separate from the Vitrine theme in ../preview/theme.ts on purpose: these are previews of a different direction.

export const holo = {
  void: "#02060b",
  deep: "#06131d",
  cyan: "#4fe3ff",
  cyanDim: "#1b8aa6",
  ice: "#d6f7ff",
  good: "#5dffb0",
  warn: "#ffb347",
  bad: "#ff6678",
} as const;

export const toneColor = { neutral: holo.cyan, good: holo.good, warn: holo.warn, bad: holo.bad } as const;

export type Tone = keyof typeof toneColor;

/** Phone and laptop capture widths in CSS pixels: the screen the boxes in the scan result were measured on. */
export const VIEWPORT_W = { phone: 412, desktop: 1440 } as const;
/** How wide a page is drawn in the scene, in world units. */
export const PAGE_W = { phone: 2.1, desktop: 4.3 } as const;

/** Seconds on a steady clock, for the shaders' animation. */
export const seconds = () => performance.now() / 1000;
