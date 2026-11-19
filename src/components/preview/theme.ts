// The Vitrine theme: warm graphite, bone and one brass accent. The only file in the preview allowed to hold colour
// values; CSS reads them as custom properties (themeVars) and three.js reads them as sRGB (themeHex).
// scripts/check-preview-theme.mjs fails on colour literals anywhere else and on text below WCAG AA contrast.

export interface Oklch {
  l: number;
  c: number;
  h: number;
  a?: number;
}

const ok = (l: number, c: number, h: number, a?: number): Oklch => ({ l, c, h, a });

export const theme = {
  bg: ok(0.165, 0.006, 70),
  raised: ok(0.205, 0.007, 70),
  sunk: ok(0.14, 0.005, 70),
  line: ok(0.95, 0.012, 85, 0.09),
  "line-strong": ok(0.95, 0.012, 85, 0.18),
  text: ok(0.95, 0.012, 85),
  muted: ok(0.76, 0.012, 80),
  faint: ok(0.66, 0.01, 80),
  accent: ok(0.8, 0.1, 82),
  "accent-soft": ok(0.8, 0.1, 82, 0.14),
  "on-accent": ok(0.2, 0.02, 70),
  good: ok(0.79, 0.09, 150),
  warn: ok(0.78, 0.13, 62),
  bad: ok(0.72, 0.13, 35),
  "glass-tint": ok(0.95, 0.02, 85, 0.06),
  "glass-edge": ok(0.92, 0.04, 85, 0.35),
  light: ok(0.85, 0.06, 80, 0.16),
  screen: ok(1, 0, 0),
  shadow: ok(0.08, 0.01, 60),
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
