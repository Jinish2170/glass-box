// The hologram theme: a blue-black room lit by one cyan light, with mint, amber and coral kept for what a finding means.
// The only file in the preview allowed to hold colour values; CSS reads them as custom properties (themeVars) and
// three.js reads them as sRGB (themeHex). scripts/check-preview-theme.mjs fails on colour literals anywhere else in
// the preview and the hologram, and on text below WCAG AA contrast.

export interface Oklch {
  l: number;
  c: number;
  h: number;
  a?: number;
}

const ok = (l: number, c: number, h: number, a?: number): Oklch => ({ l, c, h, a });

export const theme = {
  bg: ok(0.15, 0.022, 245),
  raised: ok(0.19, 0.026, 240),
  sunk: ok(0.12, 0.02, 248),
  line: ok(0.93, 0.03, 215, 0.1),
  "line-strong": ok(0.93, 0.03, 215, 0.2),
  text: ok(0.96, 0.02, 215),
  muted: ok(0.79, 0.035, 220),
  faint: ok(0.68, 0.04, 225),
  accent: ok(0.86, 0.13, 208),
  "accent-dim": ok(0.62, 0.1, 215),
  "accent-soft": ok(0.86, 0.13, 208, 0.14),
  "on-accent": ok(0.17, 0.03, 245),
  good: ok(0.86, 0.15, 162),
  warn: ok(0.83, 0.14, 72),
  bad: ok(0.74, 0.16, 18),
  "glass-tint": ok(0.9, 0.05, 210, 0.06),
  "glass-edge": ok(0.88, 0.09, 208, 0.38),
  light: ok(0.85, 0.11, 208, 0.16),
  screen: ok(1, 0, 0),
  shadow: ok(0.07, 0.02, 245),
  // Gradient partners for the cyan light: a cooler blue, a violet and a deep indigo. Used for glow, never for text.
  blue: ok(0.7, 0.15, 250),
  violet: ok(0.7, 0.17, 295),
  indigo: ok(0.42, 0.17, 272),
} satisfies Record<string, Oklch>;

export type Token = keyof typeof theme;

export function css({ l, c, h, a }: Oklch): string {
  return `oklch(${l} ${c} ${h}${a === undefined ? "" : ` / ${a}`})`;
}

export const themeVars = Object.fromEntries(Object.entries(theme).map(([name, v]) => [`--${name}`, css(v)])) as Record<
  `--${Token}`,
  string
>;

/** OKLCH to gamma-encoded sRGB in 0..1 (Björn Ottosson's reference matrices), clipped to the gamut. */
export function toSrgb({ l, c, h }: Oklch): [number, number, number] {
  const hr = (h * Math.PI) / 180;
  const a = c * Math.cos(hr);
  const b = c * Math.sin(hr);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
  const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  return lin.map((x) => Math.min(1, Math.max(0, gamma(x)))) as [number, number, number];
}

export function hex(token: Token): string {
  return `#${toSrgb(theme[token])
    .map((x) => Math.round(x * 255).toString(16).padStart(2, "0"))
    .join("")}`;
}

export const themeHex = Object.fromEntries(Object.keys(theme).map((t) => [t, hex(t as Token)])) as Record<Token, string>;
