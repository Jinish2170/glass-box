"use client";

import { AnimatePresence, motion } from "motion/react";
import { STAGE_LABEL } from "./GlassBox";
import type { Line, StageId } from "./box-state";
import styles from "./preview.module.css";

const TIPS: Record<StageId, string> = {
  arrive: "Every redirect before your page loads is a short wait for every visitor. One hop is fine; chains add up.",
  look: "The first phone screen is the part every visitor sees. If it does not say what you do, many will not scroll to find out.",
  links: "A broken link on a homepage is a dead end for a customer who was ready to act.",
  seo: "A sitemap is the list of pages you hand to search engines, so nothing important is left for them to stumble on.",
  speed: "A lab score comes from one simulated visit. Real-visitor data, when Google has it, shows what your customers actually experience.",
  review: "Every finding has to point at evidence we collected. If we cannot show it, we do not say it.",
};

function stamp(at: string, start: string): string {
  const s = Math.max(0, Math.round((Date.parse(at) - Date.parse(start)) / 1000));
  return `+${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Timestamped log, newest first. */
export function LogList({ lines, startAt }: { lines: Line[]; startAt: string }) {
  return (
    <ol className={`${styles.mono} space-y-1.5 text-xs leading-relaxed`}>
      {[...lines].reverse().map((line) => (
        <motion.li
          key={line.seq}
          className="flex gap-3"
          initial={{ opacity: 0, x: -6 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.25, ease: "easeOut" }}
        >
          <span className="shrink-0 text-[var(--muted)]">{stamp(line.at, startAt)}</span>
          <span className={styles.tone} data-tone={line.tone === "neutral" ? "neutral" : line.tone} style={line.tone === "neutral" ? { color: "var(--muted)" } : undefined}>
            {line.text}
          </span>
        </motion.li>
      ))}
    </ol>
  );
}

export function Narration({ lines, startAt, stage }: { lines: Line[]; startAt: string; stage: StageId | null }) {
  const newest = lines.at(-1);
  const earlier = lines.slice(0, -1);

  return (
    <div className="flex flex-col gap-8">
      <div>
        <p className={`${styles.mono} mb-3 text-[11px] uppercase tracking-[0.16em] text-[var(--accent)]`}>Now</p>
        <div aria-live="polite" data-testid="narration-now" className="min-h-[7.5rem]">
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={newest?.seq ?? "none"}
              className={`${styles.serif} text-[1.75rem] leading-[1.15] sm:text-[2.1rem]`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.12 } }}
              transition={{ duration: 0.4, ease: "easeOut" }}
            >
              {newest?.text ?? "Connecting to the box…"}
            </motion.p>
          </AnimatePresence>
        </div>
      </div>

      {earlier.length > 0 && (
        <div className="max-h-56 overflow-y-auto pr-2">
          <LogList lines={earlier} startAt={startAt} />
        </div>
      )}

      <AnimatePresence mode="wait">
        {stage && (
          <motion.aside
            key={stage}
            className={`${styles.tip} bg-[var(--raised)] px-4 py-3`}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.15 } }}
            transition={{ duration: 0.35, ease: "easeOut" }}
          >
            <p className={`${styles.mono} mb-1 text-[11px] uppercase tracking-[0.14em] text-[var(--muted)]`}>
              Why we check · {STAGE_LABEL[stage]}
            </p>
            <p className="text-sm leading-relaxed text-[var(--text)]">{TIPS[stage]}</p>
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
}
