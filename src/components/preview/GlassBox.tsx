"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { fileUrl } from "@/lib/api";
import { STAGES, host, type BoxState, type Hop, type StageId } from "./box-state";
import styles from "./preview.module.css";

export const STAGE_LABEL: Record<StageId, string> = {
  arrive: "Arrive",
  look: "Look",
  links: "Links",
  seo: "Search",
  speed: "Speed",
  review: "Review",
};

const STATE_TEXT = { waiting: "waiting", working: "working now", done: "done", skipped: "skipped" } as const;

/** The stage the narration is about: the last one working, else the last one finished. */
export function activeStage(box: BoxState): StageId | null {
  const pick = (state: string) => [...STAGES].reverse().find((s) => box.stages[s] === state);
  return pick("working") ?? pick("done") ?? null;
}

function hopLabel(hop: Hop): string {
  const strip = (u: string) => u.replace(/^https?:\/\//, "");
  const target = hop.to ? ` → ${host(hop.to)}` : "";
  return `${hop.status}  ${strip(hop.url)}${target}  ${hop.ms} ms`;
}

const SKELETON = ["14%", "30%", "9%", "9%", "22%", "9%", "9%"];
const WORKING_TAGS = ["robots.txt", "sitemap.xml", "meta robots"];

interface GlassBoxProps {
  jobId?: string;
  host?: string;
  box?: BoxState;
  /** False once the scan is over: every loop stops and the box stays in its final state. */
  live: boolean;
}

export function GlassBox({ jobId, host: siteHost, box, live }: GlassBoxProps) {
  const reduced = useReducedMotion();
  const idle = !box;
  const working = (s: StageId) => box?.stages[s] === "working";
  const shot = box?.captures[0] && jobId ? fileUrl(jobId, box.captures[0].top) : null;

  // Parallax is cosmetic: mouse only, and never under reduced motion.
  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (reduced || e.pointerType !== "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    e.currentTarget.style.setProperty("--px", `${(x * 6).toFixed(2)}deg`);
    e.currentTarget.style.setProperty("--py", `${(-y * 4).toFixed(2)}deg`);
  }

  function onPointerLeave(e: React.PointerEvent<HTMLDivElement>) {
    e.currentTarget.style.removeProperty("--px");
    e.currentTarget.style.removeProperty("--py");
  }

  return (
    <div className={live ? "" : styles.still}>
      <div className={styles.stage}>
        <div
          className={`${styles.scene} ${idle ? styles.idle : ""}`}
          data-testid="glass-box"
          data-live={live}
          onPointerMove={onPointerMove}
          onPointerLeave={onPointerLeave}
          role="group"
          aria-label={siteHost ? `A glass box showing the audit of ${siteHost}` : "An empty glass box"}
        >
          <div className={styles.bench} />
          <div className={styles.box}>
            {box?.captures.slice(1, 4).map((p, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={p.url}
                src={fileUrl(jobId ?? "", p.top)}
                alt=""
                className={styles.thumb}
                style={{
                  transform: `translate3d(calc(var(--u) * ${(i + 1) * 3.2}), calc(var(--u) * ${-(i + 1) * 1.6}), calc(var(--u) * ${-8 - (i + 1) * 4}))`,
                }}
              />
            ))}

            <div className={styles.page} data-ghost={idle}>
              {shot ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={shot}
                  alt={`What a phone visitor sees first on ${siteHost ?? "your site"}`}
                  className={styles.shot}
                  data-testid="box-shot"
                />
              ) : (
                <div className={styles.skeleton} aria-hidden>
                  {SKELETON.map((h, i) => (
                    <i key={i} style={{ height: h, width: i % 3 === 2 ? "60%" : "100%", animationDelay: `${i * 0.18}s` }} />
                  ))}
                </div>
              )}
              {(working("look") || working("review")) && (
                <div className={working("review") ? styles.reticle : styles.beam} aria-hidden />
              )}
              {box && box.hops.length > 0 && (!shot || box.stopped) && (
                <div className={`${styles.doorlog} ${styles.mono}`} aria-label="Door log">
                  {box.hops.map((hop, i) => (
                    <div key={i}>{hopLabel(hop)}</div>
                  ))}
                </div>
              )}
            </div>

            {working("links") &&
              [0, 1, 2, 3, 4].map((i) => (
                <span
                  key={i}
                  className={styles.probe}
                  aria-hidden
                  style={{ top: `${22 + i * 14}%`, animationDelay: `${i * 0.35}s` }}
                />
              ))}

            <div className={`${styles.face} ${styles.right}`} />
            <div className={`${styles.face} ${styles.top}`} />
            <div className={`${styles.face} ${styles.front}`}>
              <div className={styles.streak} aria-hidden />
              {box && <FrontOverlays box={box} />}
            </div>
          </div>
        </div>
      </div>
      {box && <StageRail box={box} />}
    </div>
  );
}

function FrontOverlays({ box }: { box: BoxState }) {
  const { links, seo, speed, findings } = box;
  const speedWorking = box.stages.speed === "working";
  const visibleFindings = findings.slice(-4).reverse();

  return (
    <div className={styles.glassLayer}>
      <div className={styles.instruments}>
        {(speedWorking || speed) && <Gauge working={speedWorking} speed={speed} />}

        {links && (
          <motion.div
            className={`${styles.chip} ${styles.mono}`}
            data-tone={links.problems === 0 ? "good" : "warn"}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: "easeOut" }}
          >
            {links.problems === 0
              ? `${links.checked} ${links.checked === 1 ? "link" : "links"} followed, all work`
              : `${links.problems} of ${links.checked} links need a look`}
          </motion.div>
        )}

        {box.stages.seo === "working" && (
          <div style={{ position: "relative", height: "calc(var(--u) * 16)" }}>
            {WORKING_TAGS.map((tag, i) => (
              <span key={tag} className={`${styles.floater} ${styles.mono}`} style={{ top: `${30 + i * 20}%`, animationDelay: `${i * 0.9}s` }} aria-hidden>
                {tag}
              </span>
            ))}
          </div>
        )}
        {seo && (
          <div className={styles.chipStack} style={{ position: "static" }}>
            {[
              { k: "robots", text: `robots.txt ${seo.robots ? "found" : "missing"}`, tone: seo.robots ? "good" : "warn" },
              { k: "sitemap", text: `sitemap.xml ${seo.sitemap ? "found" : "missing"}`, tone: seo.sitemap ? "good" : "warn" },
              seo.noindex
                ? { k: "noindex", text: "noindex: hidden from search", tone: "bad" }
                : { k: "noindex", text: "noindex not set", tone: "good" },
              ...(seo.aiBlocked.length ? [{ k: "ai", text: `AI crawlers blocked: ${seo.aiBlocked.join(", ")}`, tone: "warn" }] : []),
            ].map((s, i) => (
              <motion.div
                key={s.k}
                className={`${styles.chip} ${styles.mono}`}
                data-tone={s.tone}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, ease: "easeOut", delay: i * 0.12 }}
              >
                {s.text}
              </motion.div>
            ))}
          </div>
        )}
      </div>

      <div className={styles.chipStack} style={{ left: "calc(var(--u) * 6)", right: "calc(var(--u) * 6)", bottom: "calc(var(--u) * 4)" }}>
        <AnimatePresence initial={false}>
          {visibleFindings.map((f, i) => (
            <motion.div
              key={`${f.area}-${f.title}`}
              layout
              className={styles.chip}
              data-tone="lamp"
              style={{ maxWidth: "none" }}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1 - i * 0.12, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.35, ease: "easeOut" }}
            >
              <span className={styles.mono} style={{ color: "var(--accent)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                {f.area}
              </span>{" "}
              {f.title}
            </motion.div>
          ))}
        </AnimatePresence>
        {box.reviewNote && findings.length === 0 && (
          <div className={styles.chip} data-tone="warn" style={{ maxWidth: "none" }}>
            AI review unavailable this run
          </div>
        )}
      </div>

      <AnimatePresence>
        {box.stopped && (
          <motion.div
            key="frost"
            className={styles.frost}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.6, ease: "easeOut" }}
          >
            <p className={`${styles.serif}`} style={{ fontSize: "max(22px, calc(var(--u) * 5.5))", lineHeight: 1.1 }}>
              We couldn&rsquo;t get in
            </p>
            <p style={{ marginTop: "0.6em", fontSize: "max(12px, calc(var(--u) * 2.4))", color: "var(--text)" }}>{box.stopped.message}</p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Gauge({ working, speed }: { working: boolean; speed: BoxState["speed"] }) {
  const unsure = speed?.kind === "unsure";
  const lab = speed?.kind === "score" ? speed.lab : null;
  const angle = lab === null ? -90 : -90 + Math.max(0, Math.min(100, lab)) * 1.8;
  const showNeedle = working || lab !== null || unsure;

  let caption = "Testing speed";
  if (!working && speed) {
    if (unsure) caption = "No reliable result";
    else if (lab === null) caption = "No overall score";
    else caption = "Lab test · simulated phone";
  }

  return (
    <motion.div
      className={`${styles.gauge} ${styles.mono}`}
      data-grey={unsure}
      initial={{ opacity: 0, y: -6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, ease: "easeOut" }}
    >
      <div className={styles.gaugeDial}>
        <svg viewBox="0 0 100 58" aria-hidden>
          <path d="M8 52 A42 42 0 0 1 92 52" fill="none" style={{ stroke: "var(--line-strong)" }} strokeWidth="3" strokeLinecap="round" />
          {[0, 25, 50, 75, 100].map((t) => {
            const a = ((-180 + t * 1.8) * Math.PI) / 180;
            return (
              <line key={t} x1={50 + Math.cos(a) * 36} y1={52 + Math.sin(a) * 36} x2={50 + Math.cos(a) * 40} y2={52 + Math.sin(a) * 40} style={{ stroke: "var(--faint)" }} strokeWidth="1" />
            );
          })}
        </svg>
        {showNeedle &&
          (working ? (
            <div className={styles.needleRot} data-sweep="true">
              <div className={styles.needle} />
            </div>
          ) : (
            <motion.div
              className={styles.needleRot}
              initial={{ rotate: -80 }}
              animate={{ rotate: unsure || lab === null ? -90 : angle }}
              transition={{ type: "spring", stiffness: 70, damping: 6, mass: 1 }}
            >
              <div className={styles.needle} />
            </motion.div>
          ))}
      </div>
      {lab !== null && !working && (
        <div style={{ textAlign: "center", fontSize: "max(16px, calc(var(--u) * 4.4))", color: "var(--text)", lineHeight: 1.1 }}>{lab}</div>
      )}
      <div className={styles.gaugeText} style={{ textAlign: "center" }}>
        {caption}
      </div>
    </motion.div>
  );
}

function StageRail({ box }: { box: BoxState }) {
  return (
    <ol className={`${styles.rail} mt-2 grid grid-cols-6 gap-1.5`} aria-label="Audit stages">
      {STAGES.map((id) => {
        const state = box.stages[id];
        return (
          <li key={id} data-testid={`stage-${id}`} data-state={state} className="flex flex-col items-start gap-1 pt-2.5 text-[11px] sm:flex-row sm:items-center sm:gap-1.5 sm:text-xs">
            <span className={styles.mark} data-state={state} aria-hidden />
            <span style={{ color: state === "waiting" || state === "skipped" ? "var(--muted)" : "var(--text)" }}>{STAGE_LABEL[id]}</span>
            <span className="sr-only">: {STATE_TEXT[state]}</span>
          </li>
        );
      })}
    </ol>
  );
}
