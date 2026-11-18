"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Check, X } from "lucide-react";
import { fileUrl, MODE_INFO, type Job } from "@/lib/api";
import type { ScanProgress as Progress, Step } from "@/lib/scan-steps";
import { cn } from "@/lib/utils";
import TipCard from "./TipCard";

const EASE = [0.22, 1, 0.36, 1] as const;
// The browser visit uses a Pixel 7 (backend/app/browser.py); its screen fixes the preview's shape.
const PHONE = { width: 412, height: 915 };

export default function ScanProgress({ job, progress }: { job: Job; progress: Progress }) {
  const running = job.status === "queued" || job.status === "running";
  const { steps, current, screenshots } = progress;
  const latest = screenshots.at(-1) ?? null;

  return (
    <MotionConfig reducedMotion="user">
      <div className="grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1fr)_300px] lg:grid-rows-[auto_auto_1fr]">
        {running ? (
          <NowBlock job={job} steps={steps} current={current} />
        ) : (
          <h2 className="text-sm font-medium text-muted">How far the scan got</h2>
        )}
        {running && <TipCard jobId={job.id} topic={current?.topic ?? "visit"} />}
        {(latest || running) && (
          <div className="lg:col-start-2 lg:row-span-3 lg:row-start-1">
            <div className="lg:sticky lg:top-24">
              <PhonePreview jobId={job.id} shot={latest} running={running} />
            </div>
          </div>
        )}
        <StepList steps={steps} findings={progress.findings} />
      </div>
    </MotionConfig>
  );
}

function NowBlock({ job, steps, current }: { job: Job; steps: Step[]; current: Step | null }) {
  const headline =
    job.status === "queued" ? "Waiting for a free scanner. Your scan starts in a moment." : (current?.headline ?? "Putting your report together");
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
        <span className="inline-flex items-center gap-2 font-medium text-foreground">
          <span className="relative flex size-2" aria-hidden="true">
            <span className="absolute inline-flex size-full animate-live-ping rounded-full bg-accent" />
            <span className="relative inline-flex size-2 rounded-full bg-accent" />
          </span>
          Live
        </span>
        <Elapsed since={job.started_at ?? job.created_at} />
        <span className="text-faint">
          {MODE_INFO[job.mode].label} scans stop {MODE_INFO[job.mode].limit.replace("up to", "within")}
        </span>
      </div>
      <div className="mt-4 grid min-h-[4.5rem] sm:min-h-[5rem]" aria-live="polite">
        <AnimatePresence mode="wait" initial={false}>
          <motion.h2
            key={headline}
            className="col-start-1 row-start-1 text-[26px] font-semibold leading-tight tracking-[-0.025em] text-balance sm:text-[32px]"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8, transition: { duration: 0.18 } }}
            transition={{ duration: 0.45, ease: EASE }}
          >
            {headline}
          </motion.h2>
        </AnimatePresence>
      </div>
      <Segments steps={steps} />
    </div>
  );
}

function Segments({ steps }: { steps: Step[] }) {
  const done = steps.filter((s) => s.state === "done").length;
  return (
    <div className="mt-6">
      <div
        className="flex gap-1"
        role="progressbar"
        aria-label="Scan progress"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={done}
        aria-valuetext={`${done} of ${steps.length} steps done`}
      >
        {steps.map((step) => (
          <span key={step.id} className="relative h-1 flex-1 overflow-hidden rounded-full bg-border">
            <span
              className={cn(
                "absolute inset-0 origin-left rounded-full transition-transform duration-700 ease-out",
                step.state === "done" ? "scale-x-100 bg-foreground" : step.state === "active" ? "scale-x-100 bg-accent/25" : "scale-x-0",
              )}
            />
            {step.state === "active" && <span className="absolute inset-0 animate-shimmer" />}
          </span>
        ))}
      </div>
      <p className="mt-2 text-xs text-faint">
        {done} of {steps.length} steps done
      </p>
    </div>
  );
}

function StepIcon({ state }: { state: Step["state"] }) {
  return (
    <span className="relative z-10 flex size-5 shrink-0 items-center justify-center rounded-full bg-background">
      {state === "pending" && <span className="size-2 rounded-full bg-border-strong" />}
      {state === "active" && <span className="size-5 animate-spin rounded-full border-2 border-accent/20 border-t-accent" />}
      {state === "done" && (
        <motion.span
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: "spring", stiffness: 500, damping: 28 }}
          className="flex size-5 items-center justify-center rounded-full bg-foreground text-background"
        >
          <Check size={12} strokeWidth={3} aria-hidden="true" />
        </motion.span>
      )}
      {state === "stopped" && (
        <span className="flex size-5 items-center justify-center rounded-full bg-warn-soft text-warn">
          <X size={12} strokeWidth={3} aria-hidden="true" />
        </span>
      )}
    </span>
  );
}

const STATE_TEXT: Record<Step["state"], string> = {
  pending: "Not started",
  active: "In progress",
  done: "Done",
  stopped: "Stopped here",
};

function StepList({ steps, findings }: { steps: Step[]; findings: Progress["findings"] }) {
  return (
    <ol data-testid="scan-steps" className="relative lg:col-start-1">
      {steps.map((step, i) => (
        <li key={step.id} data-step={step.id} data-state={step.state} className="relative flex gap-4 pb-6 last:pb-0">
          {i < steps.length - 1 && (
            <span
              aria-hidden="true"
              className={cn(
                "absolute left-[9.5px] top-6 bottom-1 w-px transition-colors duration-500",
                step.state === "done" ? "bg-foreground/40" : "bg-border",
              )}
            />
          )}
          <StepIcon state={step.state} />
          <div className="min-w-0 flex-1 -mt-px">
            <p
              className={cn(
                "text-[15px] leading-5 transition-colors duration-300",
                step.state === "pending" ? "text-faint" : "font-medium text-foreground",
              )}
            >
              {step.label}
              <span className="sr-only">: {STATE_TEXT[step.state]}</span>
            </p>
            <AnimatePresence initial={false}>
              {(step.detail || step.state === "stopped") && (
                <motion.p
                  key={step.detail ?? "stopped"}
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  transition={{ duration: 0.35, ease: EASE }}
                  className={cn("text-sm text-muted", step.state === "stopped" && "text-warn")}
                >
                  <span className="block pt-1">{step.detail ?? "The scan stopped here"}</span>
                </motion.p>
              )}
            </AnimatePresence>
            {step.id === "review" && findings.length > 0 && (
              <ul data-testid="live-findings" className="mt-2 space-y-1.5" aria-live="polite">
                <AnimatePresence initial={false}>
                  {findings.slice(-3).map((f) => (
                    <motion.li
                      key={f.title}
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.35, ease: EASE }}
                      className="rounded-lg border border-border bg-surface px-3 py-2 text-[13px] leading-snug"
                    >
                      <span className="text-muted">{f.area} · </span>
                      {f.title}
                    </motion.li>
                  ))}
                </AnimatePresence>
              </ul>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

function PhonePreview({ jobId, shot, running }: { jobId: string; shot: Progress["screenshots"][number] | null; running: boolean }) {
  return (
    <figure className="mx-auto w-[200px] sm:w-[240px]" data-testid="live-preview">
      <div className="rounded-[34px] border border-border-strong bg-surface p-[7px] shadow-card">
        <div
          className="relative overflow-hidden rounded-[27px] bg-subtle"
          style={{ aspectRatio: `${PHONE.width} / ${PHONE.height}` }}
        >
          <AnimatePresence initial={false}>
            {shot ? (
              <motion.div
                key={shot.top}
                className="absolute inset-0"
                initial={{ opacity: 0, scale: 1.04 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.7, ease: EASE }}
              >
                <Image
                  unoptimized
                  src={fileUrl(jobId, shot.top)}
                  alt={`What a phone visitor sees first on ${shot.url}`}
                  fill
                  sizes="232px"
                  className="object-cover object-top"
                />
              </motion.div>
            ) : (
              <Wireframe key="wireframe" />
            )}
          </AnimatePresence>
          {running && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
              <div className="absolute inset-x-0 h-1/3 animate-scan-sweep bg-gradient-to-b from-transparent via-accent/10 to-accent/25">
                <div className="absolute inset-x-0 bottom-0 h-px bg-accent/70" />
              </div>
            </div>
          )}
        </div>
      </div>
      <figcaption className="mt-3 text-center text-xs text-muted text-balance">
        {shot ? `${pathLabel(shot.url)} on a phone, captured during this scan` : "Opening your site on a phone-sized screen"}
      </figcaption>
    </figure>
  );
}

function pathLabel(url: string): string {
  try {
    const { pathname } = new URL(url);
    return pathname === "/" ? "Your homepage" : pathname;
  } catch {
    return "Your page";
  }
}

function Wireframe() {
  const bar = "rounded-md bg-border animate-shimmer";
  return (
    <motion.div className="absolute inset-0 flex flex-col gap-3 p-4" exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
      <div className="flex items-center justify-between">
        <div className={cn(bar, "h-3 w-16")} />
        <div className={cn(bar, "h-3 w-5")} />
      </div>
      <div className={cn(bar, "mt-6 h-5 w-4/5")} />
      <div className={cn(bar, "h-5 w-3/5")} />
      <div className={cn(bar, "mt-2 h-2.5 w-full")} />
      <div className={cn(bar, "h-2.5 w-11/12")} />
      <div className={cn(bar, "h-2.5 w-2/3")} />
      <div className={cn(bar, "mt-3 h-8 w-28 rounded-lg")} />
      <div className={cn(bar, "mt-4 flex-1 rounded-xl")} />
    </motion.div>
  );
}

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  if (now === null) return <span className="font-mono tabular-nums">0:00</span>;
  const seconds = Math.max(0, Math.round((now - Date.parse(since)) / 1000));
  return (
    <span className="font-mono tabular-nums" aria-label={`${seconds} seconds elapsed`}>
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>
  );
}
