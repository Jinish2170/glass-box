"use client";

import { Suspense, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Html, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { fileUrl } from "@/lib/api";
import { shotsOf } from "../preview/box-state";
import { StageBus } from "./bus";
import { Emitter, GlassPlate, HoloLines, PageScreen, Placeholder, layoutSegments, pushBrackets, pushRect, pushSegment, useHoloTextures } from "./kit";
import { FindingCard, Rail, StageFrame, insetsFor, progressOf, useStageUi, type Chrome, type Device } from "./Hud";
import { PAGE_W, VIEWPORT_W, holo, readable, toneColor } from "./holo";
import { layoutPins, type LaidPin } from "./layout";
import { Rig, useAnchors, usePageScroll, useSweep, type Anchor } from "./scroll";
import { placedItems, type PlacedItem, type SceneData } from "./scene-data";
import styles from "./hologram.module.css";

const BAND = 2.6;
const GAP_STACKED = 0.12;
const GAP_EXPLODED = 1.1;
const LABEL_GAP = 0.32;
const LABEL_GAP_RIGHT = 1.15; // the camera looks from the right, so the back sheets sit close on that side
const CARD_PX = 224;
const TARGET: [number, number, number] = [0, -0.35, 0];
const KIND_COLOR = {
  heading: holo.ice,
  link: holo.cyan,
  button: holo.warn,
  form: holo.good,
} as const;
const KIND_LABEL = {
  heading: "Headings",
  link: "Links",
  button: "Buttons",
  form: "Forms",
} as const;

type LayerId = "look" | "structure" | "findings";
const LAYERS: [LayerId, string][] = [
  ["look", "Look"],
  ["structure", "Structure"],
  ["findings", "Findings"],
];
// Each sheet has its own light: what it looks like is cyan into blue, what it is made of is violet into indigo, and
// what we found is mint into cyan.
// Exploded sheets also slide sideways, per unit of depth: the front one down-left, the back one up-right. Seen from any
// angle, even straight on, they read as a fanned stack of separate sheets instead of frames nested inside each other.
const FAN = { x: -0.18, y: -0.11 };
const PLATE_COLOR: Record<LayerId, [string, string]> = {
  look: [holo.cyan, holo.blue],
  structure: [holo.violet, holo.indigo],
  findings: [holo.good, holo.cyan],
};

/** Direction B: the page taken apart into sheets of light: what it looks like, what it is made of, what we found. A line
 * through the sheets marks the same element on every one. */
export function Layers({ data, jobId, chrome }: { data: SceneData; jobId: string; chrome: Chrome }) {
  const ui = useStageUi(data);
  const [bus] = useState(() => new StageBus());
  const [exploded, setExploded] = useState(true);
  const [on, setOn] = useState<Record<LayerId, boolean>>({
    look: true,
    structure: true,
    findings: true,
  });
  const progress = useMemo(() => progressOf(data), [data]);
  const shots = ui.capture ? shotsOf(ui.capture, ui.device) : null;
  const urls = useMemo(() => (shots ? (shots.full.length ? shots.full : [shots.top]).map((n) => fileUrl(jobId, n)) : []), [shots, jobId]);
  const planeW = PAGE_W[ui.device];
  const U = planeW / VIEWPORT_W[ui.device];
  const pins = useMemo(() => data.pins.filter((p) => p.pageId === ui.pageId && p.device === ui.device), [data.pins, ui.pageId, ui.device]);
  const laid = useMemo(
    () => layoutPins(pins, U, VIEWPORT_W[ui.device], planeW, LABEL_GAP, 0.98, LABEL_GAP_RIGHT),
    [pins, U, ui.device, planeW],
  );
  const items = useMemo(() => placedItems(data.result, ui.pageId, ui.device), [data.result, ui.pageId, ui.device]);
  const counts = useMemo(() => {
    const c = { heading: 0, link: 0, button: 0, form: 0 };
    for (const it of items) c[it.kind]++;
    return c;
  }, [items]);
  const marks = laid.map((it) => ({
    id: it.pin.signal.id,
    px: -it.cy / U,
    tone: it.pin.signal.tone,
  }));
  const insets = insetsFor(data);
  const waitState = chrome.stopped ? "stopped" : "waiting";

  const labels = <>{on.findings && laid.map((it) => <FindingCard key={it.pin.signal.id} bus={bus} it={it} ui={ui} />)}</>;

  const layerBar = (
    <>
      {on.structure && items.length > 0 && (
        <p className={`${styles.hud} ${styles.legend}`} data-testid="holo-legend">
          {(Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).map((k) => (
            <span key={k} style={{ "--tone": KIND_COLOR[k] } as React.CSSProperties}>
              {counts[k]} {KIND_LABEL[k].toLowerCase()}
            </span>
          ))}
        </p>
      )}
      <div className={`${styles.hud} ${styles.layerbar}`} data-testid="holo-layers" role="group" aria-label="Layers">
        {LAYERS.map(([id, label]) => (
          <button key={id} type="button" className={styles.tab} aria-pressed={on[id]} onClick={() => setOn({ ...on, [id]: !on[id] })}>
            {label}
          </button>
        ))}
        <span className={styles.split} aria-hidden />
        <button type="button" className={styles.tab} onClick={() => setExploded(!exploded)}>
          {exploded ? "Stack" : "Explode"}
        </button>
      </div>
    </>
  );

  return (
    <StageFrame data={data} ui={ui} chrome={chrome} extra={layerBar} labels={labels} rail={<Rail bus={bus} urls={urls} marks={marks} />}>
      <Canvas
        camera={{ position: [4.4, 0.7, 9.4], fov: 30 }}
        dpr={[1.5, 2]}
        gl={{ antialias: true, alpha: true }}
        onPointerMissed={() => ui.setSelectedId(null)}
      >
        <Rig width={(planeW + LABEL_GAP + LABEL_GAP_RIGHT) * 1.2} height={BAND * 1.8 + 1.1} cardPx={laid.length > 0 ? CARD_PX : 0} insets={insets} target={TARGET} />
        <Emitter y={-(BAND + 0.35)} radius={Math.min(planeW * 0.7, 2.45)} progress={progress} />
        <Suspense fallback={<Placeholder planeW={planeW} height={BAND * 1.6} state={waitState} />}>
          {urls.length === 0 ? (
            <Placeholder planeW={planeW} height={BAND * 1.6} state={waitState} />
          ) : (
            <LayersScene
              key={`${ui.pageId}-${ui.device}-${urls.join("|")}`}
              urls={urls}
              device={ui.device}
              laid={laid}
              items={items}
              selectedId={ui.selectedId}
              exploded={exploded}
              on={on}
              bus={bus}
            />
          )}
        </Suspense>
        <OrbitControls
          makeDefault
          enablePan={false}
          enableZoom={false}
          enableDamping
          dampingFactor={0.08}
          minAzimuthAngle={-1.1}
          maxAzimuthAngle={1.1}
          minPolarAngle={1.2}
          maxPolarAngle={1.8}
        />
      </Canvas>
    </StageFrame>
  );
}

function LayersScene({
  urls,
  device,
  laid,
  items,
  selectedId,
  exploded,
  on,
  bus,
}: {
  urls: string[];
  device: Device;
  laid: LaidPin[];
  items: PlacedItem[];
  selectedId: string | null;
  exploded: boolean;
  on: Record<LayerId, boolean>;
  bus: StageBus;
}) {
  const textures = useHoloTextures(urls);
  const planeW = PAGE_W[device];
  const vw = VIEWPORT_W[device];
  const U = planeW / vw;
  const { total } = useMemo(() => layoutSegments(textures, planeW), [textures, planeW]);
  const totalPx = total / U;
  const reach = readable(BAND, U);
  const visiblePx = reach.height;
  const min = reach.above;
  const max = Math.max(min, totalPx - reach.below);
  const sweep = useSweep(BAND);
  const { group } = usePageScroll(min, max, visiblePx, totalPx, U, bus);

  // The sheets slide apart and together; refs, because they move every frame.
  const gap = useRef(exploded ? GAP_EXPLODED : GAP_STACKED);
  const back = useRef<THREE.Group>(null);
  const front = useRef<THREE.Group>(null);
  const plateLook = useRef<THREE.Group>(null);
  const plateStructure = useRef<THREE.Group>(null);
  const plateFindings = useRef<THREE.Group>(null);
  const pierce = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    gap.current += ((exploded ? GAP_EXPLODED : GAP_STACKED) - gap.current) * (1 - Math.exp(-dt * 5));
    const g = gap.current;
    back.current?.position.set(-FAN.x * g, -FAN.y * g, -g);
    front.current?.position.set(FAN.x * g, FAN.y * g, g);
    plateLook.current?.position.set(-FAN.x * g, -FAN.y * g, -g);
    plateFindings.current?.position.set(FAN.x * g, FAN.y * g, g);
    // The lines through the sheets run from z = -1 to 1; stretch them to the gap and lean them with the fan, so each
    // one still meets the same element on every sheet.
    if (pierce.current) {
      pierce.current.matrix.set(1, 0, FAN.x * g, 0, 0, 1, FAN.y * g, 0, 0, 0, g, 0, 0, 0, 0, 1);
      pierce.current.matrixWorldNeedsUpdate = true;
    }
  });

  const plateW = planeW + 0.3;
  const plateH = BAND * 1.6;
  const plates = {
    look: plateLook,
    structure: plateStructure,
    findings: plateFindings,
  };

  const anchors = useMemo<Anchor[]>(
    () =>
      laid.map((it) => ({ id: it.pin.signal.id, at: [it.labelX, it.labelY, 0] as [number, number, number], parent: front, band: BAND })),
    [laid],
  );
  useAnchors(bus, anchors);

  // The structure sheet: every positioned heading, link, button and form, outlined in its own colour.
  const structure = useMemo(() => {
    const pos: number[] = [];
    const col: number[] = [];
    for (const it of items.slice(0, 600)) {
      const [x0, y0, x1, y1] = [
        (it.box[0] - vw / 2) * U,
        -it.box[1] * U,
        (it.box[0] + it.box[2] - vw / 2) * U,
        -(it.box[1] + it.box[3]) * U,
      ];
      pushRect(pos, col, x0, y0, x1, y1, 0.005, new THREE.Color(KIND_COLOR[it.kind]));
    }
    return { pos, col };
  }, [items, U, vw]);

  // The findings sheet: a reticle on each element and a leader to its label; and the lines through every sheet.
  const marks = useMemo(() => {
    const reticles: [number[], number[]] = [[], []];
    const quiet: [number[], number[]] = [[], []];
    const bright: [number[], number[]] = [[], []];
    const chosen: [number[], number[]] = [[], []];
    for (const it of laid) {
      const rgb = new THREE.Color(toneColor[it.pin.signal.tone]);
      const [bx, by, bw, bh] = it.pin.box;
      const x0 = (bx - vw / 2) * U - 0.03;
      const y0 = -by * U + 0.03;
      const x1 = (bx + bw - vw / 2) * U + 0.03;
      const y1 = -(by + bh) * U - 0.03;
      pushBrackets(reticles[0], reticles[1], x0, y0, x1, y1, 0.01, 0.1, rgb);
      const startX = Math.max(-planeW / 2, Math.min(planeW / 2, it.cx + it.side * (it.w / 2 + 0.03)));
      pushSegment(reticles[0], reticles[1], [startX, it.cy, 0.01], [it.labelX, it.labelY, 0.01], rgb);
      const isChosen = it.pin.signal.id === selectedId;
      pushSegment((isChosen ? bright : quiet)[0], (isChosen ? bright : quiet)[1], [it.cx, it.cy, -1], [it.cx, it.cy, 1], rgb);
      if (isChosen) pushRect(chosen[0], chosen[1], x0, y0, x1, y1, 0.012, rgb);
    }
    return { reticles, quiet, bright, chosen };
  }, [laid, selectedId, U, vw, planeW]);

  return (
    <>
      {LAYERS.map(([id, label], i) => (
        <group key={id} ref={plates[id]} visible={on[id]}>
          <GlassPlate width={plateW} height={plateH} a={PLATE_COLOR[id][0]} b={PLATE_COLOR[id][1]} />
          {exploded && on[id] && (
            <Html position={[-plateW / 2 - 0.08, plateH / 2 - 0.12 - i * 0.34, 0]} className={styles.sheetTag} style={{ "--tone": PLATE_COLOR[id][0] } as React.CSSProperties} zIndexRange={[20, 0]}>
              <b>{String(i + 1).padStart(2, "0")}</b>
              {label}
            </Html>
          )}
        </group>
      ))}

      <group ref={group}>
        <group ref={back} visible={on.look}>
          <PageScreen textures={textures} planeW={planeW} curve={0} band={BAND} sweep={sweep} opacity={0.96} />
          {marks.chosen[0].length > 0 && <HoloLines positions={marks.chosen[0]} colors={marks.chosen[1]} band={BAND} curve={0} />}
        </group>
        <group visible={on.structure}>
          {structure.pos.length > 0 && <HoloLines positions={structure.pos} colors={structure.col} band={BAND} curve={0} opacity={0.42} clipTop={plateH / 2} />}
          {marks.chosen[0].length > 0 && <HoloLines positions={marks.chosen[0]} colors={marks.chosen[1]} band={BAND} curve={0} />}
        </group>
        <group ref={front} visible={on.findings}>
          {marks.reticles[0].length > 0 && (
            <HoloLines positions={marks.reticles[0]} colors={marks.reticles[1]} band={BAND} curve={0} opacity={0.8} clipTop={plateH / 2} />
          )}
        </group>
        <group ref={pierce} matrixAutoUpdate={false} visible={on.look || on.structure || on.findings}>
          {marks.quiet[0].length > 0 && (
            <HoloLines positions={marks.quiet[0]} colors={marks.quiet[1]} band={BAND} curve={0} opacity={0.22} clipTop={plateH / 2} />
          )}
          {marks.bright[0].length > 0 && <HoloLines positions={marks.bright[0]} colors={marks.bright[1]} band={BAND} curve={0} />}
        </group>
      </group>
    </>
  );
}
