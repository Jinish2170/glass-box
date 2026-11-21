// Fails when the preview drifts from its theme: a colour literal outside theme.ts, or a text colour under WCAG AA.
// Run: node scripts/check-preview-theme.mjs
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { theme, toSrgb } from "../src/components/preview/theme.ts";

const DIRS = ["src/components/preview", "src/components/hologram"];
const COLOUR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(/g;
let failed = 0;

for (const DIR of DIRS) for (const file of readdirSync(DIR)) {
  if (file === "theme.ts" || !/\.(tsx?|css)$/.test(file)) continue;
  readFileSync(join(DIR, file), "utf8")
    .split("\n")
    .forEach((line, i) => {
      if (line.match(COLOUR)) {
        failed++;
        console.log(`colour literal  ${file}:${i + 1}  ${line.trim().slice(0, 100)}`);
      }
    });
}

const luminance = (token) => {
  const [r, g, b] = toSrgb(theme[token]).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const TEXT = ["text", "muted", "faint", "accent", "good", "warn", "bad"];
const SURFACES = ["bg", "raised", "sunk"];
for (const t of TEXT)
  for (const s of SURFACES) {
    const r = ratio(t, s);
    if (r < 4.5) failed++;
    console.log(`${r < 4.5 ? "LOW " : "ok  "} ${t.padEnd(7)} on ${s.padEnd(6)} ${r.toFixed(2)}:1`);
  }
const onAccent = ratio("on-accent", "accent");
if (onAccent < 4.5) failed++;
console.log(`${onAccent < 4.5 ? "LOW " : "ok  "} on-accent on accent ${onAccent.toFixed(2)}:1`);

console.log(failed ? `FAILED: ${failed} problem(s)` : "theme check passed");
process.exit(failed ? 1 : 0);
