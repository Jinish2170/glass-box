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

/** Before the first screenshot arrives: the outline of the page to come, with a slow sweep, so the stage is never
 * empty. If the scan stops before a page opens, the outline stays, still and in the colour of a problem. */
export function Placeholder({ planeW = PAGE_W_PHONE, height = 4.2, state = "waiting" }: { planeW?: number; height?: number; state?: "waiting" | "stopped" }) {
  const sweep = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (sweep.current) sweep.current.position.y = height / 2 - ((clock.elapsedTime * 0.5) % 1) * height;
  });
  const lines = useMemo(() => {
    const pos: number[] = [];
    const col: number[] = [];
    pushBrackets(pos, col, -planeW / 2, height / 2, planeW / 2, -height / 2, 0, 0.22, new THREE.Color(state === "stopped" ? holo.bad : holo.cyanDim));
    return { pos, col };
  }, [planeW, height, state]);
  return (
    <group>
      <HoloLines positions={lines.pos} colors={lines.col} band={99} curve={0} opacity={state === "stopped" ? 0.7 : 0.9} />
      {state === "waiting" && (
        <mesh ref={sweep}>
          <planeGeometry args={[planeW, 0.01]} />
          <meshBasicMaterial color={holo.cyan} transparent opacity={0.45} depthWrite={false} blending={THREE.AdditiveBlending} />
        </mesh>
      )}
    </group>
  );
}

/** One sheet of the exploded layers: a gradient glass pane from colour `a` at its top to `b` at its foot, with a rim. */
export function GlassPlate({ width, height, a, b }: { width: number; height: number; a: string; b: string }) {
  const parts = useMemo(() => {
    const material = new THREE.ShaderMaterial({
      uniforms: { uA: { value: new THREE.Color(a) }, uB: { value: new THREE.Color(b) }, uTime: { value: 0 } },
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
    const geometry = new THREE.PlaneGeometry(width, height);
    return { material, geometry, edges: new THREE.EdgesGeometry(geometry) };
  }, [width, height, a, b]);
  return (
    <>
      <mesh geometry={parts.geometry} material={parts.material} />
      <lineSegments geometry={parts.edges}>
        <lineBasicMaterial color={a} transparent opacity={0.55} />
      </lineSegments>
    </>
  );
}
