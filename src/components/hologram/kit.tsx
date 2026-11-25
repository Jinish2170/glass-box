"use client";

import { useMemo, useRef, type MutableRefObject } from "react";
import { useFrame } from "@react-three/fiber";
import { useTexture } from "@react-three/drei";
import * as THREE from "three";
import { PAGE_W, holo, seconds } from "./holo";

const PAGE_W_PHONE = PAGE_W.phone;
import { emitterFragment, flatVertex, lineFragment, lineVertex, lipFragment, plateFragment, screenFragment, screenVertex } from "./shaders";

export type Num = MutableRefObject<number>;

/** The page's segment images as textures, decoded as sRGB. */
export function useHoloTextures(urls: string[]): THREE.Texture[] {
  const loaded = useTexture(urls, (t) => {
    for (const x of Array.isArray(t) ? t : [t]) {
      x.colorSpace = THREE.SRGBColorSpace;
      x.anisotropy = 16;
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
  tint2 = holo.violet,
}: {
  textures: THREE.Texture[];
  planeW: number;
  curve: number;
  band: number;
  sweep: Num;
  opacity?: number;
  tint?: string;
  tint2?: string;
}) {
  const { heights, tops } = useMemo(() => layoutSegments(textures, planeW), [textures, planeW]);
  const materials = useMemo(
    () =>
      textures.map((map) => {
        const m = new THREE.ShaderMaterial({
          uniforms: {
            uMap: { value: map },
            uTint: { value: new THREE.Color(tint) },
            uTint2: { value: new THREE.Color(tint2) },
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
    [textures, tint, tint2, band, opacity, curve, sweep],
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
  clipTop = 99,
}: {
  positions: number[];
  colors: number[];
  band: number;
  curve: number;
  opacity?: number;
  /** World height above which the lines fade out. */
  clipTop?: number;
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
        uniforms: { uBand: { value: band }, uCurve: { value: curve }, uOpacity: { value: opacity }, uClipTop: { value: clipTop } },
        vertexShader: lineVertex,
        fragmentShader: lineFragment,
        transparent: true,
        depthWrite: false,
      }),
    [band, curve, opacity, clipTop],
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

/** What the projection stands on: two hairline rings, a soft pool of light, and the scan's progress as six arcs. */
export function Emitter({ y, radius = 2.9, progress }: { y: number; radius?: number; progress: number[] }) {
  const key = progress.slice(0, 6).join(",");
  // A new material when a stage changes (a few times a scan); three.js reuses the compiled program.
  const parts = useMemo(() => {
    const colour = new THREE.Color(holo.cyan);
    const disc = new THREE.ShaderMaterial({
      uniforms: { uTint: { value: colour }, uTint2: { value: new THREE.Color(holo.violet) }, uTime: { value: 0 }, uStages: { value: key.split(",").map(Number) } },
      vertexShader: flatVertex,
      fragmentShader: emitterFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    disc.onBeforeRender = () => {
      disc.uniforms.uTime.value = seconds();
    };
    const lip = new THREE.ShaderMaterial({
      uniforms: { uTint: { value: colour } },
      vertexShader: flatVertex,
      fragmentShader: lipFragment,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    return { disc, lip };
  }, [key]);
  return (
    <group position={[0, y, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} material={parts.disc}>
        <circleGeometry args={[radius, 128]} />
      </mesh>
      <mesh position={[0, 0.45, 0]} material={parts.lip}>
        <cylinderGeometry args={[radius * 0.93, radius * 0.97, 0.9, 96, 1, true]} />
      </mesh>
    </group>
  );
}

/** Before the first screenshot arrives: a quiet sheet of glass with the skeleton of a page on it and a band of light
 * reading down it, so the stage is never empty. If the scan stops before a page opens, the sheet stays, still and in
 * the colour of a problem. */
export function Placeholder({ planeW = PAGE_W_PHONE, height = 4.2, state = "waiting" }: { planeW?: number; height?: number; state?: "waiting" | "stopped" }) {
  const waiting = state === "waiting";
  const top = height / 2;
  // The bones of a page, as [centre y from the top, width share, height]: a bar, a two-line title, a paragraph, a card.
  const bones = useMemo<[number, number, number][]>(
    () => [
      [0.28, 0.86, 0.12],
      [0.78, 0.68, 0.17],
      [1.02, 0.5, 0.17],
      [1.42, 0.82, 0.05],
      [1.56, 0.78, 0.05],
      [1.7, 0.8, 0.05],
      [1.84, 0.56, 0.05],
      [2.5, 0.62, 0.62],
    ],
    [],
  );
  const refs = useRef<(THREE.MeshBasicMaterial | null)[]>([]);
  const sweep = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    const y = top - ((clock.elapsedTime * 0.45) % 1) * height;
    if (sweep.current) sweep.current.position.y = y;
    bones.forEach(([from], i) => {
      const m = refs.current[i];
      if (m) m.opacity = waiting ? 0.12 + 0.32 * Math.max(0, 1 - Math.abs(top - from - y) * 2.2) : 0.06;
    });
  });
  const lines = useMemo(() => {
    const pos: number[] = [];
    const col: number[] = [];
    pushBrackets(pos, col, -planeW / 2 - 0.08, top + 0.08, planeW / 2 + 0.08, -top - 0.08, 0.01, 0.22, new THREE.Color(waiting ? holo.cyan : holo.bad));
    return { pos, col };
  }, [planeW, top, waiting]);
  return (
    <group>
      <GlassPlate width={planeW} height={height} a={waiting ? holo.cyan : holo.bad} b={waiting ? holo.violet : holo.indigo} gain={waiting ? 0.7 : 0.45} />
      {bones.map(([from, share, h], i) => (
        <mesh key={i} position={[-(planeW * (1 - share)) / 2 + (i === 0 ? 0 : 0.14), top - from, 0.005]}>
          <planeGeometry args={[planeW * share - (i === 0 ? 0.2 : 0.28), h]} />
          <meshBasicMaterial
            ref={(m) => {
              refs.current[i] = m;
            }}
            color={waiting ? holo.cyan : holo.bad}
            transparent
            opacity={0.07}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      ))}
      <HoloLines positions={lines.pos} colors={lines.col} band={99} curve={0} opacity={waiting ? 0.75 : 0.6} />
      {waiting && (
        <mesh ref={sweep} position={[0, 0, 0.01]}>
          <planeGeometry args={[planeW + 0.16, 0.012]} />
          <meshBasicMaterial color={holo.cyan} transparent opacity={0.6} depthWrite={false} blending={THREE.AdditiveBlending} />
        </mesh>
      )}
    </group>
  );
}

/** A sheet of glass: a gradient pane from colour `a` at its top to `b` at its foot, with a rim, a halo past its edge and a
 * foot that dissolves. `gain` scales all of it (the waiting skeleton uses a quieter sheet). */
export function GlassPlate({ width, height, a, b, gain = 1 }: { width: number; height: number; a: string; b: string; gain?: number }) {
  const parts = useMemo(() => {
    const pad = 0.35;
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uA: { value: new THREE.Color(a) },
        uB: { value: new THREE.Color(b) },
        uTime: { value: 0 },
        uSize: { value: new THREE.Vector2(width, height) },
        uPad: { value: pad },
        uGain: { value: gain },
      },
      vertexShader: flatVertex,
      fragmentShader: plateFragment,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    material.onBeforeRender = () => {
      material.uniforms.uTime.value = seconds();
    };
    return { material, geometry: new THREE.PlaneGeometry(width + 2 * pad, height + 2 * pad) };
  }, [width, height, a, b, gain]);
  return <mesh geometry={parts.geometry} material={parts.material} />;
}
