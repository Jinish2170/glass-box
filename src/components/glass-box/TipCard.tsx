"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronRight, Pause, Play } from "lucide-react";
import type { TipTopic } from "@/lib/scan-steps";
import { TIPS, TOPIC_LABELS, type Tip } from "@/lib/tips";

const TICK_MS = 250;
const TIP_BUTTON =
  "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted transition-colors hover:bg-subtle hover:text-foreground";
const MIN_DWELL_MS = 6_000; // when the scan moves on, the tip in view still gets this long before it changes
const TOPIC_ORDER: TipTopic[] = ["visit", "links", "seo", "speed", "review"];

/** Reading time: roughly a few words a second plus time to look up, kept between 9 and 16 seconds. */
function dwellMs(tip: Tip): number {
  const words = `${tip.title} ${tip.body}`.split(/\s+/).length;
  return Math.min(16_000, Math.max(9_000, 5_000 + words * 280));
}

/** The next tip nobody has seen in this scan: the current topic first, then the nearest topics after it. */
function nextTip(topic: TipTopic, seen: string[]): Tip | null {
  const start = TOPIC_ORDER.indexOf(topic);
  const topics = [...TOPIC_ORDER.slice(start), ...TOPIC_ORDER.slice(0, start).reverse()];
  for (const t of topics) {
    const tip = TIPS.find((candidate) => candidate.topic === t && !seen.includes(candidate.id));
    if (tip) return tip;
  }
  return null;
}

function loadSeen(key: string): string[] {
  try {
    const stored = JSON.parse(sessionStorage.getItem(key) ?? "[]");
    return Array.isArray(stored) ? stored.filter((id) => TIPS.some((t) => t.id === id)) : [];
  } catch {
    return [];
  }
}

/** Rotates tips for one scan. Tips already shown in this scan (even before a refresh) never come back. */
function useTipRotation(jobId: string, topic: TipTopic, paused: boolean) {
  const key = `glassbox-tips-${jobId}`;
  const [seen, setSeen] = useState<string[]>(() => {
    const stored = loadSeen(key);
    const first = nextTip(topic, stored);
    return first ? [...stored, first.id] : stored;
  });
  const [elapsed, setElapsed] = useState(0);
  const current = TIPS.find((t) => t.id === seen.at(-1)) ?? null;

  const advance = () => {
    const next = nextTip(topic, seen);
    setElapsed(0);
    if (next) setSeen([...seen, next.id]);
  };
  const advanceRef = useRef(advance);
  useEffect(() => {
    advanceRef.current = advance;
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(seen));
    } catch {
      // Storage can be full or blocked; tips still won't repeat within this page view.
    }
  }, [key, seen]);

  useEffect(() => {
    if (paused || !current) return;
    const onTopicLeft = TIPS.some((t) => t.topic === topic && !seen.includes(t.id));
    const due = current.topic !== topic && onTopicLeft ? MIN_DWELL_MS : dwellMs(current);
    if (elapsed >= due) {
      if (nextTip(topic, seen)) advanceRef.current();
      return;
    }
    const timer = setTimeout(() => {
      if (document.visibilityState === "visible") setElapsed((e) => e + TICK_MS);
    }, TICK_MS);
    return () => clearTimeout(timer);
  }, [elapsed, paused, current, topic, seen]);

  const remaining = nextTip(topic, seen) !== null;
  return { current, progress: current ? Math.min(1, elapsed / dwellMs(current)) : 0, advance, remaining };
}

export default function TipCard({ jobId, topic }: { jobId: string; topic: TipTopic }) {
  const [paused, setPaused] = useState(false);
  const { current, progress, advance, remaining } = useTipRotation(jobId, topic, paused);
  if (!current) return null;

  return (
    <section
      aria-label="Tip while you wait"
      data-testid="tip"
      data-tip-id={current.id}
      className="relative overflow-hidden rounded-2xl border border-border bg-surface shadow-card"
    >
      <div className="flex items-center justify-between gap-3 px-5 pt-4">
        <p className="min-w-0 text-xs font-medium text-muted">
          <span className="hidden sm:inline">
            While you wait <span className="text-faint">·</span>{" "}
          </span>
          <span className="text-accent">{TOPIC_LABELS[current.topic]}</span>
        </p>
        <div className="-mr-2 flex shrink-0 items-center">
          {remaining && (
            <button type="button" onClick={() => setPaused((p) => !p)} className={TIP_BUTTON}>
              {paused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
              <span className="sr-only sm:not-sr-only">{paused ? "Resume" : "Pause"}</span>
            </button>
          )}
          {remaining && (
            <button type="button" onClick={advance} className={TIP_BUTTON}>
              Next <ChevronRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <div className="grid px-5 pb-5 pt-2" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={current.id}
            className="col-start-1 row-start-1"
            initial={{ opacity: 0, y: 10, filter: "blur(4px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -6, filter: "blur(4px)", transition: { duration: 0.2 } }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
          >
            <h3 className="text-[17px] font-medium leading-snug tracking-[-0.01em] text-balance">{current.title}</h3>
            <p className="mt-1.5 text-[15px] leading-relaxed text-muted text-pretty">{current.body}</p>
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="absolute inset-x-0 bottom-0 h-0.5 bg-border" aria-hidden="true">
        <div
          className="h-full origin-left bg-accent/60 transition-transform duration-300 ease-linear"
          style={{ transform: `scaleX(${progress})` }}
        />
      </div>
    </section>
  );
}
