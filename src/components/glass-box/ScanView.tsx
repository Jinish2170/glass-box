"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Check, Copy, Loader2, RotateCcw, Terminal, WifiOff, XCircle } from "lucide-react";
import { MODE_INFO, type Job, type JobEvent } from "@/lib/api";
import { useScan, useStartScan } from "@/lib/use-scan";
import { cn } from "@/lib/utils";
import { Hops, Report, StopCard } from "./Report";

export default function ScanView({ jobId }: { jobId: string }) {
  const { state, retry } = useScan(jobId);

  if (state.kind === "loading") {
    return (
      <Shell>
        <p className="flex items-center gap-2 text-slate-400">
          <Loader2 className="animate-spin" size={18} /> Loading scan…
        </p>
      </Shell>
    );
  }
  if (state.kind === "error") {
    const missing = state.error.status === 404;
    return (
      <Shell>
        <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/5 p-6 space-y-4" data-testid="load-error">
          <p className="text-slate-200">{state.error.message}</p>
          {!missing && <p className="text-sm text-slate-500">Retrying automatically every few seconds.</p>}
          <div className="flex flex-wrap gap-3">
            {!missing && (
              <button onClick={retry} className="rounded-lg bg-slate-800 px-4 py-2 text-sm text-white hover:bg-slate-700">
                Retry now
              </button>
            )}
            <Link href="/" className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-500">
              Start a new scan
            </Link>
          </div>
        </div>
      </Shell>
    );
  }

  const { job, reconnecting } = state;
  const result = job.result;
  return (
    <Shell>
      <Header job={job} />
      {reconnecting && (
        <p role="status" className="flex items-center gap-2 rounded-lg border border-yellow-500/30 bg-yellow-500/10 px-4 py-2 text-sm text-yellow-200" data-testid="reconnecting">
          <WifiOff size={16} /> Lost connection to the server. Reconnecting…
          <button onClick={retry} className="ml-auto underline">
            Retry now
          </button>
        </p>
      )}

      {job.status === "failed" && (
        <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/5 p-4 sm:p-6 space-y-3" data-testid="scan-failed">
          <h2 className="flex items-center gap-2 text-lg font-bold text-red-300">
            <XCircle size={20} /> The scan didn&apos;t finish
          </h2>
          <p className="text-slate-200">{job.error ?? "Something went wrong during the scan."}</p>
          <RescanButton job={job} />
        </div>
      )}

      {job.status === "done" && !result && (
        <p className="flex items-center gap-2 text-slate-400">
          <Loader2 className="animate-spin" size={18} /> Loading the report…
        </p>
      )}

      {result?.outcome === "stopped" && (
        <>
          <StopCard result={result} />
          <RescanButton job={job} />
        </>
      )}
      {result?.outcome === "incomplete" && <Report jobId={job.id} result={result} />}

      <ProgressLog job={job} />
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-black px-4 py-8 sm:py-12">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        <Link href="/" className="text-sm font-bold text-transparent bg-clip-text bg-gradient-to-r from-blue-400 to-purple-600">
          The Glass Box
        </Link>
        {children}
      </div>
    </main>
  );
}

function Header({ job }: { job: Job }) {
  const result = job.result;
  const finalUrl = result?.outcome === "incomplete" ? result.final_url : null;
  return (
    <header className="space-y-3 border-b border-slate-800 pb-6">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <StatusBadge job={job} />
        <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">{MODE_INFO[job.mode].label} scan</span>
        <span className="text-slate-500">Started {new Date(job.created_at).toLocaleString()}</span>
        <CopyLinkButton />
      </div>
      <h1 className="break-all text-2xl font-bold text-white sm:text-3xl">{finalUrl ?? job.url}</h1>
      {finalUrl && result?.outcome === "incomplete" && (
        <div className="space-y-1">
          <p className="text-xs text-slate-500">
            You asked for <span className="break-all text-slate-400">{job.url}</span>
            {result.hops.length > 1 ? `; the site redirected ${result.hops.length - 1} time(s):` : "; no redirects."}
          </p>
          {result.hops.length > 1 && <Hops hops={result.hops} />}
        </div>
      )}
    </header>
  );
}

function StatusBadge({ job }: { job: Job }) {
  const [label, style] =
    job.status === "queued"
      ? ["Waiting", "bg-slate-700 text-slate-200"]
      : job.status === "running"
        ? ["Scanning", "bg-blue-600/30 text-blue-200"]
        : job.status === "failed"
          ? ["Failed", "bg-red-600/30 text-red-200"]
          : job.result?.outcome === "stopped"
            ? ["Stopped early", "bg-amber-600/30 text-amber-200"]
            : ["Done", "bg-green-600/30 text-green-200"];
  return (
    <span className={cn("rounded px-2 py-0.5 font-semibold", style)} data-testid="status-badge">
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
      className="ml-auto inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-0.5 text-slate-300 hover:border-slate-500"
    >
      {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "Link copied" : "Copy share link"}
    </button>
  );
}

function RescanButton({ job }: { job: Job }) {
  const { start, pending, error } = useStartScan();
  return (
    <div className="space-y-2">
      <button
        onClick={() => void start(job.url, job.mode)}
        disabled={pending}
        className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-500 disabled:opacity-50"
      >
        {pending ? <Loader2 className="animate-spin" size={16} /> : <RotateCcw size={16} />} Scan again
      </button>
      {error && (
        <p role="alert" className="text-sm text-red-300">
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

function ProgressLog({ job }: { job: Job }) {
  const running = job.status === "queued" || job.status === "running";
  const finished = !running;
  const log = (
    <ol className="space-y-2 p-4 font-mono text-sm" data-testid="progress-log">
      {job.events.map((event) => (
        <li key={event.seq} className="flex gap-3">
          <span className="shrink-0 text-slate-600">{offset(event, job)}</span>
          <span className={cn("min-w-0 break-words", event.type === "status" ? "text-blue-300" : "text-slate-300")}>{event.message}</span>
        </li>
      ))}
      {running && (
        <li className="flex items-center gap-2 text-blue-400">
          <Loader2 className="animate-spin" size={14} /> <Elapsed since={job.started_at ?? job.created_at} /> ·{" "}
          {MODE_INFO[job.mode].label} scans stop {MODE_INFO[job.mode].limit.replace("up to", "after")}
        </li>
      )}
    </ol>
  );
  return (
    <section className="rounded-xl border border-slate-800 bg-slate-950/80">
      {finished ? (
        <details>
          <summary className="cursor-pointer px-4 py-3 text-sm text-slate-400">
            <Terminal size={14} className="mr-2 inline" /> Scan log ({job.events.length} steps)
          </summary>
          {log}
        </details>
      ) : (
        <>
          <h2 className="flex items-center gap-2 border-b border-slate-800 px-4 py-3 text-sm text-slate-400">
            <Terminal size={14} /> Live progress
          </h2>
          {log}
        </>
      )}
    </section>
  );
}

function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 1000);
    const first = setTimeout(tick, 0);
    return () => {
      clearInterval(timer);
      clearTimeout(first);
    };
  }, []);
  if (now === null) return <span>Working</span>;
  return <span>{Math.max(0, Math.round((now - Date.parse(since)) / 1000))}s elapsed</span>;
}
