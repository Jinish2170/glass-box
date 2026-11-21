"use client";

import { useCallback, useEffect, useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import type * as THREE from "three";
import type { Num } from "./kit";

/** Move through a page in the scene: the wheel, the keys, or a jump from the minimap. `current` is the page pixel at the
 * middle of the stage; `group` is the thing to scroll, moved up by that much, eased. */
export function usePageScroll(min: number, max: number, visiblePx: number, U: number) {
  const group = useRef<THREE.Group>(null);
  const target = useRef(min);
  const current = useRef(min);
  const gl = useThree((s) => s.gl);

  const seek = useCallback((px: number) => (target.current = Math.min(max, Math.max(min, px))), [min, max]);

  useEffect(() => {
    const el = gl.domElement;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      seek(target.current + e.deltaY * 1.3);
    };
    const onKey = (e: KeyboardEvent) => {
      const step = { ArrowDown: visiblePx * 0.25, ArrowUp: -visiblePx * 0.25, PageDown: visiblePx * 0.9, PageUp: -visiblePx * 0.9 }[e.key];
      if (step !== undefined) seek(target.current + step);
      else if (e.key === "Home") seek(min);
      else if (e.key === "End") seek(max);
      else return;
      e.preventDefault();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
    };
  }, [gl, seek, min, max, visiblePx]);

  useFrame((_, dt) => {
    current.current += (target.current - current.current) * (1 - Math.exp(-dt * 9));
    if (group.current) group.current.position.y = current.current * U;
  });
  return { group, current: current as Num, seek };
}

/** One light sweep down the stage every nine seconds, as a world y the shaders read (99 = off). */
export function useSweep(band: number): Num {
  const sweep = useRef(99);
  useFrame(({ clock }) => {
    const phase = (clock.elapsedTime % 9) / 9;
    sweep.current = phase < 0.3 ? band - (phase / 0.3) * 2 * band : 99;
  });
  return sweep;
}
