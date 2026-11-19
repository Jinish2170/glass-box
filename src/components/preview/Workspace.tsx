"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { fileUrl, type Job } from "@/lib/api";
import type { BoxState } from "./box-state";
import { FocusMode } from "./FocusMode";
import { GlassBox } from "./GlassBox";
import { signalsFor, type EvidenceItem, type FullResult, type Signal } from "./signals";
import { shotsOf } from "./box-state";
import { captureInView, initialWorkbench, workbenchReducer, type View } from "./workbench";
import styles from "./preview.module.css";

// three.js only runs in the browser; the CSS box stands in while it loads and wherever 3D is off.
const Stage3D = dynamic(() => import("./Stage3D"), { ssr: false, loading: () => null });

const TONE_TEXT = { neutral: "text-[var(--muted)]", good: "text-[var(--good)]", warn: "text-[var(--warn)]", bad: "text-[var(--bad)]" } as const;

/** WebGL, motion allowed, and a desktop-class screen with a mouse: the glass material is too heavy for phones.
 * Decided after mount, so the server render is always the CSS box. */
function use3D(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const desktop = window.matchMedia("(min-width: 768px) and (pointer: fine)").matches;
    let gl = false;
    try {
      gl = !!document.createElement("canvas").getContext("webgl2");
    } catch {
      gl = false;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a one-time capability probe that needs the browser
    setOk(gl && !reduced && desktop);
  }, []);
  return ok;
}

function useFullscreen(target: React.RefObject<HTMLElement | null>) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => setOn(document.fullscreenElement === target.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, [target]);
  const toggle = useCallback(async () => {
    const el = target.current;
    if (!el) return;
    if (document.fullscreenElement) await document.exitFullscreen();
    else if (el.requestFullscreen) await el.requestFullscreen().catch(() => setOn((v) => !v));
    else setOn((v) => !v); // no Fullscreen API: fill the window instead
  }, [target]);
  return { on, toggle, exit: () => (document.fullscreenElement ? void document.exitFullscreen() : setOn(false)) };
}

export function Workspace({ job, box, host, live }: { job: Job; box: BoxState; host: string; live: boolean }) {
  const [workbench, dispatch] = useReducer(workbenchReducer, initialWorkbench);
  const all = useMemo(() => signalsFor(job, box), [job, box]);
  const signals = all.filter((s) => !workbench.dismissed.includes(s.id));
  const open = all.find((s) => s.id === workbench.open) ?? null;
  const result = job.result?.outcome === "incomplete" ? (job.result as FullResult) : null;
  // The audit read as a story: the findings first, then the site-wide checks.
  const order = useMemo(() => [...all.filter((s) => s.kind === "finding"), ...all.filter((s) => s.kind !== "finding")], [all]);
  const openSignal = useCallback((s: Signal) => dispatch({ type: "open", signal: s }), []);

  // A shareable address for the point being read: ?signal=finding-4 opens straight to it.
  const linked = useRef(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!linked.current) {
      const wanted = url.searchParams.get("signal");
      const target = wanted ? all.find((s) => s.id === wanted) : undefined;
      if (wanted && !result) return; // wait for the finished result before opening a deep link
      linked.current = true;
      if (target) {
        dispatch({ type: "open", signal: target });
        return;
      }
    }
    if (workbench.open) url.searchParams.set("signal", workbench.open);
    else url.searchParams.delete("signal");
    window.history.replaceState(window.history.state, "", url);
  }, [workbench.open, all, result]);
  const capture = captureInView(box.captures, workbench.view);
  const threeD = use3D();
  const frame = useRef<HTMLDivElement>(null);
  const fullscreen = useFullscreen(frame);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (workbench.open) dispatch({ type: "close" });
      else if (fullscreen.on) fullscreen.exit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [workbench.open, fullscreen]);

  return (
    <div
      ref={frame}
      data-testid="workspace"
      data-fullscreen={fullscreen.on}
      className={
        fullscreen.on
          ? "fixed inset-0 z-50 grid grid-rows-[auto_minmax(0,1fr)_auto] gap-3 overflow-auto bg-[var(--bg)] p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:grid-rows-[auto_minmax(0,1fr)]"
          : "space-y-4"
      }
    >
      <div className={`${styles.mono} flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--muted)] lg:col-span-2`}>
        <span>{threeD ? "Drag to look around · click a panel for its proof · flick a panel away" : "Click a signal below for its proof"}</span>
        <button
          type="button"
          data-testid="fullscreen-toggle"
          onClick={() => void fullscreen.toggle()}
          className="border border-[var(--line)] px-2.5 py-1 text-[var(--text)] transition-colors hover:border-[var(--glass-edge)]"
        >
          {fullscreen.on ? "Exit full screen (Esc)" : "Full screen"}
        </button>
      </div>

      <div className={fullscreen.on ? "relative min-h-[60vh]" : "relative"}>
        {threeD ? (
          <div className={fullscreen.on ? "h-full min-h-[60vh]" : "aspect-[5/4] w-full"}>
            <Stage3D
              jobId={job.id}
              box={box}
              captures={box.captures}
              signals={signals}
              workbench={workbench}
              dispatch={dispatch}
              live={live}
              fullscreen={fullscreen.on}
              focused={!!(open && result)}
            />
          </div>
        ) : (
          <GlassBox jobId={job.id} host={host} box={box} live={live} />
        )}
      </div>

      <div className={fullscreen.on ? "min-h-0 space-y-4 overflow-auto lg:row-start-2 lg:col-start-2" : "space-y-4"}>
        <PageSwitcher job={job} box={box} view={workbench.view} onView={(view) => dispatch({ type: "view", view })} />
        <AnimatePresence initial={false}>
          {open && !result && <Inspector key={open.id} jobId={job.id} signal={open} pageTop={capture && open.pageId ? capture.top : null} onClose={() => dispatch({ type: "close" })} />}
        </AnimatePresence>
        <SignalList signals={signals} openId={workbench.open} onOpen={(s) => dispatch(workbench.open === s.id ? { type: "close" } : { type: "open", signal: s })} />
        <AnimatePresence>
          {open && result && (
            <FocusMode
              key="focus"
              jobId={job.id}
              result={result}
              captures={box.captures}
              order={order}
              signal={open}
              onOpen={openSignal}
              onClose={() => dispatch({ type: "close" })}
            />
          )}
        </AnimatePresence>
        {workbench.dismissed.length > 0 && (
          <button type="button" onClick={() => dispatch({ type: "restore" })} className={`${styles.mono} text-[11px] text-[var(--muted)] underline underline-offset-4`}>
            Bring back {workbench.dismissed.length} dismissed panel{workbench.dismissed.length === 1 ? "" : "s"}
          </button>
        )}
      </div>
    </div>
  );
}

function PageSwitcher({
  job,
  box,
  view,
  onView,
}: {
  job: Job;
  box: BoxState;
  view: View;
  onView: (v: Partial<View>) => void;
}) {
  if (box.captures.length === 0) return null;
  const current = captureInView(box.captures, view);
  const hasDesktop = box.captures.some((c) => c.desktop);
  const device = view.device === "desktop" && current?.desktop ? "desktop" : "phone";
  const shots = current ? shotsOf(current, device) : null;
  return (
    <div className="space-y-2" data-testid="page-switcher">
      {hasDesktop && (
        <div className={`${styles.mono} flex w-fit border border-[var(--line)] text-[11px]`} role="group" aria-label="Device">
          {(["phone", "desktop"] as const).map((d) => (
            <button
              key={d}
              type="button"
              data-testid={`device-${d}`}
              aria-pressed={device === d}
              disabled={d === "desktop" && !current?.desktop}
              onClick={() => onView({ device: d, scroll: 0 })}
              className={`px-3 py-1 disabled:opacity-40 ${device === d ? "bg-[var(--text)] text-[var(--bg)]" : "text-[var(--muted)]"}`}
            >
              {d === "phone" ? "Phone" : "Laptop"}
            </button>
          ))}
        </div>
      )}
      <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Pages captured">
        {box.captures.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={current?.id === c.id}
            onClick={() => onView({ pageId: c.id, scroll: 0 })}
            className={`${device === "desktop" ? "w-[120px]" : "w-[64px]"} shrink-0 text-left`}
            title={c.url}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- tiny thumbnails from the scan's own file server */}
            <img
              src={fileUrl(job.id, shotsOf(c, device).top)}
              alt=""
              className={`${device === "desktop" ? "h-[75px]" : "h-[96px]"} w-full border object-cover object-top`}
              style={{ borderColor: current?.id === c.id ? "var(--accent)" : "var(--line)" }}
            />
            <span className={`${styles.mono} mt-1 block truncate text-[10px] text-[var(--muted)]`}>{c.label}</span>
          </button>
        ))}
      </div>
      {shots && shots.full.length > 0 && (
        <div className={`${styles.mono} flex flex-wrap items-center gap-3 text-[11px] text-[var(--muted)]`}>
          <div className="flex border border-[var(--line)]" role="group" aria-label="Capture">
            {(["top", "full"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={view.mode === mode}
                onClick={() => onView({ mode, scroll: 0 })}
                className={`px-2 py-1 ${view.mode === mode ? "bg-[var(--text)] text-[var(--bg)]" : ""}`}
              >
                {mode === "top" ? "First screen" : "Whole page"}
              </button>
            ))}
          </div>
          {view.mode === "full" && (
            <label className="flex min-w-[160px] flex-1 items-center gap-2">
              <span>Scroll</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(view.scroll * 100)}
                onChange={(e) => onView({ scroll: Number(e.target.value) / 100 })}
                className="flex-1 accent-[var(--accent)]"
                aria-label="Scroll through the whole page"
              />
            </label>
          )}
          {shots.cut && <span className="text-[var(--warn)]">Page cut at {shots.fullHeight?.toLocaleString("en-US")} px</span>}
        </div>
      )}
    </div>
  );
}

function SignalList({ signals, openId, onOpen }: { signals: Signal[]; openId: string | null; onOpen: (s: Signal) => void }) {
  if (signals.length === 0) return null;
  return (
    <ul className="divide-y divide-[var(--line)] border-y border-[var(--line)]" data-testid="signal-list">
      {signals.map((s) => (
        <li key={s.id}>
          <button
            type="button"
            aria-expanded={openId === s.id}
            onClick={() => onOpen(s)}
            className="flex w-full items-baseline gap-3 py-2.5 text-left transition-colors hover:bg-[var(--raised)]"
          >
            <span className={`${styles.mono} w-24 shrink-0 text-[10px] uppercase tracking-widest ${TONE_TEXT[s.tone]}`}>{s.eyebrow}</span>
            <span className="min-w-0 text-sm leading-snug">{s.label}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function formatEvidence(value: unknown): string {
  if (value === null || value === undefined) return "nothing";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const text = JSON.stringify(value, null, 2);
  return text.length > 1200 ? `${text.slice(0, 1200)}\n…` : text;
}

function Inspector({ jobId, signal, pageTop, onClose }: { jobId: string; signal: Signal; pageTop: string | null; onClose: () => void }) {
  const proof = signal.proof;
  return (
    <motion.section
      data-testid="inspector"
      aria-label={`Proof: ${signal.label}`}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: 0.25 }}
      className="border border-[var(--accent)]/50 bg-[var(--raised)] p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className={`${styles.mono} text-[10px] uppercase tracking-widest ${TONE_TEXT[signal.tone]}`}>{signal.eyebrow}</p>
          <h3 className="mt-1 text-base leading-snug">{proof?.claim ?? signal.label}</h3>
        </div>
        <button type="button" onClick={onClose} className={`${styles.mono} shrink-0 text-[11px] text-[var(--muted)] hover:text-[var(--text)]`}>
          Close (Esc)
        </button>
      </div>
      {!proof ? (
        <p className="mt-3 text-sm text-[var(--muted)]">The proof arrives when the scan finishes.</p>
      ) : (
        <div className="mt-4 space-y-4 text-sm">
          {proof.impact && (
            <div>
              <p className={`${styles.mono} text-[10px] uppercase tracking-widest text-[var(--muted)]`}>Why it matters</p>
              <p className="mt-1 leading-relaxed">{proof.impact}</p>
            </div>
          )}
          {proof.fix && (
            <div>
              <p className={`${styles.mono} text-[10px] uppercase tracking-widest text-[var(--muted)]`}>What to do</p>
              <p className="mt-1 leading-relaxed">{proof.fix}</p>
            </div>
          )}
          <div className="flex gap-3">
            {pageTop && (
              // eslint-disable-next-line @next/next/no-img-element -- the scan's own screenshot
              <img src={fileUrl(jobId, pageTop)} alt="The page this is about" className="h-32 w-16 shrink-0 border border-[var(--line)] object-cover object-top" />
            )}
            <div className="min-w-0 flex-1 space-y-2">
              <p className={`${styles.mono} text-[10px] uppercase tracking-widest text-[var(--muted)]`}>Evidence</p>
              {proof.evidence.map((item: EvidenceItem) => (
                <div key={item.ref}>
                  <p className={`${styles.mono} text-[10px] text-[var(--muted)]`}>{item.ref}</p>
                  <pre className={`${styles.mono} mt-0.5 max-h-48 overflow-auto whitespace-pre-wrap break-words text-xs text-[var(--text)]`}>{formatEvidence(item.value)}</pre>
                </div>
              ))}
              {proof.context && (
                <details>
                  <summary className={`${styles.mono} cursor-pointer text-[10px] text-[var(--muted)]`}>Surrounding record ({proof.context.ref})</summary>
                  <pre className={`${styles.mono} mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words text-xs`}>{formatEvidence(proof.context.value)}</pre>
                </details>
              )}
            </div>
          </div>
          {proof.verify.length > 0 && (
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {proof.verify.map((v) => (
                <li key={v.href}>
                  <a href={v.href} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] underline underline-offset-4">
                    {v.label} ↗
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </motion.section>
  );
}
