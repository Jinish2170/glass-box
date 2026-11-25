"use client";

import { Suspense, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { fileUrl } from "@/lib/api";
import { shotsOf } from "../preview/box-state";
import { StageBus } from "./bus";
import { Emitter, HoloLines, PageScreen, Placeholder, layoutSegments, pushBrackets, pushSegment, useHoloTextures } from "./kit";
import { FindingCard, Rail, StageFrame, insetsFor, progressOf, useStageUi, type Chrome, type Device } from "./Hud";
import { PAGE_W, VIEWPORT_W, readable, toneColor } from "./holo";
import { layoutPins, type LaidPin } from "./layout";
import { Rig, useAnchors, usePageScroll, useSweep } from "./scroll";
import type { SceneData } from "./scene-data";

const CURVE = 0.05;
const BAND = 2.6;
const LABEL_GAP = 0.34; // world units between the page edge and a label
const CARD_PX = 224; // a label's width plus a little air
const TARGET: [number, number, number] = [0, -0.35, 0];

/** Direction A: the page stands over an emitter as a curved projection of light. You move through it with the wheel;
 * findings are pinned on the element they talk about and their labels hang beside the page. */
export function Projection({ data, jobId, chrome }: { data: SceneData; jobId: string; chrome: Chrome }) {
  const ui = useStageUi(data);
  const [bus] = useState(() => new StageBus());
  const progress = useMemo(() => progressOf(data), [data]);
  const shots = ui.capture ? shotsOf(ui.capture, ui.device) : null;
  const urls = useMemo(() => (shots ? (shots.full.length ? shots.full : [shots.top]).map((n) => fileUrl(jobId, n)) : []), [shots, jobId]);
  const planeW = PAGE_W[ui.device];
  const U = planeW / VIEWPORT_W[ui.device];
  const pins = useMemo(() => data.pins.filter((p) => p.pageId === ui.pageId && p.device === ui.device), [data.pins, ui.pageId, ui.device]);
  const laid = useMemo(() => layoutPins(pins, U, VIEWPORT_W[ui.device], planeW, LABEL_GAP), [pins, U, ui.device, planeW]);
  const insets = insetsFor(data);
  const waitState = chrome.stopped ? "stopped" : "waiting";
  const marks = laid.map((it) => ({ id: it.pin.signal.id, px: -it.cy / U, tone: it.pin.signal.tone }));

  return (
    <StageFrame
      data={data}
      ui={ui}
      chrome={chrome}
      labels={laid.map((it) => <FindingCard key={it.pin.signal.id} bus={bus} it={it} ui={ui} />)}
      rail={<Rail bus={bus} urls={urls} marks={marks} />}
    >
      <Canvas camera={{ position: [0, 0.8, 9.4], fov: 30 }} dpr={[1.5, 2]} gl={{ antialias: true, alpha: true }} onPointerMissed={() => ui.setSelectedId(null)}>
        <Rig width={planeW + 2 * LABEL_GAP} height={BAND * 1.8 + 1.1} cardPx={laid.length > 0 ? CARD_PX : 0} insets={insets} target={TARGET} />
        <Emitter y={-(BAND + 0.35)} radius={Math.min(planeW * 0.7, 2.45)} progress={progress} />
        <Suspense fallback={<Placeholder planeW={planeW} height={BAND * 1.6} state={waitState} />}>
          {urls.length === 0 ? (
            <Placeholder planeW={planeW} height={BAND * 1.6} state={waitState} />
          ) : (
            <ProjectionScene key={`${ui.pageId}-${ui.device}-${urls.join("|")}`} urls={urls} device={ui.device} laid={laid} bus={bus} />
          )}
        </Suspense>
        <OrbitControls
          makeDefault
          enablePan={false}
          enableZoom={false}
          enableDamping
          dampingFactor={0.08}
          minAzimuthAngle={-0.6}
          maxAzimuthAngle={0.6}
          minPolarAngle={1.25}
          maxPolarAngle={1.75}
        />
      </Canvas>
    </StageFrame>
  );
}

function ProjectionScene({ urls, device, laid, bus }: { urls: string[]; device: Device; laid: LaidPin[]; bus: StageBus }) {
  const textures = useHoloTextures(urls);
  const planeW = PAGE_W[device];
  const U = planeW / VIEWPORT_W[device];
  const { total } = useMemo(() => layoutSegments(textures, planeW), [textures, planeW]);
  const totalPx = total / U;
  const reach = readable(BAND, U);
  const visiblePx = reach.height;
  const min = reach.above;
  const max = Math.max(min, totalPx - reach.below);
  const sweep = useSweep(BAND);
  const { group } = usePageScroll(min, max, visiblePx, totalPx, U, bus);
  const anchors = useMemo(
    () => laid.map((it) => ({ id: it.pin.signal.id, at: [it.labelX, it.labelY, it.labelX * it.labelX * CURVE] as [number, number, number], parent: group, band: BAND })),
    [laid, group],
  );
  useAnchors(bus, anchors);

  const lines = useMemo(() => {
    const pos: number[] = [];
    const col: number[] = [];
    for (const it of laid) {
      const rgb = new THREE.Color(toneColor[it.pin.signal.tone]);
      const pad = 0.025;
      pushBrackets(pos, col, it.cx - it.w / 2 - pad, it.cy + it.h / 2 + pad, it.cx + it.w / 2 + pad, it.cy - it.h / 2 - pad, 0.02, 0.1, rgb);
      const startX = Math.max(-planeW / 2, Math.min(planeW / 2, it.cx + it.side * (it.w / 2 + pad)));
      pushSegment(pos, col, [startX, it.cy, 0.02], [it.labelX, it.labelY, 0.02], rgb);
    }
    return { pos, col };
  }, [laid, planeW]);

  return (
    <group ref={group}>
      <PageScreen textures={textures} planeW={planeW} curve={CURVE} band={BAND} sweep={sweep} />
      {lines.pos.length > 0 && <HoloLines positions={lines.pos} colors={lines.col} band={BAND} curve={CURVE} opacity={0.75} />}
    </group>
  );
}
