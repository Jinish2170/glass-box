"use client";

import { Suspense, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { fileUrl } from "@/lib/api";
import { shotsOf } from "../preview/box-state";
import { Base, HoloLines, Minimap, PageScreen, Tag, layoutSegments, pushBrackets, pushRect, pushSegment, useHoloTextures } from "./kit";
import { StageFrame, useStageUi, type Device } from "./Hud";
import { PAGE_W, VIEWPORT_W, holo, toneColor } from "./holo";
import { layoutPins } from "./layout";
import { usePageScroll, useSweep } from "./scroll";
import { placedItems, type Pin, type PlacedItem, type SceneData } from "./scene-data";
import styles from "./hologram.module.css";

const BAND = 2.6;
const GAP_STACKED = 0.12;
const GAP_EXPLODED = 1.1;
const KIND_COLOR = { heading: holo.ice, link: holo.cyan, button: holo.warn, form: holo.good } as const;
const KIND_LABEL = { heading: "Headings", link: "Links", button: "Buttons", form: "Forms" } as const;

type LayerId = "look" | "structure" | "findings";
const LAYERS: [LayerId, string][] = [
  ["look", "01 Look"],
  ["structure", "02 Structure"],
  ["findings", "03 Findings"],
];

/** Direction B: the page is taken apart into sheets of light: what it looks like, what it is made of, and what we found.
 * A line through the sheets shows the same element on every layer. */
export function Layers({ data, jobId, host }: { data: SceneData; jobId: string; host: string }) {
  const ui = useStageUi(data);
  const [exploded, setExploded] = useState(true);
  const [on, setOn] = useState<Record<LayerId, boolean>>({ look: true, structure: true, findings: true });
  const [steering, setSteering] = useState(false);
  const shots = ui.capture ? shotsOf(ui.capture, ui.device) : null;
  const urls = useMemo(() => (shots ? (shots.full.length ? shots.full : [shots.top]).map((n) => fileUrl(jobId, n)) : []), [shots, jobId]);
  const pins = data.pins.filter((p) => p.pageId === ui.pageId && p.device === ui.device);
  const items = useMemo(() => placedItems(data.result, ui.pageId, ui.device), [data.result, ui.pageId, ui.device]);

  const layerBar = (
    <div className={`${styles.hud} ${styles.layerbar}`} data-testid="holo-layers">
      {LAYERS.map(([id, label]) => (
        <button key={id} type="button" aria-pressed={on[id]} onClick={() => setOn({ ...on, [id]: !on[id] })}>
          {label}
        </button>
      ))}
      <button type="button" className={styles.explode} onClick={() => setExploded(!exploded)}>
        {exploded ? "Stack" : "Explode"}
      </button>
    </div>
  );

  return (
    <StageFrame data={data} ui={ui} host={host} extra={layerBar}>
      <Canvas camera={{ position: [3.7, 1.0, 8.8], fov: 32 }} dpr={[1, 2]} gl={{ antialias: true, alpha: true }}>
        <Suspense fallback={null}>
          {urls.length > 0 && (
            <LayersScene
              key={`${ui.pageId}-${ui.device}-${urls.join("|")}`}
              urls={urls}
              device={ui.device}
              pins={pins}
              items={items}
              selectedId={ui.selectedId}
              onSelect={(id) => ui.setSelectedId(id)}
              onSteer={setSteering}
              exploded={exploded}
              on={on}
            />
          )}
        </Suspense>
        <OrbitControls
          enabled={!steering}
          enablePan={false}
          enableZoom={false}
          enableDamping
          dampingFactor={0.08}
          minAzimuthAngle={-1.15}
          maxAzimuthAngle={1.15}
          minPolarAngle={1.15}
          maxPolarAngle={1.85}
          target={[0, -0.25, 0]}
        />
      </Canvas>
    </StageFrame>
  );
}

function LayersScene({
  urls,
  device,
  pins,
  items,
  selectedId,
  onSelect,
  onSteer,
  exploded,
  on,
}: {
  urls: string[];
  device: Device;
  pins: Pin[];
  items: PlacedItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onSteer: (grabbed: boolean) => void;
  exploded: boolean;
  on: Record<LayerId, boolean>;
}) {
  const textures = useHoloTextures(urls);
  const planeW = PAGE_W[device];
  const vw = VIEWPORT_W[device];
  const U = planeW / vw;
  const { total } = useMemo(() => layoutSegments(textures, planeW), [textures, planeW]);
  const totalPx = total / U;
  const visiblePx = (BAND * 2 * 0.78) / U;
  const min = visiblePx / 2;
  const max = Math.max(min, totalPx - visiblePx / 2);
  const sweep = useSweep(BAND);
  const { group, current, seek } = usePageScroll(min, max, visiblePx, U);

  // The sheets slide apart and together; refs, because they move every frame.
  const gap = useRef(exploded ? GAP_EXPLODED : GAP_STACKED);
  const back = useRef<THREE.Group>(null);
  const front = useRef<THREE.Group>(null);
  const plates = useRef<(THREE.Group | null)[]>([]);
  const pierce = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    gap.current += ((exploded ? GAP_EXPLODED : GAP_STACKED) - gap.current) * (1 - Math.exp(-dt * 5));
    const g = gap.current;
    if (back.current) back.current.position.z = -g;
    if (front.current) front.current.position.z = g;
    [-g, 0, g].forEach((z, i) => plates.current[i] && (plates.current[i]!.position.z = z));
    if (pierce.current) pierce.current.scale.z = g;
  });

  const laid = useMemo(() => layoutPins(pins, U, vw, planeW, 0.34), [pins, U, vw, planeW]);
  const rectOf = (bx: number, by: number, bw: number, bh: number, pad = 0) => [(bx - vw / 2) * U - pad, -by * U + pad, (bx + bw - vw / 2) * U + pad, -(by + bh) * U - pad] as const;

  // The structure sheet: every positioned heading, link, button and form, outlined in its own colour.
  const structure = useMemo(() => {
    const pos: number[] = [];
    const col: number[] = [];
    for (const it of items.slice(0, 600)) {
      const [x0, y0, x1, y1] = [(it.box[0] - vw / 2) * U, -it.box[1] * U, (it.box[0] + it.box[2] - vw / 2) * U, -(it.box[1] + it.box[3]) * U];
      pushRect(pos, col, x0, y0, x1, y1, 0.005, new THREE.Color(KIND_COLOR[it.kind]));
    }
    return { pos, col };
  }, [items, U, vw]);

  // The findings sheet: reticles on each element, a leader to its label; and the lines through every sheet.
  const findings = useMemo(() => {
    const pos: number[] = [];
    const col: number[] = [];
    for (const it of laid) {
      const rgb = new THREE.Color(toneColor[it.pin.signal.tone]);
      const [x0, y0, x1, y1] = rectOf(...it.pin.box, 0.03);
      pushBrackets(pos, col, x0, y0, x1, y1, 0.01, 0.1, rgb);
      const startX = Math.max(-planeW / 2, Math.min(planeW / 2, it.cx + it.side * (it.w / 2 + 0.03)));
      pushSegment(pos, col, [startX, it.cy, 0.01], [it.labelX - it.side * 0.04, it.labelY, 0.01], rgb);
    }
    return { pos, col };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rectOf only closes over U and vw
  }, [laid, planeW, U, vw]);

  const through = useMemo(() => {
    const quiet: [number[], number[]] = [[], []];
    const bright: [number[], number[]] = [[], []];
    const mark: [number[], number[]] = [[], []];
    for (const it of laid) {
      const rgb = new THREE.Color(toneColor[it.pin.signal.tone]);
      const target = it.pin.signal.id === selectedId ? bright : quiet;
      pushSegment(target[0], target[1], [it.cx, it.cy, -1], [it.cx, it.cy, 1], rgb);
      if (it.pin.signal.id === selectedId) {
        const [x0, y0, x1, y1] = rectOf(...it.pin.box, 0.03);
        pushRect(mark[0], mark[1], x0, y0, x1, y1, 0.012, rgb);
      }
    }
    return { quiet, bright, mark };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rectOf only closes over U and vw
  }, [laid, selectedId, U, vw]);

  const counts = useMemo(() => {
    const c = { heading: 0, link: 0, button: 0, form: 0 };
    for (const it of items) c[it.kind]++;
    return c;
  }, [items]);

  const marks = laid.map((it) => ({ px: -it.cy / U, color: toneColor[it.pin.signal.tone] }));
  const plateW = planeW + 0.3;
  const plateH = BAND * 1.8;
  const plate = useMemo(() => new THREE.PlaneGeometry(plateW, plateH), [plateW, plateH]);
  const plateEdges = useMemo(() => new THREE.EdgesGeometry(plate), [plate]);

  return (
    <>
      <Base y={-(BAND + 0.55)} radius={3.5} beamHeight={5.2} />

      {/* Non-moving sheets and their names: the window each layer is seen through. */}
      {LAYERS.map(([id, label], i) => (
        <group key={id} ref={(g) => void (plates.current[i] = g)} visible={on[id]}>
          <mesh geometry={plate}>
            <meshBasicMaterial color={holo.cyan} transparent opacity={0.035} depthWrite={false} side={THREE.DoubleSide} />
          </mesh>
          <lineSegments geometry={plateEdges}>
            <lineBasicMaterial color={holo.cyan} transparent opacity={0.55} />
          </lineSegments>
          <Html position={[-plateW / 2, plateH / 2 + 0.02, 0]} zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
            <div className={styles.layerTag}>{label}</div>
          </Html>
          {id === "structure" && (
            <Html position={[plateW / 2, plateH / 2 + 0.02, 0]} zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
              <div className={styles.legend}>
                {(Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).map((k) => (
                  <span key={k} style={{ color: KIND_COLOR[k] }}>
                    {KIND_LABEL[k]} {counts[k]}
                  </span>
                ))}
              </div>
            </Html>
          )}
        </group>
      ))}

      <group ref={group}>
        <group ref={back} visible={on.look}>
          <PageScreen textures={textures} planeW={planeW} curve={0} band={BAND} sweep={sweep} opacity={0.9} />
          {through.mark[0].length > 0 && <HoloLines positions={through.mark[0]} colors={through.mark[1]} band={BAND} curve={0} />}
        </group>
        <group visible={on.structure}>
          {structure.pos.length > 0 && <HoloLines positions={structure.pos} colors={structure.col} band={BAND} curve={0} opacity={0.85} />}
          {through.mark[0].length > 0 && <HoloLines positions={through.mark[0]} colors={through.mark[1]} band={BAND} curve={0} />}
        </group>
        <group ref={front} visible={on.findings}>
          {findings.pos.length > 0 && <HoloLines positions={findings.pos} colors={findings.col} band={BAND} curve={0} />}
          {laid.map((it) => (
            <Tag key={it.pin.signal.id} position={[it.labelX, it.labelY, 0]} band={BAND} group={group} side={it.side}>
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
        <group ref={pierce} visible={on.findings || on.structure || on.look}>
          {through.quiet[0].length > 0 && <HoloLines positions={through.quiet[0]} colors={through.quiet[1]} band={BAND} curve={0} opacity={0.3} />}
          {through.bright[0].length > 0 && <HoloLines positions={through.bright[0]} colors={through.bright[1]} band={BAND} curve={0} />}
        </group>
      </group>

      <Minimap
        textures={textures}
        x={planeW / 2 + (device === "desktop" ? 1.15 : 2.25)}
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
