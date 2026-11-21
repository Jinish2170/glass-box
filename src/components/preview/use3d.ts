"use client";

import { useEffect, useState } from "react";

/** WebGL, motion allowed, and a desktop-class screen with a mouse: the glass material is too heavy for phones.
 * Decided after mount: null until then, so neither the CSS box nor the scene flashes in first. */
export function use3D(): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const desktop = window.matchMedia("(min-width: 768px) and (pointer: fine)").matches;
    let gl = false;
    try {
      gl = !!document.createElement("canvas").getContext("webgl2");
    } catch {
      gl = false;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a one-time capability probe that needs the browser
    setOk(gl && !reduced && desktop);
  }, []);
  return ok;
}
