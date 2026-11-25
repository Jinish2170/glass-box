"use client";

import { useEffect, useRef, useState } from "react";
import { FULL_PAGE_SEGMENT } from "@/lib/api";
import { STAGES } from "../preview/box-state";
import type { Signal } from "../preview/signals";
import { toneColor } from "./holo";
import type { PageExtent, StageBus } from "./bus";
import type { LaidPin } from "./layout";
import type { SceneData } from "./scene-data";
import type { Insets } from "./scroll";
import styles from "./hologram.module.css";

export type Device = "phone" | "desktop";
export type View = "projection" | "layers";
export const VIEWS: [View, string][] = [
  ["projection", "Projection"],
  ["layers", "Layers"],
];

/** What the visitor has chosen, shared by every scene: which page, which screen, which point is open. */
export function useStageUi(data: SceneData) {
  const [pageId, setPageId] = useState(data.captures[0]?.id ?? "home");
  const [device, setDevice] = useState<Device>("phone");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const capture = data.captures.find((c) => c.id === pageId) ?? data.captures[0] ?? null;
  const shown: Device = device === "desktop" && capture?.desktop ? "desktop" : "phone";
  const selected = data.signals.find((s) => s.id === selectedId && s.proof) ?? null;
  return { pageId: capture?.id ?? pageId, setPageId, device: shown, setDevice, selectedId, setSelectedId, selected, capture };
}
export type StageUi = ReturnType<typeof useStageUi>;

/** What the page around the scene hands it: who it is about, what is happening, and where a point opens in full. */
export interface Chrome {
  host: string;
  /** The current step while scanning, null once finished. */
  now: string | null;
  /** Why the scan stopped early, if it did. */
  stopped?: string | null;
  view: View;
  onView: (view: View) => void;
  onOpenFull?: (signal: Signal) => void;
  /** Inside the product: the page's full-screen control lives in the scene's top line. */
  fullscreen?: { on: boolean; toggle: () => void };
}

/** The scan's six stages as numbers for the emitter ring: 0 waiting, 0.5 working, 1 done, -1 skipped. */
export function progressOf(data: SceneData): number[] {
  const value = { waiting: 0, working: 0.5, done: 1, skipped: -1 } as const;
  return STAGES.map((id) => value[data.box.stages[id]]);
}

const toneOf = (s: Signal) => ({ "--tone": toneColor[s.tone] }) as React.CSSProperties;

export function StageFrame({
  data,
  ui,
  chrome,
  extra,
  labels,
  rail,
  children,
}: {
  data: SceneData;
  ui: StageUi;
  chrome: Chrome;
  extra?: React.ReactNode;
  /** Words that hang in the scene, placed by their anchors. */
  labels?: React.ReactNode;
  rail?: React.ReactNode;
  children: React.ReactNode;
}) {
  const findings = data.signals.filter((s) => s.kind === "finding").length;
  const pinned = data.pins.filter((p) => p.pageId === ui.pageId && p.device === ui.device).length;
  const { selectedId, setSelectedId } = ui;
  useEffect(() => {
    if (!selectedId) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setSelectedId(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, setSelectedId]);
  return (
    <div className={styles.stage} data-testid="holo-stage">
      <div className={styles.canvas}>{children}</div>
      <div className={styles.labels}>{labels}</div>

      <div className={`${styles.hud} ${styles.top}`}>
        <span className={styles.site}>{chrome.host}</span>
        <span className={styles.now} role="status">
          {chrome.stopped ? (
            <>
              <b data-tone="bad">Stopped</b>
              {chrome.stopped}
            </>
          ) : chrome.now ? (
            <>
              <b>Now</b>
              {chrome.now}
            </>
          ) : data.result ? (
            `${findings} ${findings === 1 ? "finding" : "findings"} · ${pinned === 0 ? "none" : pinned} pinned on this page${pinned > 0 ? ", scroll to see each one" : ""}`
          ) : null}
        </span>
        <span className={styles.views} role="group" aria-label="View">
          {VIEWS.map(([id, label]) => (
            <button key={id} type="button" className={styles.tab} aria-pressed={chrome.view === id} onClick={() => chrome.onView(id)}>
              {label}
            </button>
          ))}
          {chrome.fullscreen && (
            <>
              <span className={styles.split} aria-hidden />
              <button type="button" className={styles.tab} data-testid="fullscreen-toggle" onClick={chrome.fullscreen.toggle}>
                {chrome.fullscreen.on ? "Exit full screen" : "Full screen"}
              </button>
            </>
          )}
        </span>
      </div>

      {data.readouts.length > 0 && (
        <div className={`${styles.hud} ${styles.readouts}`} data-testid="holo-readouts">
          <Rows title="Site checks" signals={data.readouts.filter((s) => s.kind !== "finding")} ui={ui} />
          <Rows title="Across the site" signals={data.readouts.filter((s) => s.kind === "finding")} ui={ui} />
        </div>
      )}

      {extra}
      {rail}
      <PageTabs data={data} ui={ui} />
      {ui.selected && <Detail signal={ui.selected} onClose={() => ui.setSelectedId(null)} onOpenFull={chrome.onOpenFull} />}
    </div>
  );
}

function Rows({ title, signals, ui }: { title: string; signals: Signal[]; ui: StageUi }) {
  if (signals.length === 0) return null;
  return (
    <section className={styles.group}>
      <p className={styles.heading}>{title}</p>
      {signals.map((s) =>
        s.proof ? (
          <button key={s.id} type="button" className={styles.row} style={toneOf(s)} aria-pressed={ui.selectedId === s.id} onClick={() => ui.setSelectedId(ui.selectedId === s.id ? null : s.id)}>
            <span className={styles.eyebrow}>{s.eyebrow}</span>
            <span className={styles.label}>{s.label}</span>
          </button>
        ) : (
          <div key={s.id} className={styles.row} style={toneOf(s)} aria-disabled="true" title="The proof opens once the scan finishes">
            <span className={styles.eyebrow}>{s.eyebrow}</span>
            <span className={styles.label}>{s.label}</span>
          </div>
        ),
      )}
    </section>
  );
}

function PageTabs({ data, ui }: { data: SceneData; ui: StageUi }) {
  if (data.captures.length === 0) return null;
  const hasDesktop = data.captures.some((c) => c.desktop);
  return (
    <div className={`${styles.hud} ${styles.tabs}`} data-testid="holo-tabs">
      <div className={styles.pageList}>
        {data.captures.map((c) => (
          <button key={c.id} type="button" className={styles.tab} aria-pressed={ui.pageId === c.id} onClick={() => ui.setPageId(c.id)} title={c.url}>
            {c.label}
          </button>
        ))}
      </div>
      {hasDesktop && (
        <div className={styles.deviceSwitch}>
          <span className={styles.split} aria-hidden />
          {(["phone", "desktop"] as const).map((d) => (
            <button key={d} type="button" className={styles.tab} aria-pressed={ui.device === d} disabled={d === "desktop" && !ui.capture?.desktop} onClick={() => ui.setDevice(d)}>
              {d === "phone" ? "Phone" : "Laptop"}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function evidenceText(value: unknown): string {
  if (value === null || value === undefined) return "nothing";
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return text.length > 700 ? `${text.slice(0, 700)}\n…` : text;
}

function Detail({ signal, onClose, onOpenFull }: { signal: Signal; onClose: () => void; onOpenFull?: (s: Signal) => void }) {
  const proof = signal.proof;
  if (!proof) return null;
  return (
    <aside className={`${styles.hud} ${styles.detail}`} style={toneOf(signal)} data-testid="holo-detail" aria-label={`Proof: ${signal.label}`}>
      <button type="button" className={styles.close} onClick={onClose}>
        Close (Esc)
      </button>
      <span className={styles.eyebrow}>{signal.eyebrow}</span>
      <div className={styles.claim}>{proof.claim}</div>
      <dl>
        {proof.impact && (
          <>
            <dt>Why it matters</dt>
            <dd><p>{proof.impact}</p></dd>
          </>
        )}
        {proof.fix && (
          <>
            <dt>What to do</dt>
            <dd><p>{proof.fix}</p></dd>
          </>
        )}
        {proof.evidence.slice(0, 2).map((e) => (
          <div key={e.ref}>
            <dt>{e.ref}</dt>
            <dd><pre>{evidenceText(e.value)}</pre></dd>
          </div>
        ))}
      </dl>
      {proof.verify.length > 0 && (
        <p>
          {proof.verify.map((v) => (
            <a key={v.href} href={v.href} target="_blank" rel="noopener noreferrer">
              {v.label} ↗
            </a>
          ))}
        </p>
      )}
      {onOpenFull && (
        <button type="button" className={styles.more} onClick={() => onOpenFull(signal)}>
          Open the full proof →
        </button>
      )}
    </aside>
  );
}

/** The room the HUD leaves the scene: the site checks on the right, the rail on the left, the lines above and below. */
export function insetsFor(data: SceneData): Insets {
  return { left: 92, right: data.readouts.length > 0 ? 262 : 28, top: 58, bottom: 88 };
}

/** An element that sits wherever the scene says its anchor is, beside it (`side` 1 or -1) or centred on it (0). */
export function Anchored({ bus, id, side, children }: { bus: StageBus; id: string; side: 1 | 0 | -1; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(
    () =>
      bus.anchor(id, (x, y, opacity) => {
        const el = ref.current;
        if (!el) return;
        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(${side > 0 ? "0" : side < 0 ? "-100%" : "-50%"}, -50%)`;
        el.style.opacity = opacity.toFixed(3);
        el.style.visibility = opacity < 0.02 ? "hidden" : "visible";
        el.style.pointerEvents = opacity < 0.4 ? "none" : "auto";
      }),
    [bus, id, side],
  );
  return (
    <div ref={ref} className={styles.anchor}>
      {children}
    </div>
  );
}

/** A finding's label: what it is, in a line or three; a click opens the proof. */
export function FindingCard({ bus, it, ui }: { bus: StageBus; it: LaidPin; ui: StageUi }) {
  const s = it.pin.signal;
  return (
    <Anchored bus={bus} id={s.id} side={it.side}>
      <button type="button" className={styles.card} style={toneOf(s)} aria-pressed={ui.selectedId === s.id} onClick={() => ui.setSelectedId(ui.selectedId === s.id ? null : s.id)}>
        <span className={styles.eyebrow}>{s.eyebrow}</span>
        <span className={styles.label}>{s.label}</span>
      </button>
    </Anchored>
  );
}

/** The whole page at a glance on the left edge: where you are, where each finding is; press or drag to go there. */
export function Rail({ bus, urls, marks }: { bus: StageBus; urls: string[]; marks: { id: string; px: number; tone: Signal["tone"] }[] }) {
  const [extent, setExtent] = useState<PageExtent | null>(null);
  const win = useRef<HTMLDivElement>(null);
  useEffect(() => bus.onExtent(setExtent), [bus]);
  useEffect(() => {
    if (!extent) return;
    return bus.onScroll((center) => {
      if (win.current) win.current.style.top = `${((center - extent.above) / extent.totalPx) * 100}%`;
    });
  }, [bus, extent]);
  // A page that fits in the window needs no rail.
  if (!extent || urls.length === 0 || extent.totalPx <= extent.visiblePx * 1.05) return null;
  const total = extent.totalPx;
  const seek = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    bus.seek(((e.clientY - r.top) / r.height) * total);
  };
  return (
    <div
      className={`${styles.hud} ${styles.rail}`}
      data-testid="holo-rail"
      aria-hidden
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        seek(e);
      }}
      onPointerMove={(e) => e.buttons === 1 && seek(e)}
    >
      <div className={styles.railPage}>
        {urls.map((u, i) => (
          // eslint-disable-next-line @next/next/no-img-element -- the scan's own screenshots, a few pixels wide
          <img key={u} src={u} alt="" draggable={false} style={{ height: `${(urls.length === 1 ? 1 : Math.min(FULL_PAGE_SEGMENT, total - i * FULL_PAGE_SEGMENT) / total) * 100}%` }} />
        ))}
      </div>
      {marks.map((m) => (
        <span key={m.id} className={styles.railPin} style={{ top: `${(m.px / total) * 100}%`, "--tone": toneColor[m.tone] } as React.CSSProperties} />
      ))}
      <div ref={win} className={styles.railWin} style={{ height: `${Math.min(100, (extent.visiblePx / total) * 100)}%` }} />
    </div>
  );
}
