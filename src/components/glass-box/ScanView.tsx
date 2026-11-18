"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Check, Link2, Loader2, RotateCcw, WifiOff } from "lucide-react";
import { MODE_INFO, type Job, type JobEvent } from "@/lib/api";
import { scanProgress } from "@/lib/scan-steps";
import { useScan, useStartScan } from "@/lib/use-scan";
import { cn } from "@/lib/utils";
import { SiteFooter, SiteHeader, buttonClass } from "./chrome";
import { Hops, Report, StopCard } from "./Report";
import ScanProgress from "./ScanProgress";

export default function ScanView({ jobId }: { jobId: string }) {
  const { state, retry } = useScan(jobId);

  if (state.kind === "loading") {
    return (
      <Shell>
        <p className="flex items-center gap-2 py-24 text-muted" role="status">
          <Loader2 className="animate-spin" size={18} aria-hidden="true" /> Loading scan
        </p>
      </Shell>
    );
  }
  if (state.kind === "error") {
    const missing = state.error.status === 404;
    return (
      <Shell>
        <div role="alert" className="mx-auto max-w-lg py-16 sm:py-24" data-testid="load-error">
          <p className="text-sm font-medium text-muted">{missing ? "Report not found" : "Connection problem"}</p>
          <h1 className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-balance">{state.error.message}</h1>
          {!missing && <p className="mt-3 text-sm text-muted">Retrying automatically every few seconds.</p>}
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/" className={buttonClass("primary")}>
              Start a new scan
            </Link>
            {!missing && (
              <button onClick={retry} className={buttonClass("secondary")}>
                Retry now
              </button>
            )}
          </div>
        </div>
      </Shell>
    );
  }

  const { job, reconnecting } = state;
  const result = job.result;
  const progress = scanProgress(job);
  const showSteps = !(job.status === "done" && result?.outcome === "incomplete");
  return (
    <Shell actions={<CopyLinkButton />}>
      <Header job={job} />

      {reconnecting && (
        <p
          role="status"
          className="mb-8 flex flex-wrap items-center gap-2 rounded-xl border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-foreground"
          data-testid="reconnecting"
        >
          <WifiOff size={16} className="text-warn" aria-hidden="true" /> Lost connection to the server. Reconnecting.
          <button onClick={retry} className="ml-auto font-medium underline underline-offset-4">
            Retry now
          </button>
        </p>
      )}

      <div className="space-y-12">
        {job.status === "failed" && (
          <Notice testId="scan-failed" title="The scan didn't finish">
            <p>{job.error ?? "Something went wrong during the scan."}</p>
            <RescanButton job={job} />
          </Notice>
        )}

        {result?.outcome === "stopped" && <StopCard result={result} action={<RescanButton job={job} />} />}

        {showSteps && <ScanProgress job={job} progress={progress} />}

        {job.status === "done" && !result && (
          <p className="flex items-center gap-2 text-muted" role="status">
            <Loader2 className="animate-spin" size={18} aria-hidden="true" /> Loading the report
          </p>
        )}

        {result?.outcome === "incomplete" && <Report jobId={job.id} result={result} />}

        <TechnicalLog job={job} />
      </div>
    </Shell>
  );
}

function Shell({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <>
      <SiteHeader>
        {actions}
        <Link href="/" className={buttonClass("secondary", "sm")}>
          New scan
        </Link>
      </SiteHeader>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-24 pt-10 sm:px-6 sm:pt-14">{children}</main>
      <SiteFooter />
    </>
  );
}

function Notice({ title, children, testId }: { title: string; children: ReactNode; testId: string }) {
  return (
    <section role="alert" data-testid={testId} className="rounded-2xl border border-bad/25 bg-bad-soft p-5 sm:p-7">
      <h2 className="text-lg font-semibold text-bad">{title}</h2>
      <div className="mt-2 space-y-5 text-foreground">{children}</div>
    </section>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url.includes("://") ? url : `https://${url}`).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function Header({ job }: { job: Job }) {
  const result = job.result;
  const finalUrl = result?.outcome === "incomplete" ? result.final_url : null;
  return (
    <header className="mb-10 sm:mb-12">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px] text-muted">
        <StatusBadge job={job} />
        <span>{MODE_INFO[job.mode].label} scan</span>
        <span className="text-faint" aria-hidden="true">
          ·
        </span>
        <time dateTime={job.created_at}>
          {new Date(job.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
        </time>
      </div>
      <h1 className="mt-3 break-words text-[32px] font-semibold leading-tight tracking-[-0.03em] sm:text-5xl">
        {hostOf(finalUrl ?? job.url)}
      </h1>
      {finalUrl && result?.outcome === "incomplete" && (
        <div className="mt-3 space-y-2 text-sm text-muted">
          <p className="break-words">
            You asked for <span className="font-mono text-[13px] text-foreground">{job.url}</span>
            {result.hops.length > 1
              ? `. The site redirected ${result.hops.length - 1} time${result.hops.length > 2 ? "s" : ""} before landing on `
              : ". No redirects; we scanned "}
            <span className="font-mono text-[13px] text-foreground">{finalUrl}</span>
          </p>
          {result.hops.length > 1 && <Hops hops={result.hops} />}
        </div>
      )}
    </header>
  );
}

function StatusBadge({ job }: { job: Job }) {
  const [label, tone] =
    job.status === "queued"
      ? ["Waiting", "bg-subtle text-muted"]
      : job.status === "running"
        ? ["Scanning", "bg-accent-soft text-accent"]
        : job.status === "failed"
          ? ["Failed", "bg-bad-soft text-bad"]
          : job.result?.outcome === "stopped"
            ? ["Stopped early", "bg-warn-soft text-warn"]
            : ["Done", "bg-good-soft text-good"];
  return (
    <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", tone)} data-testid="status-badge">
      {label}
    </span>
  );
}

function CopyLinkButton() {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        void navigator.clipboard?.writeText(window.location.href).then(() => setCopied(true));
      }}
      className={buttonClass("ghost", "sm")}
    >
      {copied ? <Check size={14} aria-hidden="true" /> : <Link2 size={14} aria-hidden="true" />}
      <span className="hidden sm:inline">{copied ? "Link copied" : "Copy link"}</span>
      <span className="sm:hidden">{copied ? "Copied" : "Share"}</span>
    </button>
  );
}

// An address that points at a file (robots.txt, a PDF...) can't be audited; its site's homepage can.
function homepageInstead(job: Job): string | null {
  if (job.result?.outcome !== "stopped" || job.result.reason !== "not_html") return null;
  try {
    const url = new URL(job.url);
    return url.pathname === "/" && !url.search ? null : `${url.origin}/`;
  } catch {
    return null;
  }
}

function RescanButton({ job }: { job: Job }) {
  const { start, pending, error } = useStartScan();
  const homepage = homepageInstead(job);
  const mode = MODE_INFO[job.mode].label;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {homepage && (
          <button onClick={() => void start(homepage, job.mode)} disabled={pending} className={buttonClass("primary")}>
            {pending ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : null}
            Scan the homepage instead ({mode})
          </button>
        )}
        <button onClick={() => void start(job.url, job.mode)} disabled={pending} className={buttonClass(homepage ? "secondary" : "primary")}>
          {pending && !homepage ? <Loader2 className="animate-spin" size={16} aria-hidden="true" /> : <RotateCcw size={16} aria-hidden="true" />}
          Scan again ({mode})
        </button>
      </div>
      {homepage && <p className="text-sm text-muted">The homepage is {homepage}</p>}
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
    </div>
  );
}

function offset(event: JobEvent, job: Job): string {
  const seconds = Math.max(0, Math.round((Date.parse(event.at) - Date.parse(job.created_at)) / 1000));
  return `+${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function TechnicalLog({ job }: { job: Job }) {
  return (
    <details className="group rounded-xl border border-border">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm text-muted hover:text-foreground [&::-webkit-details-marker]:hidden">
        <span>
          Technical log <span className="text-faint">({job.events.length} events)</span>
        </span>
        <span className="text-xs text-faint group-open:hidden">Show</span>
        <span className="hidden text-xs text-faint group-open:inline">Hide</span>
      </summary>
      <ol className="space-y-1.5 border-t border-border px-4 py-4 font-mono text-xs" data-testid="progress-log">
        {job.events.map((event) => (
          <li key={event.seq} className="flex gap-3">
            <span className="shrink-0 tabular-nums text-faint">{offset(event, job)}</span>
            <span className={cn("min-w-0 break-words", event.type === "status" ? "text-accent" : "text-muted")}>{event.message}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
