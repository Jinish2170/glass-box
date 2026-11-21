"use client";

import { useState } from "react";
import type { CapturedPage } from "../preview/box-state";
import type { Signal } from "../preview/signals";
import { toneColor } from "./holo";
import type { SceneData } from "./scene-data";
import styles from "./hologram.module.css";

export type Device = "phone" | "desktop";

/** What the visitor has chosen, shared by every scene: which page, which screen, which point is open. */
export function useStageUi(data: SceneData) {
  const [pageId, setPageId] = useState(data.captures[0]?.id ?? "home");
  const [device, setDevice] = useState<Device>("phone");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const capture = data.captures.find((c) => c.id === pageId) ?? data.captures[0] ?? null;
  const shown: Device = device === "desktop" && capture?.desktop ? "desktop" : "phone";
  const selected = data.signals.find((s) => s.id === selectedId) ?? null;
  return { pageId: capture?.id ?? pageId, setPageId, device: shown, setDevice, selectedId, setSelectedId, selected, capture };
}
export type StageUi = ReturnType<typeof useStageUi>;

const toneOf = (s: Signal) => ({ "--tone": toneColor[s.tone] }) as React.CSSProperties;

export function StageFrame({ data, ui, host, extra, children }: { data: SceneData; ui: StageUi; host: string; extra?: React.ReactNode; children: React.ReactNode }) {
  const done = !!data.result;
  return (
    <div className={styles.stage} data-testid="holo-stage">
      <div className={styles.canvas}>{children}</div>

      <div className={`${styles.hud} ${styles.top}`}>
        <span className={styles.brand}>
          Glass Box<b>{host}</b>
        </span>
        <span className={styles.status}>{done ? `Scan complete · ${data.signals.filter((s) => s.kind === "finding").length} findings` : "Scanning"}</span>
      </div>

      {data.readouts.length > 0 && (
        <div className={`${styles.hud} ${styles.readouts}`} data-testid="holo-readouts">
          <h3>Site-wide</h3>
          {data.readouts.map((s) => (
            <button key={s.id} type="button" className={styles.chip} style={toneOf(s)} aria-pressed={ui.selectedId === s.id} onClick={() => ui.setSelectedId(ui.selectedId === s.id ? null : s.id)}>
              <span className={styles.eyebrow}>{s.eyebrow}</span>
              <span className={styles.label}>{s.label}</span>
            </button>
          ))}
        </div>
      )}

      {extra}
      <PageTabs data={data} ui={ui} />

      <div className={`${styles.hud} ${styles.hint}`}>
        Scroll · move through the page
        <br />
        Drag · look around
        <br />
        Click a label · see the proof
      </div>

      {ui.selected && <Detail signal={ui.selected} onClose={() => ui.setSelectedId(null)} />}
    </div>
  );
}

function PageTabs({ data, ui }: { data: SceneData; ui: StageUi }) {
  if (data.captures.length === 0) return null;
  const hasDesktop = data.captures.some((c) => c.desktop);
  return (
    <div className={`${styles.hud} ${styles.tabs}`} data-testid="holo-tabs">
      {data.captures.map((c: CapturedPage) => (
        <button key={c.id} type="button" className={styles.tab} aria-pressed={ui.pageId === c.id} onClick={() => ui.setPageId(c.id)} title={c.url}>
          <span>{c.label}</span>
        </button>
      ))}
      {hasDesktop && (
        <div className={styles.seg} role="group" aria-label="Screen">
          {(["phone", "desktop"] as const).map((d) => (
            <button key={d} type="button" aria-pressed={ui.device === d} disabled={d === "desktop" && !ui.capture?.desktop} onClick={() => ui.setDevice(d)}>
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
  return text.length > 900 ? `${text.slice(0, 900)}\n…` : text;
}

function Detail({ signal, onClose }: { signal: Signal; onClose: () => void }) {
  const proof = signal.proof;
  return (
    <aside className={`${styles.hud} ${styles.detail}`} style={toneOf(signal)} data-testid="holo-detail" aria-label={`Proof: ${signal.label}`}>
      <button type="button" className={styles.close} onClick={onClose}>
        Close
      </button>
      <h3 style={{ color: toneColor[signal.tone] }}>{signal.eyebrow}</h3>
      <div className={styles.claim}>{proof?.claim ?? signal.label}</div>
      {proof?.impact && (
        <>
          <dt>Why it matters</dt>
          <p>{proof.impact}</p>
        </>
      )}
      {proof?.fix && (
        <>
          <dt>What to do</dt>
          <p>{proof.fix}</p>
        </>
      )}
      {proof?.evidence.map((e) => (
        <div key={e.ref}>
          <dt>{e.ref}</dt>
          <pre>{evidenceText(e.value)}</pre>
        </div>
      ))}
      {proof && proof.verify.length > 0 && (
        <div>
          {proof.verify.map((v) => (
            <a key={v.href} href={v.href} target="_blank" rel="noopener noreferrer">
              {v.label} ↗
            </a>
          ))}
        </div>
      )}
    </aside>
  );
}
