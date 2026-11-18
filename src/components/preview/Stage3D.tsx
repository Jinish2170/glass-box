"use client";

import { useEffect, useMemo, useRef, useState, type Dispatch } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { ContactShadows, Edges, Environment, Html, Lightformer, PresentationControls, RoundedBox } from "@react-three/drei";
import { useDrag } from "@use-gesture/react";
import * as THREE from "three";
import { fileUrl } from "@/lib/api";
import type { BoxState, CapturedPage, Tone } from "./box-state";
import type { Signal } from "./signals";
import { captureInView, type Workbench, type WorkbenchAction } from "./workbench";

export interface StageProps {
  /** Null on the landing page: an empty, idle case. */
  jobId: string | null;
  box: BoxState | null;
  captures: CapturedPage[];
  /** Signals not dismissed, in display order. */
  signals: Signal[];
  workbench: Workbench;
  dispatch: Dispatch<WorkbenchAction>;
  /** True while the scan runs: work animations play. False once finished or idle. */
  live: boolean;
  fullscreen: boolean;
}

// Box size in world units; the phone capture sits in the middle, signals hang in two columns either side.
const BOX = { w: 5.4, h: 4.2, d: 1.8 };
const PLANE_W = 1.7;
const PLANE_MAX_H = 3.6;
const PER_SIDE = 5;
const SEGMENT_PX = 4000; // FULL_PAGE_SEGMENT in backend/app/browser.py
const TONE_COLOR: Record<Tone, string> = { neutral: "#8b958f", good: "#9cc9a1", warn: "#e3b25e", bad: "#e07a5f" };

export default function Stage3D(props: StageProps) {
  // Pointer events go to this wrapper, not the canvas, so the DOM panels hung in the scene stay clickable.
  const wrapper = useRef<HTMLDivElement>(null);
  return (
    <div ref={wrapper} data-testid="stage-3d" data-signals={props.signals.length} className="relative h-full w-full touch-none">
    <Canvas
      eventSource={wrapper as React.RefObject<HTMLElement>}
      eventPrefix="client"
      style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
      dpr={[1, 2]}
      camera={{ position: [0, 0.15, props.fullscreen ? 8.2 : 9.4], fov: 32 }}
      gl={{ antialias: true, alpha: true }}
    >
      <ambientLight intensity={0.35} />
      <directionalLight position={[3, 5, 4]} intensity={0.9} />
      {/* Studio lighting made of light panels, so reflections need no downloaded environment map. */}
      <Environment resolution={256} frames={1}>
        <Lightformer form="rect" intensity={2.2} color="#f4efe4" position={[0, 4, -2]} scale={[8, 1.5, 1]} rotation-x={Math.PI / 2} />
        <Lightformer form="rect" intensity={1.4} color="#cfe7dc" position={[-5, 1, 1]} scale={[2, 6, 1]} rotation-y={Math.PI / 2} />
        <Lightformer form="rect" intensity={1.1} color="#f0b44c" position={[5, 0, 2]} scale={[1.2, 5, 1]} rotation-y={-Math.PI / 2} />
      </Environment>
      {/* A soft wall behind the case: glass needs something to refract, or it reads as black. */}
      <mesh position={[0, 0.4, -3.2]}>
        <planeGeometry args={[18, 10]} />
        <meshStandardMaterial color="#1c2420" roughness={0.95} />
      </mesh>
      <PresentationControls global polar={[-0.25, 0.3]} azimuth={[-0.75, 0.75]} speed={1.4} damping={0.2} snap={false} cursor>
        <Scene {...props} portal={wrapper} />
      </PresentationControls>
      <ContactShadows position={[0, -BOX.h / 2 - 0.05, 0]} opacity={0.55} scale={9} blur={2.6} far={3} color="#000000" />
    </Canvas>
    </div>
  );
}

function Scene({ jobId, captures, signals, workbench, dispatch, live, portal, fullscreen }: StageProps & { portal: React.RefObject<HTMLDivElement | null> }) {
  const capture = captureInView(captures, workbench.view);
  const { left, right } = useMemo(() => {
    const shown = signals.slice(0, PER_SIDE * 2);
    return { left: shown.filter((_, i) => i % 2 === 0), right: shown.filter((_, i) => i % 2 === 1) };
  }, [signals]);

  return (
    <group>
      <GlassCase />
      {jobId && capture ? <Capture jobId={jobId} capture={capture} workbench={workbench} live={live} /> : <EmptyPage live={live} />}
      {left.map((s, i) => (
        <SignalPanel key={s.id} signal={s} slot={[-1, i, left.length]} workbench={workbench} dispatch={dispatch} portal={portal} large={fullscreen} />
      ))}
      {right.map((s, i) => (
        <SignalPanel key={s.id} signal={s} slot={[1, i, right.length]} workbench={workbench} dispatch={dispatch} portal={portal} large={fullscreen} />
      ))}
    </group>
  );
}

function GlassCase() {
  return (
    <group>
      <RoundedBox args={[BOX.w, BOX.h, BOX.d]} radius={0.06} smoothness={4}>
        {/* Clear glass: environment reflections, clearcoat and lit edges, no refraction. Refraction blurred the
            screenshot the visitor needs to read and cost too much on integrated GPUs (29 fps at 1080p). */}
        <meshPhysicalMaterial
          transparent
          opacity={0.16}
          color="#d8efe4"
          roughness={0.04}
          metalness={0}
          clearcoat={1}
          clearcoatRoughness={0.05}
          envMapIntensity={2.2}
          specularIntensity={1}
          depthWrite={false}
        />
        {/* Polished edges catch the light; this is what makes a dark glass case read as glass. */}
        <Edges threshold={20} color="#a9d6c3" />
      </RoundedBox>
      {/* A dark plinth under the case, so it reads as an object on a bench rather than floating. */}
      <mesh position={[0, -BOX.h / 2 - 0.03, 0]}>
        <boxGeometry args={[BOX.w + 0.2, 0.06, BOX.d + 0.2]} />
        <meshStandardMaterial color="#141917" metalness={0.6} roughness={0.35} />
      </mesh>
    </group>
  );
}

type ImageTexture = THREE.Texture<HTMLImageElement>;

function useTexture(url: string | null): ImageTexture | null {
  const [texture, setTexture] = useState<ImageTexture | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin("anonymous");
    loader.load(url, (t) => {
      if (!alive) return t.dispose();
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 8;
      setTexture((old) => {
        old?.dispose();
        return t;
      });
    });
    return () => {
      alive = false;
    };
  }, [url]);
  return texture;
}

function Capture({ jobId, capture, workbench, live }: { jobId: string; capture: CapturedPage; workbench: Workbench; live: boolean }) {
  const top = useTexture(fileUrl(jobId, capture.top));
  const aspect = top ? top.image.height / top.image.width : 2;
  const planeH = Math.min(PLANE_W * aspect, PLANE_MAX_H);

  // Full-page mode: show a phone-screen-sized window of the full capture, moved by the scroll value.
  const full = workbench.view.mode === "full" && capture.full.length > 0 && capture.fullHeight;
  const windowPx = top ? (top.image.width * planeH) / PLANE_W : 840;
  const y = full ? workbench.view.scroll * Math.max(0, (capture.fullHeight ?? 0) - windowPx) : 0;
  const segment = Math.min(capture.full.length - 1, Math.floor(y / SEGMENT_PX));
  const segmentTexture = useTexture(full ? fileUrl(jobId, capture.full[Math.max(0, segment)]) : null);

  const map = full && segmentTexture ? segmentTexture : top;
  if (full && segmentTexture) {
    const segH = segmentTexture.image.height * (top ? top.image.width / segmentTexture.image.width : 1);
    const within = Math.min(y - segment * SEGMENT_PX, Math.max(0, segH - windowPx));
    segmentTexture.repeat.set(1, Math.min(1, windowPx / segH));
    segmentTexture.offset.set(0, 1 - (within + windowPx) / segH);
  } else if (top) {
    top.repeat.set(1, 1);
    top.offset.set(0, 0);
  }

  return (
    <group position={[0, 0.05, -0.15]}>
      <mesh position={[0, 0, -0.01]}>
        <planeGeometry args={[PLANE_W + 0.08, planeH + 0.08]} />
        <meshStandardMaterial color="#0b0e0d" roughness={0.4} metalness={0.3} />
      </mesh>
      <mesh>
        <planeGeometry args={[PLANE_W, planeH]} />
        {/* Keyed by texture: a material first compiled without a map ignores one added later. */}
        <meshBasicMaterial key={map?.uuid ?? "empty"} map={map ?? null} color={map ? "#ffffff" : "#1b211e"} toneMapped={false} />
      </mesh>
      {live && <ScanBeam height={planeH} />}
    </group>
  );
}

function EmptyPage({ live }: { live: boolean }) {
  return (
    <group position={[0, 0.05, -0.15]}>
      <mesh>
        <planeGeometry args={[PLANE_W, PLANE_W * 2]} />
        <meshStandardMaterial color="#171c1a" roughness={0.6} />
      </mesh>
      {live && <ScanBeam height={PLANE_W * 2} />}
    </group>
  );
}

function ScanBeam({ height }: { height: number }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (ref.current) ref.current.position.y = height / 2 - ((clock.elapsedTime * 0.45) % 1) * height;
  });
  return (
    <mesh ref={ref} position={[0, 0, 0.02]}>
      <planeGeometry args={[PLANE_W, 0.025]} />
      <meshBasicMaterial color="#f0b44c" transparent opacity={0.85} toneMapped={false} />
    </mesh>
  );
}

/** One signal as a real DOM panel hung in 3D. Click opens its proof and pulls it out front; flick sideways to dismiss. */
function SignalPanel({
  signal,
  slot: [side, index, count],
  workbench,
  dispatch,
  portal,
  large,
}: {
  portal: React.RefObject<HTMLDivElement | null>;
  large: boolean;
  signal: Signal;
  slot: [side: -1 | 1, index: number, count: number];
  workbench: Workbench;
  dispatch: Dispatch<WorkbenchAction>;
}) {
  const group = useRef<THREE.Group>(null);
  const open = workbench.open === signal.id;
  const spacing = Math.min(0.78, (BOX.h - 0.6) / Math.max(1, count));
  const home = useMemo(
    () => new THREE.Vector3(side * 1.85, (count - 1) * spacing * 0.5 - index * spacing, 0.15),
    [side, index, count, spacing],
  );
  // Pulled out: forward through the glass and towards the middle, turned to face the viewer.
  const pulled = useMemo(() => new THREE.Vector3(side * 1.4, home.y * 0.6, BOX.d / 2 + 0.55), [side, home.y]);
  const [offset, setOffset] = useState(0);

  useFrame((_, delta) => {
    const g = group.current;
    if (!g) return;
    const target = open ? pulled : home;
    g.position.lerp(target, 1 - Math.exp(-delta * 7));
    const turn = open ? 0 : -side * 0.32;
    g.rotation.y += (turn - g.rotation.y) * (1 - Math.exp(-delta * 7));
  });

  const bind = useDrag(
    ({ down, movement: [mx], velocity: [vx], direction: [dx], event }) => {
      event.stopPropagation(); // keep the drag on the panel, not the box rotation
      if (!down && (Math.abs(mx) > 110 || (vx > 0.8 && Math.abs(mx) > 30))) {
        dispatch({ type: "dismiss", id: signal.id });
        return;
      }
      setOffset(down ? mx : 0);
      void dx;
    },
    { filterTaps: true, pointer: { capture: true } },
  );

  return (
    <group ref={group} position={home}>
      <Html center distanceFactor={large ? 6.5 : 4.2} portal={portal as React.RefObject<HTMLElement>} style={{ pointerEvents: "auto" }}>
        <div {...bind()} style={{ transform: `translateX(${offset}px)`, opacity: 1 - Math.min(0.7, Math.abs(offset) / 220), touchAction: "none" }}>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={() => dispatch(open ? { type: "close" } : { type: "open", signal })}
            className="block w-[150px] cursor-grab select-none border bg-[rgba(12,15,14,0.78)] px-2.5 py-2 text-left backdrop-blur-sm transition-colors active:cursor-grabbing"
            style={{ borderColor: open ? "#f0b44c" : "rgba(214,232,222,0.18)", boxShadow: open ? "0 0 24px rgba(240,180,76,0.35)" : "none" }}
          >
            <span className="block font-mono text-[8px] uppercase tracking-[0.14em]" style={{ color: TONE_COLOR[signal.tone] }}>
              {signal.eyebrow}
            </span>
            <span className="mt-0.5 line-clamp-2 block text-[10px] leading-snug text-[#e8ebe5]">{signal.label}</span>
          </button>
        </div>
      </Html>
    </group>
  );
}
