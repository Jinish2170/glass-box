"use client";

import { Suspense, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { fileUrl } from "@/lib/api";
import { shotsOf } from "../preview/box-state";
import { Base, HoloLines, Minimap, PageScreen, Tag, layoutSegments, pushBrackets, pushSegment, useHoloTextures } from "./kit";
import { layoutPins } from "./layout";
import { usePageScroll, useSweep } from "./scroll";
import { StageFrame, useStageUi, type Device } from "./Hud";
import { PAGE_W, VIEWPORT_W, holo, toneColor } from "./holo";
import type { Pin, SceneData } from "./scene-data";
import styles from "./hologram.module.css";

const CURVE = 0.05;
const BAND = 2.7;

/** Direction A: the whole page stands on a platform as a curved projection of light. You move through it with the
 * wheel; findings are pinned on the exact element they talk about and hang their label beside it. */
export function Projection({ data, jobId, host }: { data: SceneData; jobId: string; host: string }) {
  const ui = useStageUi(data);
  const shots = ui.capture ? shotsOf(ui.capture, ui.device) : null;
  const urls = useMemo(() => (shots ? (shots.full.length ? shots.full : [shots.top]).map((n) => fileUrl(jobId, n)) : []), [shots, jobId]);
  const [steering, setSteering] = useState(false);
  const pins = data.pins.filter((p) => p.pageId === ui.pageId && p.device === ui.device);
  return (
    <StageFrame data={data} ui={ui} host={host}>
      <Canvas camera={{ position: [0, 1.15, 9.2], fov: 32 }} dpr={[1, 2]} gl={{ antialias: true, alpha: true }}>
        <Suspense fallback={null}>
          {urls.length > 0 && (
            <ProjectionScene
              key={`${ui.pageId}-${ui.device}-${urls.join("|")}`}
              urls={urls}
              device={ui.device}
              pins={pins}
              selectedId={ui.selectedId}
              onSelect={(id) => ui.setSelectedId(id)}
              onSteer={setSteering}
            />
          )}
        </Suspense>
        <OrbitControls
          enabled={!steering}
          enablePan={false}
          enableZoom={false}
          enableDamping
          dampingFactor={0.08}
          minAzimuthAngle={-0.7}
          maxAzimuthAngle={0.7}
          minPolarAngle={1.2}
          maxPolarAngle={1.8}
          target={[0, -0.25, 0]}
        />
      </Canvas>
      <div className={styles.hud} style={{ display: "none" }} />
    </StageFrame>
  );
}

function ProjectionScene({
  urls,
  device,
  pins,
  selectedId,
  onSelect,
  onSteer,
}: {
  urls: string[];
  device: Device;
  pins: Pin[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onSteer: (grabbed: boolean) => void;
}) {
  const textures = useHoloTextures(urls);
  const planeW = PAGE_W[device];
  const U = planeW / VIEWPORT_W[device]; // world units per CSS pixel of the page
  const { total } = useMemo(() => layoutSegments(textures, planeW), [textures, planeW]);
  const totalPx = total / U;
  const visiblePx = (BAND * 2 * 0.78) / U;
  const min = visiblePx / 2;
  const max = Math.max(min, totalPx - visiblePx / 2);

  const sweep = useSweep(BAND);
  const { group, current, seek } = usePageScroll(min, max, visiblePx, U);

  // Where each finding sits on the page, and where its label hangs.
  const laid = useMemo(() => layoutPins(pins, U, VIEWPORT_W[device], planeW, 0.36), [pins, U, device, planeW]);

  const lines = useMemo(() => {
    const pos: number[] = [];
    const col: number[] = [];
    for (const it of laid) {
      const rgb = new THREE.Color(toneColor[it.pin.signal.tone]);
      const pad = 0.025;
      pushBrackets(pos, col, it.cx - it.w / 2 - pad, it.cy + it.h / 2 + pad, it.cx + it.w / 2 + pad, it.cy - it.h / 2 - pad, 0.02, 0.1, rgb);
      const startX = Math.max(-planeW / 2, Math.min(planeW / 2, it.cx + it.side * (it.w / 2 + pad)));
      pushSegment(pos, col, [startX, it.cy, 0.02], [it.labelX - it.side * 0.04, it.labelY, 0.02], rgb);
    }
    return { pos, col };
  }, [laid, planeW]);

  const marks = laid.map((it) => ({ px: -it.cy / U, color: toneColor[it.pin.signal.tone] }));

  return (
    <>
      <Base y={-(BAND + 0.45)} radius={3.6} beamHeight={5.6} />
      <group ref={group}>
        <PageScreen textures={textures} planeW={planeW} curve={CURVE} band={BAND} sweep={sweep} />
        {lines.pos.length > 0 && <HoloLines positions={lines.pos} colors={lines.col} band={BAND} curve={CURVE} />}
        {laid.map((it) => (
          <Tag key={it.pin.signal.id} position={[it.labelX, it.labelY, it.labelX * it.labelX * CURVE]} band={BAND} group={group} side={it.side}>
            <button
              type="button"
              className={styles.card}
              style={{ "--tone": toneColor[it.pin.signal.tone] } as React.CSSProperties}
              aria-pressed={selectedId === it.pin.signal.id}
              onClick={() => onSelect(it.pin.signal.id)}
            >
              <span className={styles.eyebrow}>{it.pin.signal.eyebrow}</span>
              <span className={styles.label}>{it.pin.signal.label}</span>
            </button>
          </Tag>
        ))}
      </group>
      <Minimap
        textures={textures}
        x={planeW / 2 + (device === "desktop" ? 1.15 : 2.05)}
        y={-0.35}
        height={BAND * 1.55}
        totalPx={totalPx}
        visiblePx={visiblePx}
        scroll={current}
        marks={marks}
        onSeek={seek}
        onGrab={onSteer}
      />
    </>
  );
}

export { holo };
