"use client";

import { useMemo, useRef, type MutableRefObject } from "react";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { Html, useTexture } from "@react-three/drei";
import * as THREE from "three";
import { holo, seconds } from "./holo";
import {
  baseFragment,
  beamFragment,
  flatVertex,
  lineFragment,
  lineVertex,
  particleFragment,
  particleVertex,
  screenFragment,
  screenVertex,
} from "./shaders";

export type Num = MutableRefObject<number>;

/** The page's segment images as textures, decoded as sRGB. */
export function useHoloTextures(urls: string[]): THREE.Texture[] {
  const loaded = useTexture(urls, (t) => {
    for (const x of Array.isArray(t) ? t : [t]) {
      x.colorSpace = THREE.SRGBColorSpace;
      x.anisotropy = 8;
    }
  });
  return Array.isArray(loaded) ? loaded : [loaded];
}

/** Stack the segments top to bottom: each one's height in world units, where it starts, and the whole page's height. */
export function layoutSegments(textures: THREE.Texture[], planeW: number) {
  const heights = textures.map((t) => {
    const image = t.image as { width: number; height: number };
    return (image.height / image.width) * planeW;
  });
  const tops: number[] = [];
  let total = 0;
  for (const h of heights) {
    tops.push(total);
    total += h;
  }
  return { heights, tops, total };
}

/** The page as a curved projection screen of light. Its top edge is at y = 0 and it runs downward; the scene moves it. */
export function PageScreen({
  textures,
  planeW,
  curve,
  band,
  sweep,
  opacity = 1,
  tint = holo.cyan,
}: {
  textures: THREE.Texture[];
  planeW: number;
  curve: number;
  band: number;
  sweep: Num;
  opacity?: number;
  tint?: string;
}) {
  const { heights, tops } = useMemo(() => layoutSegments(textures, planeW), [textures, planeW]);
  const materials = useMemo(
    () =>
      textures.map((map) => {
        const m = new THREE.ShaderMaterial({
          uniforms: {
            uMap: { value: map },
            uTint: { value: new THREE.Color(tint) },
            uTime: { value: 0 },
            uBand: { value: band },
            uOpacity: { value: opacity },
            uSweep: { value: 99 },
            uCurve: { value: curve },
          },
          vertexShader: screenVertex,
          fragmentShader: screenFragment,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        // Time and the light sweep are read when the material is drawn, so nothing mutates it from a hook.
        m.onBeforeRender = () => {
          m.uniforms.uTime.value = seconds();
          m.uniforms.uSweep.value = sweep.current;
        };
        return m;
      }),
    [textures, tint, band, opacity, curve, sweep],
  );
  return (
    <>
      {textures.map((t, i) => (
        <mesh key={t.uuid} position={[0, -(tops[i] + heights[i] / 2), 0]} material={materials[i]}>
          <planeGeometry args={[planeW, heights[i], 28, 1]} />
        </mesh>
      ))}
    </>
  );
}

/** Line segments that fade with the page: positions and colours are flat xyz / rgb arrays. */
export function HoloLines({
  positions,
  colors,
  band,
  curve,
  opacity = 1,
}: {
  positions: number[];
  colors: number[];
  band: number;
  curve: number;
  opacity?: number;
}) {
  const geometry = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    return g;
  }, [positions, colors]);
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { uBand: { value: band }, uCurve: { value: curve }, uOpacity: { value: opacity } },
        vertexShader: lineVertex,
        fragmentShader: lineFragment,
        transparent: true,
        depthWrite: false,
      }),
    [band, curve, opacity],
  );
  return <lineSegments geometry={geometry} material={material} />;
}

export function pushSegment(pos: number[], col: number[], a: [number, number, number], b: [number, number, number], rgb: THREE.Color) {
  pos.push(...a, ...b);
  col.push(rgb.r, rgb.g, rgb.b, rgb.r, rgb.g, rgb.b);
}

/** A rectangle drawn as four corner brackets, `len` long, the way a targeting reticle is. */
export function pushBrackets(pos: number[], col: number[], x0: number, y0: number, x1: number, y1: number, z: number, len: number, rgb: THREE.Color) {
  const lx = Math.min(len, (x1 - x0) / 2);
  const ly = Math.min(len, (y0 - y1) / 2);
  for (const [cx, cy, sx, sy] of [
    [x0, y0, 1, -1],
    [x1, y0, -1, -1],
    [x1, y1, -1, 1],
    [x0, y1, 1, 1],
  ] as const) {
    pushSegment(pos, col, [cx, cy, z], [cx + sx * lx, cy, z], rgb);
    pushSegment(pos, col, [cx, cy, z], [cx, cy + sy * ly, z], rgb);
  }
}

export function pushRect(pos: number[], col: number[], x0: number, y0: number, x1: number, y1: number, z: number, rgb: THREE.Color) {
  pushSegment(pos, col, [x0, y0, z], [x1, y0, z], rgb);
  pushSegment(pos, col, [x1, y0, z], [x1, y1, z], rgb);
  pushSegment(pos, col, [x1, y1, z], [x0, y1, z], rgb);
  pushSegment(pos, col, [x0, y1, z], [x0, y0, z], rgb);
}

/** The platform the projection stands on: rings, a sweeping arc, a beam of light and drifting motes. */
export function Base({ y, radius = 2.7, beamHeight = 6.4, tint = holo.cyan }: { y: number; radius?: number; beamHeight?: number; tint?: string }) {
  const parts = useMemo(() => {
    const colour = new THREE.Color(tint);
    const disc = new THREE.ShaderMaterial({
      uniforms: { uTint: { value: colour }, uTime: { value: 0 } },
      vertexShader: flatVertex,
      fragmentShader: baseFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beam = new THREE.ShaderMaterial({
      uniforms: { uTint: { value: colour }, uTime: { value: 0 } },
      vertexShader: flatVertex,
      fragmentShader: beamFragment,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const motes = new THREE.ShaderMaterial({
      uniforms: { uTint: { value: colour }, uTime: { value: 0 }, uHeight: { value: beamHeight } },
      vertexShader: particleVertex,
      fragmentShader: particleFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const count = 240;
    const position = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const a = (i * 2.399963) % (Math.PI * 2); // golden angle: an even spread without clumps
      const r = Math.sqrt((i + 0.5) / count) * radius * 0.92;
      position.set([Math.cos(a) * r, 0, Math.sin(a) * r], i * 3);
      seed[i] = ((i * 0.618034) % 1 + 1) % 1;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    for (const m of [disc, beam, motes]) {
      m.onBeforeRender = () => {
        m.uniforms.uTime.value = seconds();
      };
    }
    return { disc, beam, motes, geometry };
  }, [tint, radius, beamHeight]);
  return (
    <group position={[0, y, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} material={parts.disc}>
        <circleGeometry args={[radius, 96]} />
      </mesh>
      <mesh position={[0, beamHeight / 2, 0]} material={parts.beam}>
        <cylinderGeometry args={[radius * 0.5, radius * 0.8, beamHeight, 64, 1, true]} />
      </mesh>
      <points position={[0, beamHeight / 2, 0]} geometry={parts.geometry} material={parts.motes} />
    </group>
  );
}

/** The whole page at a glance: a tall strip with a window on where you are, a pin for each finding, click to jump. */
export function Minimap({
  textures,
  x,
  y = 0,
  height,
  totalPx,
  visiblePx,
  scroll,
  marks,
  onSeek,
  onGrab,
}: {
  textures: THREE.Texture[];
  x: number;
  y?: number;
  height: number;
  totalPx: number;
  visiblePx: number;
  scroll: Num;
  marks: { px: number; color: string }[];
  onSeek: (centerPx: number) => void;
  onGrab: (grabbed: boolean) => void;
}) {
  const width = 0.4;
  const frame = useRef<THREE.Group>(null);
  const winHeight = Math.max(0.14, (visiblePx / totalPx) * height);
  const { heights, tops } = useMemo(() => layoutSegments(textures, 1), [textures]);
  const sum = heights.reduce((a, b) => a + b, 0) || 1;
  const materials = useMemo(
    () => textures.map((map) => new THREE.MeshBasicMaterial({ map, color: holo.cyan, transparent: true, opacity: 0.5, depthWrite: false })),
    [textures],
  );
  useFrame(() => {
    if (frame.current) frame.current.position.y = height / 2 - (scroll.current / totalPx) * height;
  });
  const seek = (e: ThreeEvent<PointerEvent>) => onSeek(((height / 2 - (e.point.y - y)) / height) * totalPx);
  return (
    <group position={[x, y, 0]}>
      {textures.map((t, i) => (
        <mesh key={t.uuid} position={[0, height / 2 - ((tops[i] + heights[i] / 2) / sum) * height, 0]} material={materials[i]}>
          <planeGeometry args={[width, (heights[i] / sum) * height]} />
        </mesh>
      ))}
      <lineSegments>
        <edgesGeometry args={[new THREE.PlaneGeometry(width, height)]} />
        <lineBasicMaterial color={holo.cyanDim} transparent opacity={0.7} />
      </lineSegments>
      {marks.map((m, i) => (
        <mesh key={i} position={[width / 2 + 0.06, height / 2 - (m.px / totalPx) * height, 0.01]} rotation={[0, 0, Math.PI / 4]}>
          <planeGeometry args={[0.07, 0.07]} />
          <meshBasicMaterial color={m.color} transparent opacity={0.95} />
        </mesh>
      ))}
      <group ref={frame}>
        <mesh>
          <planeGeometry args={[width + 0.1, winHeight]} />
          <meshBasicMaterial color={holo.cyan} transparent opacity={0.16} depthWrite={false} blending={THREE.AdditiveBlending} />
        </mesh>
        <lineSegments>
          <edgesGeometry args={[new THREE.PlaneGeometry(width + 0.1, winHeight)]} />
          <lineBasicMaterial color={holo.ice} transparent opacity={0.95} />
        </lineSegments>
      </group>
      <mesh
        position={[0, 0, 0.02]}
        onPointerOver={() => onGrab(true)}
        onPointerOut={() => onGrab(false)}
        onPointerDown={(e) => {
          e.stopPropagation();
          (e.target as Element).setPointerCapture?.(e.pointerId);
          seek(e);
        }}
        onPointerMove={(e) => e.buttons === 1 && seek(e)}
      >
        <planeGeometry args={[width + 0.5, height]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
    </group>
  );
}

/** A label hung at a point in the scene that fades out with the page it belongs to. */
export function Tag({
  position,
  band,
  group,
  side,
  children,
}: {
  position: [number, number, number];
  band: number;
  /** The scrolling group the tag sits in, to know where it is on screen. */
  group: MutableRefObject<THREE.Group | null>;
  side: 1 | -1;
  children: React.ReactNode;
}) {
  const el = useRef<HTMLDivElement>(null);
  useFrame(() => {
    if (!el.current || !group.current) return;
    const y = Math.abs(group.current.position.y + position[1]);
    const o = 1 - Math.min(1, Math.max(0, (y - band * 0.55) / (band * 0.4)));
    el.current.style.opacity = String(o);
    el.current.style.pointerEvents = o < 0.35 ? "none" : "auto";
  });
  return (
    <Html position={position} zIndexRange={[30, 0]} style={{ pointerEvents: "none" }}>
      <div ref={el} style={{ transform: side > 0 ? "translate(0, -50%)" : "translate(-100%, -50%)" }}>
        {children}
      </div>
    </Html>
  );
}
