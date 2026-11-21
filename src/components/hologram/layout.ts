import type { Pin } from "./scene-data";

export interface LaidPin {
  pin: Pin;
  /** Centre and size of the element on the page, in world units (y runs down from the page top at 0). */
  cx: number;
  cy: number;
  w: number;
  h: number;
  side: 1 | -1;
  /** Where its label hangs: beside the page, nudged down when two would overlap. */
  labelX: number;
  labelY: number;
}

/** Put each finding's label beside the page, alternating sides, top to bottom, never closer than `gap` to the one above.
 * `rightOffset` lets one side stand further off, where an angled camera brings other things close. */
export function layoutPins(pins: Pin[], U: number, viewportW: number, planeW: number, offset: number, gap = 0.98, rightOffset = offset): LaidPin[] {
  const items = pins
    .map((p) => {
      const [bx, by, bw, bh] = p.box;
      return { pin: p, cx: (bx + bw / 2 - viewportW / 2) * U, cy: -(by + bh / 2) * U, w: bw * U, h: bh * U };
    })
    .sort((a, b) => b.cy - a.cy);
  const last: Record<string, number> = { "1": Infinity, "-1": Infinity };
  return items.map((it, i) => {
    const side: 1 | -1 = i % 2 === 0 ? 1 : -1;
    const y = Math.min(it.cy, last[side] - gap);
    last[side] = y;
    return { ...it, side, labelX: side * (planeW / 2 + (side > 0 ? rightOffset : offset)), labelY: y };
  });
}
