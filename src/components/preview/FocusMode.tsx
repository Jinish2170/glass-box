"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { fileUrl } from "@/lib/api";
import { shotsOf, type CapturedPage, type Device } from "./box-state";
import { EvidenceView } from "./evidence-views";
import styles from "./focus.module.css";
import { anchorOf, deviceOf, evidenceRoot, pageOf, type Box, type FullResult, type Signal } from "./signals";

const SEGMENT_PX = 4000; // FULL_PAGE_SEGMENT in backend/app/browser.py
const EASE = [0.22, 1, 0.36, 1] as const;

const AREA_TITLES: Record<string, string> = {
  Clarity: "Is it clear what you do",
  Offer: "What you're offering",
  Conversion: "Turning visitors into enquiries",
  Trust: "Reasons to trust you",
  Experience: "How it feels to use",
  Findability: "Being found on Google",
};

const CHECK_PATH: Record<string, string> = { server: "server", links: "links", robots: "robots", sitemap: "sitemap", indexing: "seo.indexing", speed: "speed" };
const CHECK_PAGE: Record<string, string | null> = { server: "home", links: null, robots: null, sitemap: null, indexing: "home", speed: "home" };

interface Focus {
  path: string;
  value: unknown;
  box: Box | null;
  pageId: string | null;
  verdict: "fix" | "working" | "measured";
  areaTitle: string | null;
  impact: string | null;
  fix: string | null;
  ref: string | null;
}

function focusFor(signal: Signal, result: FullResult, root: Record<string, unknown>): Focus {
  const index = signal.id.startsWith("finding-") ? Number(signal.id.slice(8)) : -1;
  const finding = index >= 0 ? result.findings?.[index] : undefined;
  if (finding) {
    const anchor = anchorOf(root, finding.evidence.ref);
    return {
      ...anchor,
      pageId: pageOf(finding.evidence.ref),
      verdict: /^keep\b/i.test(finding.fix.trim()) ? "working" : "fix",
      areaTitle: AREA_TITLES[finding.area] ?? finding.area,
      impact: finding.impact,
      fix: finding.fix,
      ref: finding.evidence.ref,
    };
  }
  const path = CHECK_PATH[signal.id] ?? signal.id;
  const value = path.includes(".") ? anchorOf(root, path).value : null;
  return { path, value, box: null, pageId: CHECK_PAGE[signal.id] ?? null, verdict: "measured", areaTitle: null, impact: null, fix: null, ref: null };
}

/** The same heading, link or button on the other screen, found by its text: the phone and laptop pages have
 * separate element lists, so position N on one is not position N on the other. */
function twinBox(root: Record<string, unknown>, path: string): { device: Device; box: Box } | null {
  const m = /^(home|page\d+)(\.desktop)?\.facts\.(headings|links|buttons)\.\d+$/.exec(path);
  if (!m) return null;
  const item = anchorOf(root, path).value as { text?: string } | null;
  const page = root[m[1]] as { facts?: Record<string, unknown>; desktop?: { facts?: Record<string, unknown> } } | undefined;
  const other = m[2] ? page?.facts : page?.desktop?.facts;
  const list = (other?.[m[3]] ?? []) as { text?: string; box?: Box | null }[];
  const match = item?.text ? list.find((x) => x.text === item.text && x.box) : undefined;
  return match?.box ? { device: m[2] ? "phone" : "desktop", box: match.box } : null;
}

/** "Do A. Then B." becomes two numbered steps; one sentence stays one step. */
function steps(fix: string): string[] {
  return fix
    .split(/(?<=[.;])\s+(?=[A-Z])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface FocusModeProps {
  jobId: string;
  result: FullResult;
  captures: CapturedPage[];
  order: Signal[];
  signal: Signal;
  onOpen: (signal: Signal) => void;
  onClose: () => void;
}

export function FocusMode({ jobId, result, captures, order, signal, onOpen, onClose }: FocusModeProps) {
  const root = useMemo(() => evidenceRoot(result), [result]);
  const focus = focusFor(signal, result, root);
  const index = order.findIndex((s) => s.id === signal.id);
  const prev = order[(index - 1 + order.length) % order.length];
  const next = order[(index + 1) % order.length];
  const capture = focus.pageId ? (captures.find((c) => c.id === focus.pageId) ?? null) : null;
  const page = focus.pageId ? (root[focus.pageId] as { url: string; device: { viewport: { width: number; height: number } }; facts: { page_height: number } } | undefined) : undefined;
  const viewport = page?.device.viewport ?? { width: 412, height: 839 };
  const desktopView = (page as { desktop?: { device?: { viewport: Viewport } } } | undefined)?.desktop?.device?.viewport ?? null;
  const evidenceDevice = deviceOf(focus.ref ?? "");
  const twin = twinBox(root, focus.path);
  const related = order.filter((s) => s.id !== signal.id && s.kind === "finding" && focus.pageId && s.pageId === focus.pageId).slice(0, 4);
  const dialog = useRef<HTMLDivElement>(null);
  const titleId = `focus-${signal.id}`;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => before?.focus?.();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") onOpen(next);
      else if (e.key === "ArrowLeft") onOpen(prev);
      else if (e.key === "Escape") onClose();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [next, prev, onOpen, onClose]);

  return (
    <motion.div
      ref={dialog}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid="focus-mode"
      className={styles.layer}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className={styles.frame} onClick={(e) => e.target === e.currentTarget && onClose()}>
        <div className={styles.rail}>
          <button type="button" className={styles.railButton} onClick={onClose}>
            ← Back to the case <span className={styles.kbd}>Esc</span>
          </button>
          <div className="flex items-center gap-3">
            <span className={styles.counter} aria-live="polite">
              {String(index + 1).padStart(2, "0")} <span>/ {String(order.length).padStart(2, "0")}</span>
            </span>
            <button type="button" className={styles.step} onClick={() => onOpen(prev)} aria-label="Previous point (left arrow)">
              ‹
            </button>
            <button type="button" className={styles.step} onClick={() => onOpen(next)} aria-label="Next point (right arrow)">
              ›
            </button>
          </div>
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={signal.id}
            className="contents"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          >
            <Specimen
              key={`${signal.id}-${evidenceDevice}`}
              jobId={jobId}
              capture={capture}
              viewports={{ phone: viewport, desktop: desktopView }}
              evidenceDevice={evidenceDevice}
              box={focus.box}
              twin={twin}
              anchorPath={focus.path}
              pageLabel={labelFor(focus.pageId, result)}
            />
            <Dossier focus={focus} signal={signal} result={result} viewport={viewport} pageHeight={page?.facts.page_height ?? 0} titleId={titleId} related={related} onOpen={onOpen} pageUrl={page?.url ?? null} />
          </motion.div>
        </AnimatePresence>
      </div>
    </motion.div>
  );
}

function labelFor(pageId: string | null, result: FullResult): string {
  if (!pageId) return "Whole site";
  if (pageId === "home") return "Homepage";
  return `${result.pages?.find((p) => p.name === pageId)?.label ?? "Page"} page`;
}

function kindOf(path: string): string {
  const m = /facts\.(headings|links|buttons|forms)/.exec(path);
  return m ? { headings: "Heading", links: "Link", buttons: "Button", forms: "Form" }[m[1]]! : "Element";
}

type Viewport = { width: number; height: number };

type SpecimenProps = {
  twin: { device: Device; box: Box } | null;
  jobId: string;
  capture: CapturedPage | null;
  viewports: Record<Device, Viewport | null>;
  /** The screen the claim was read on; the reticle only means something there. */
  evidenceDevice: Device;
  box: Box | null;
  anchorPath: string;
  pageLabel: string;
};

function Specimen(props: SpecimenProps) {
  if (!props.capture) {
    return (
      <div className={styles.specimen}>
        <div className={styles.specimenHead}>
          <strong>{props.pageLabel}</strong>
        </div>
        <div className={styles.noPage}>This is about the whole site, so there is no single place on a page to point at.</div>
      </div>
    );
  }
  return <PageSpecimen {...props} capture={props.capture} />;
}

function PageSpecimen({
  jobId,
  capture,
  viewports,
  evidenceDevice,
  box: boxOnEvidence,
  twin,
  anchorPath,
  pageLabel,
}: SpecimenProps & { capture: CapturedPage }) {
  const reduce = useReducedMotion();
  const frame = useRef<HTMLDivElement>(null);
  const [device, setDevice] = useState<Device>(evidenceDevice);
  const [userTop, setUserTop] = useState<number | null>(null); // where the visitor scrolled to; null = on the evidence
  const drag = useRef<{ y: number; from: number } | null>(null);
  const shown: Device = device === "desktop" && capture.desktop ? "desktop" : "phone";
  const shots = shotsOf(capture, shown);
  const viewport = viewports[shown] ?? (shown === "desktop" ? { width: 1440, height: 900 } : { width: 412, height: 839 });
  // On the claim's own screen, its element; on the other screen, the same element found by its text, if any.
  const box = shown === evidenceDevice ? boxOnEvidence : twin?.device === shown ? twin.box : null;
  // Window and scale in CSS pixels: the frame is W wide and H tall; a laptop capture gets a wider frame.
  const narrow = typeof window !== "undefined" && window.innerWidth < 900;
  const W = narrow ? Math.min(shown === "desktop" ? 340 : 300, window.innerWidth * 0.78) : shown === "desktop" ? 520 : 320;
  const H = narrow ? 440 : 560;
  const s = W / viewport.width;
  const win = H / s;
  const height = shots.fullHeight ?? viewport.height;
  const maxTop = Math.max(0, height - win);
  const evidenceTop = box ? Math.max(0, Math.min(box[1] + box[3] / 2 - win * 0.42, maxTop)) : 0;
  const top = userTop ?? evidenceTop;
  const scrollTo = (y: number) => setUserTop(Math.max(0, Math.min(maxTop, y)));
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const next = Math.max(0, Math.min(maxTop, top + e.deltaY / s));
      if (next === top) return; // already at an end: let the page scroll on
      e.preventDefault();
      setUserTop(next);
    };
    el.addEventListener("wheel", onWheel, { passive: false }); // passive: false, or the page scrolls under the window
    return () => el.removeEventListener("wheel", onWheel);
  }, [top, maxTop, s]);
  const segments = shots.full.length ? shots.full : [shots.top];
  const r = box ? { x: box[0] * s, y: (box[1] - top) * s, w: box[2] * s, h: box[3] * s } : null;
  const B = 12;
  const kind = kindOf(anchorPath);
  const tagBelow = r ? r.y < 30 : false;

  return (
    <div className={styles.specimen} data-testid="specimen" data-device={shown} style={{ "--w": `${W}px`, "--h": `${H}px` } as React.CSSProperties}>
      <div className={styles.specimenHead}>
        <strong>{pageLabel}</strong>
        {capture.desktop ? (
          <span className={styles.deviceSwitch} role="group" aria-label="Screen">
            {(["phone", "desktop"] as const).map((d) => (
              <button key={d} type="button" aria-pressed={shown === d} onClick={() => { setDevice(d); setUserTop(null); }}>
                {d === "phone" ? "Phone" : "Laptop"}
                {d === evidenceDevice && boxOnEvidence ? " ·" : ""}
                {twin?.device === d ? " ◦" : ""}
              </button>
            ))}
          </span>
        ) : null}
        <span className={styles.mono}>
          {userTop !== null ? `y ${Math.round(top).toLocaleString("en-US")} px` : box ? `y ${box[1].toLocaleString("en-US")} px` : "first screen"}
        </span>
      </div>
      <div
        className={styles.window}
        ref={frame}
        tabIndex={0}
        aria-label="The page. Scroll with the mouse wheel, drag it, or use the arrow keys."
        onPointerDown={(e) => {
          drag.current = { y: e.clientY, from: top };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => drag.current && scrollTo(drag.current.from - (e.clientY - drag.current.y) / s)}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={(e) => {
          const step = { ArrowDown: win * 0.2, ArrowUp: -win * 0.2, PageDown: win * 0.9, PageUp: -win * 0.9 }[e.key];
          if (step !== undefined) scrollTo(top + step);
          else if (e.key === "Home") scrollTo(0);
          else if (e.key === "End") scrollTo(maxTop);
          else return;
          e.preventDefault();
        }}
      >
        <motion.div
          className={styles.strip}
          initial={{ y: reduce ? -top * s : 0 }}
          animate={{ y: -top * s }}
          transition={userTop === null ? { duration: reduce ? 0 : 1.1, ease: EASE, delay: 0.1 } : { duration: reduce ? 0 : 0.12, ease: "linear" }}
        >
          {segments.map((name, i) => (
            // eslint-disable-next-line @next/next/no-img-element -- full-page segments from the scan's own file server
            <img key={name} draggable={false} src={fileUrl(jobId, name)} alt={i === 0 ? `${pageLabel} as a phone visitor sees it` : ""} loading={i * SEGMENT_PX > top + win * 2 ? "lazy" : "eager"} />
          ))}
        </motion.div>
        {!reduce && (
          <motion.div className={styles.sweep} initial={{ top: -70 }} animate={{ top: H + 10 }} transition={{ duration: 1.2, ease: "easeInOut", delay: 1.0 }} />
        )}
        {r && (
          <svg className={styles.overlay} width={W} height={H} aria-hidden>
            <defs>
              <mask id="cutout">
                <rect width={W} height={H} fill="white" />
                <rect x={r.x - 4} y={r.y - 4} width={r.w + 8} height={r.h + 8} fill="black" />
              </mask>
            </defs>
            <motion.rect
              width={W}
              height={H}
              mask="url(#cutout)"
              style={{ fill: "var(--shadow)" }}
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.55 }}
              transition={{ delay: reduce ? 0 : 1.0, duration: 0.5 }}
            />
            <motion.rect
              x={r.x - 4}
              y={r.y - 4}
              width={r.w + 8}
              height={r.h + 8}
              fill="none"
              style={{ stroke: "var(--accent)", strokeOpacity: 0.45 }}
              strokeDasharray="3 4"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: reduce ? 0 : 1.15 }}
            />
            {[
              `M${r.x - 4} ${r.y - 4 + B}V${r.y - 4}H${r.x - 4 + B}`,
              `M${r.x + r.w + 4 - B} ${r.y - 4}H${r.x + r.w + 4}V${r.y - 4 + B}`,
              `M${r.x + r.w + 4} ${r.y + r.h + 4 - B}V${r.y + r.h + 4}H${r.x + r.w + 4 - B}`,
              `M${r.x - 4 + B} ${r.y + r.h + 4}H${r.x - 4}V${r.y + r.h + 4 - B}`,
            ].map((d, i) => (
              <motion.path
                key={i}
                d={d}
                fill="none"
                strokeWidth={2}
                style={{ stroke: "var(--accent)" }}
                initial={{ pathLength: reduce ? 1 : 0 }}
                animate={{ pathLength: 1 }}
                transition={{ delay: reduce ? 0 : 1.05 + i * 0.06, duration: 0.35, ease: EASE }}
              />
            ))}
            {[
              [r.x + r.w / 2, r.y - 4, r.x + r.w / 2, r.y - 12],
              [r.x + r.w / 2, r.y + r.h + 4, r.x + r.w / 2, r.y + r.h + 12],
              [r.x - 4, r.y + r.h / 2, r.x - 12, r.y + r.h / 2],
              [r.x + r.w + 4, r.y + r.h / 2, r.x + r.w + 12, r.y + r.h / 2],
            ].map(([x1, y1, x2, y2], i) => (
              <motion.line key={i} x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={1} style={{ stroke: "var(--accent)" }} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: reduce ? 0 : 1.35 }} />
            ))}
          </svg>
        )}
        {r && box && (
          <motion.span
            className={styles.dimTag}
            style={{ left: Math.max(4, Math.min(r.x - 4, W - 150)), top: tagBelow ? r.y + r.h + 16 : r.y - 30 }}
            initial={{ opacity: 0, y: tagBelow ? -4 : 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: reduce ? 0 : 1.4, duration: 0.3 }}
          >
            {kind} · {box[2]} × {box[3]}
          </motion.span>
        )}
      </div>
      <Altimeter height={height} top={top} win={win} mark={box ? box[1] + box[3] / 2 : null} H={H} still={userTop !== null} onSeek={(y) => scrollTo(y - win / 2)} />
    </div>
  );
}

function Altimeter({
  height,
  top,
  win,
  mark,
  H,
  still,
  onSeek,
}: {
  height: number;
  top: number;
  win: number;
  mark: number | null;
  H: number;
  /** The visitor is steering: follow at once instead of gliding. */
  still: boolean;
  onSeek: (y: number) => void;
}) {
  const k = H / Math.max(height, 1);
  const seek = (e: React.PointerEvent<HTMLDivElement>) => onSeek(((e.clientY - e.currentTarget.getBoundingClientRect().top) / H) * height);
  const stepPx = height > 12000 ? 4000 : height > 5000 ? 2000 : 1000;
  const ticks = Array.from({ length: Math.floor(height / stepPx) + 1 }, (_, i) => i * stepPx);
  return (
    <div
      className={styles.altimeter}
      aria-hidden
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        seek(e);
      }}
      onPointerMove={(e) => e.buttons === 1 && seek(e)}
    >
      <div className={styles.shaft} />
      {ticks.map((t) => (
        <div key={t}>
          <div className={styles.tick} style={{ top: t * k }} />
          <span className={styles.tickLabel} style={{ top: t * k }}>
            {t >= 1000 ? `${t / 1000}k` : t}
          </span>
        </div>
      ))}
      <motion.div
        className={styles.win}
        initial={{ top: 0 }}
        animate={{ top: top * k }}
        style={{ height: Math.max(6, win * k) }}
        transition={still ? { duration: 0.1, ease: "linear" } : { duration: 1.1, ease: EASE, delay: 0.1 }}
      />
      {mark !== null && <div className={styles.mark} style={{ top: mark * k }} />}
    </div>
  );
}

function Dossier({
  focus,
  signal,
  result,
  viewport,
  pageHeight,
  titleId,
  related,
  onOpen,
  pageUrl,
}: {
  focus: Focus;
  signal: Signal;
  result: FullResult;
  viewport: { width: number; height: number };
  pageHeight: number;
  titleId: string;
  related: Signal[];
  onOpen: (s: Signal) => void;
  pageUrl: string | null;
}) {
  const verdictLabel = { fix: "To fix", working: "Working", measured: "Measured" }[focus.verdict];
  const claim = signal.proof?.claim ?? signal.label;
  const verify = signal.proof?.verify ?? [];
  let n = 0;
  const label = (text: string) => (
    <p className={styles.label}>
      <b>{String(++n).padStart(2, "0")}</b>
      {text}
    </p>
  );
  return (
    <motion.article className={styles.dossier} initial={{ x: 18, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ duration: 0.45, ease: EASE, delay: 0.15 }}>
      <span className={styles.reg} style={{ left: 8, top: 8, borderWidth: "1px 0 0 1px" }} aria-hidden />
      <span className={styles.reg} style={{ right: 8, bottom: 8, borderWidth: "0 1px 1px 0" }} aria-hidden />
      <div className={styles.dossierInner}>
        <header className={styles.head}>
          <div className={styles.tags}>
            <span className={styles.tag} data-verdict={focus.verdict}>
              {verdictLabel}
            </span>
            {focus.areaTitle && <span className={styles.tag}>{focus.areaTitle}</span>}
            {focus.ref && deviceOf(focus.ref) === "desktop" && <span className={styles.tag}>On a laptop screen</span>}
            <span className={styles.tag}>{focus.pageId ? labelFor(focus.pageId, result) : "Whole site"}</span>
          </div>
          <h2 id={titleId} className={`${styles.serif} ${styles.claim}`}>
            {claim}
          </h2>
        </header>

        <section className={styles.section}>
          {label("What we measured")}
          <EvidenceView path={focus.path} ctx={{ result, value: focus.value, box: focus.box, pageHeight, viewportHeight: viewport.height }} />
        </section>

        {focus.impact && (
          <section className={styles.section}>
            {label(focus.verdict === "working" ? "Why it helps" : "Why it matters")}
            <p className={styles.body}>{focus.impact}</p>
          </section>
        )}

        {focus.fix && focus.verdict === "fix" && (
          <section className={styles.section}>
            {label("What to do")}
            <ol className={styles.steps}>
              {steps(focus.fix).map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </section>
        )}

        {(verify.length > 0 || pageUrl) && (
          <section className={styles.section}>
            {label("Check it yourself")}
            <div className={styles.verify}>
              {verify.map((v, i) => (
                <a key={v.href} href={v.href} target="_blank" rel="noopener noreferrer" className={`${styles.verifyLink} ${i > 0 ? styles.secondary : ""}`}>
                  {v.label} ↗
                </a>
              ))}
            </div>
          </section>
        )}

        {related.length > 0 && (
          <section className={styles.section}>
            {label("More on this page")}
            <div className={styles.related}>
              {related.map((s) => (
                <button key={s.id} type="button" onClick={() => onOpen(s)}>
                  <span>{s.eyebrow}</span>
                  {s.label}
                </button>
              ))}
            </div>
          </section>
        )}

        <section className={styles.section}>
          <details className={styles.record}>
            <summary>
              <span className={styles.kbd}>{"{}"}</span> Technical record for developers
            </summary>
            <pre className={styles.mono}>{JSON.stringify({ evidence: focus.ref ?? focus.path, value: focus.value }, null, 2).slice(0, 4000)}</pre>
          </details>
        </section>
      </div>
    </motion.article>
  );
}
