"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { StageBus } from "./bus";
import { fadeAt } from "./holo";
import type { Num } from "./kit";

/** Move through a page in the scene: the wheel, the keys (while the stage has focus), or a jump from the rail.
 * `current` is the page pixel at the middle of the stage; `group` is what to scroll, moved up by that much, eased. */
export function usePageScroll(min: number, max: number, visiblePx: number, totalPx: number, U: number, bus: StageBus) {
  // min puts the page's top at the top of the readable window; max puts its bottom at the bottom of it.
  const group = useRef<THREE.Group>(null);
  const target = useRef(min);
  const current = useRef(min);
  const gl = useThree((s) => s.gl);

  const seek = useCallback((px: number) => (target.current = Math.min(max, Math.max(min, px))), [min, max]);

  useEffect(() => {
    bus.setSeeker(seek);
    bus.setExtent({ totalPx, visiblePx, above: min });
    return () => {
      bus.setSeeker(null);
      bus.setExtent(null);
    };
  }, [bus, seek, totalPx, visiblePx, min]);

  useEffect(() => {
    const el = gl.domElement;
    const onWheel = (e: WheelEvent) => {
      const next = Math.min(max, Math.max(min, target.current + e.deltaY * 1.3));
      if (next === target.current) return; // at the top or the bottom: let the page itself scroll on
      e.preventDefault();
      target.current = next;
    };
    el.setAttribute("tabindex", "0");
    const onKey = (e: KeyboardEvent) => {
      const step = { ArrowDown: visiblePx * 0.25, ArrowUp: -visiblePx * 0.25, PageDown: visiblePx * 0.9, PageUp: -visiblePx * 0.9 }[e.key];
      if (step !== undefined) seek(target.current + step);
      else if (e.key === "Home") seek(min);
      else if (e.key === "End") seek(max);
      else return;
      e.preventDefault();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("keydown", onKey);
    };
  }, [gl, seek, min, max, visiblePx]);

  useFrame((_, dt) => {
    current.current += (target.current - current.current) * (1 - Math.exp(-dt * 9));
    if (group.current) group.current.position.y = current.current * U;
    bus.scrolled(current.current);
  });
  return { group, current: current as Num, seek };
}

/** One light sweep down the stage every twelve seconds, as a world y the shaders read (99 = off). */
export function useSweep(band: number): Num {
  const sweep = useRef(99);
  useFrame(({ clock }) => {
    const phase = (clock.elapsedTime % 12) / 12;
    sweep.current = phase < 0.22 ? band - (phase / 0.22) * 2 * band : 99;
  });
  return sweep;
}

export interface Insets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** Frame the scene in whatever room the HUD leaves: the content (world units) plus labels of `cardPx` on each side
 * must fit between the insets, and the picture is centred in that room, not in the canvas. */
export function useFitCamera(width: number, height: number, cardPx: number, insets: Insets, target: [number, number, number]) {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera;
  const controls = useThree((s) => s.controls) as unknown as { target: THREE.Vector3; update: () => void } | null;
  const w = useThree((s) => s.size.width);
  const h = useThree((s) => s.size.height);
  const { left, right, top, bottom } = insets;
  const [tx, ty, tz] = target;
  useEffect(() => {
    const roomW = Math.max(120, w - left - right - 2 * cardPx);
    const roomH = Math.max(120, h - top - bottom);
    const pxPerUnit = Math.min(roomW / width, roomH / height);
    const distance = h / (2 * Math.tan((camera.fov * Math.PI) / 360) * pxPerUnit);
    const aim = new THREE.Vector3(tx, ty, tz);
    const offset = camera.position.clone().sub(aim).setLength(distance);
    camera.position.copy(aim).add(offset);
    camera.setViewOffset(w, h, -(left - right) / 2, -(top - bottom) / 2, w, h);
    camera.updateProjectionMatrix();
    controls?.target.copy(aim);
    controls?.update();
  }, [camera, controls, w, h, width, height, cardPx, left, right, top, bottom, tx, ty, tz]);
}

export interface Anchor {
  id: string;
  at: [number, number, number];
  /** The group the point lives in (it moves), or null for a point fixed in the world. */
  parent: RefObject<THREE.Object3D | null> | null;
  /** Fade with the page band, like the page itself. */
  band?: number;
}

const point = new THREE.Vector3();

/** Each frame, tell the HUD where each anchor is on screen and how visible it should be. */
export function useAnchors(bus: StageBus, anchors: Anchor[]) {
  useFrame(({ camera, size }) => {
    for (const a of anchors) {
      point.set(a.at[0], a.at[1], a.at[2]);
      const parent = a.parent?.current;
      if (parent) parent.localToWorld(point);
      let opacity = parent && !parent.visible ? 0 : 1;
      if (a.band) opacity *= fadeAt(point.y, a.band);
      point.project(camera);
      bus.place(a.id, ((point.x + 1) / 2) * size.width, ((1 - point.y) / 2) * size.height, point.z > 1 ? 0 : opacity);
    }
  });
}

/** Frames the camera from outside the page scene, so the stage is framed before the first screenshot arrives too. */
export function Rig({ width, height, cardPx, insets, target }: { width: number; height: number; cardPx: number; insets: Insets; target: [number, number, number] }) {
  useFitCamera(width, height, cardPx, insets, target);
  return null;
}
