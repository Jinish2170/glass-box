"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { MotionConfig, motion } from "motion/react";
import { ApiError, MODE_INFO, SCAN_MODES, createScan, isFinished, type ScanMode } from "@/lib/api";
import { useScan } from "@/lib/use-scan";
import dynamic from "next/dynamic";
import { GlassBox, activeStage } from "./GlassBox";
import { use3D } from "./use3d";
import { Narration } from "./Narration";
import { Results } from "./Results";
import { Workspace } from "./Workspace";
import { deriveBox, host } from "./box-state";
import styles from "./preview.module.css";
import { themeVars } from "./theme";

export function PreviewApp() {
  const scan = useSearchParams().get("scan");
  return (
    <MotionConfig reducedMotion="user">
      <div className={styles.root} style={themeVars as React.CSSProperties}>
        <div className="mx-auto w-full max-w-[1280px] px-4 pb-16 sm:px-8">
          {scan ? <ScanScreen key={scan} id={scan} /> : <><Header /><Landing /></>}
        </div>
      </div>
    </MotionConfig>
  );
}

function Header({ siteHost }: { siteHost?: string }) {
  return (
    <header className="flex items-baseline justify-between gap-4 border-b border-[var(--line)] py-5">
      <Link href="/preview" className="flex items-baseline gap-3">
        <span className={`${styles.serif} text-2xl`}>Glass Box</span>
        <span className={`${styles.mono} border border-[var(--line)] px-1.5 py-0.5 text-[10px] uppercase tracking-widest text-[var(--muted)]`}>preview</span>
      </Link>
      {siteHost && <span className={`${styles.mono} truncate text-xs text-[var(--muted)]`}>{siteHost}</span>}
    </header>
  );
}

function Landing() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [mode, setMode] = useState<ScanMode>("quick");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const { job_id } = await createScan(url.trim(), mode);
      router.push(`/preview?scan=${encodeURIComponent(job_id)}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Try again.");
      setPending(false);
    }
  }

  return (
    <main className="grid items-center gap-10 py-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] lg:gap-16 lg:py-16">
      <div className="order-2 lg:order-1">
        <h1 className={`${styles.serif} text-[2.75rem] leading-[1.02] sm:text-6xl`}>Watch the audit happen.</h1>
        <p className="mt-5 max-w-md text-base leading-relaxed text-[var(--muted)]">
          Paste your website. Our agent visits it inside a glass box, so you can see every step it takes and every fact it collects.
        </p>
        <form onSubmit={submit} data-testid="preview-form" className="mt-8 max-w-md space-y-5">
          <div>
            <label htmlFor="preview-url" className="mb-2 block text-sm">Your website address</label>
            <input
              id="preview-url"
              data-testid="preview-url"
              type="text"
              inputMode="url"
              autoComplete="url"
              autoCapitalize="none"
              spellCheck={false}
              required
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="example.com"
              disabled={pending}
              className={`${styles.mono} w-full border border-[var(--line)] bg-[var(--raised)] px-4 py-3 text-base text-[var(--text)] placeholder:text-[var(--muted)]/60 disabled:opacity-60`}
            />
          </div>
          <fieldset>
            <legend className="mb-2 text-sm">How deep</legend>
            <div className="grid grid-cols-3 border border-[var(--line)]">
              {SCAN_MODES.map((m) => (
                <label key={m} className={`${styles.segment} block cursor-pointer`}>
                  <input type="radio" name="mode" value={m} checked={mode === m} onChange={() => setMode(m)} disabled={pending} className="sr-only" />
                  <span className="block px-3 py-2.5 text-center text-sm transition-colors">{MODE_INFO[m].label}</span>
                </label>
              ))}
            </div>
            <p className={`${styles.mono} mt-2 text-xs text-[var(--muted)]`}>
              {MODE_INFO[mode].pages} · {MODE_INFO[mode].limit}
            </p>
          </fieldset>
          {error && (
            <p role="alert" className="border-l-2 border-[var(--bad)] bg-[var(--raised)] px-3 py-2 text-sm text-[var(--bad)]">
              {error}
            </p>
          )}
          <button
            type="submit"
            data-testid="preview-submit"
            disabled={pending}
            className="w-full bg-[var(--accent)] px-6 py-3 text-base font-medium text-[var(--bg)] transition-opacity hover:opacity-90 disabled:opacity-60 sm:w-auto"
          >
            {pending ? "Opening the box…" : "Open the box"}
          </button>
        </form>
      </div>
      <div className="order-1 lg:order-2">
        <IdleBox />
      </div>
    </main>
  );
}

// The landing's scene: the emitter waiting for a page. three.js only runs in the browser.
const IdleScene = dynamic(() => import("../hologram/Idle"), { ssr: false, loading: () => null });

function IdleBox() {
  const threeD = use3D();
  if (threeD === null) return <div className="h-[460px] lg:h-[560px]" aria-hidden />;
  return threeD ? (
    <div className="h-[460px] lg:h-[560px]" data-testid="idle-hologram">
      <IdleScene />
    </div>
  ) : (
    <GlassBox live />
  );
}

function ScanScreen({ id }: { id: string }) {
  const { state, retry } = useScan(id);

  if (state.kind === "error") {
    const missing = state.error.status === 404;
    return (
      <><Header /><main className="mx-auto max-w-md py-24 text-center">
        <h1 className={`${styles.serif} text-4xl`}>{missing ? "We can't find that scan" : "Having trouble reaching the box"}</h1>
        <p role="alert" className="mt-4 text-[var(--muted)]">{state.error.message}</p>
        {missing ? (
          <Link href="/preview" className="mt-6 inline-block bg-[var(--text)] px-5 py-2.5 text-sm font-medium text-[var(--bg)]">Back to the start</Link>
        ) : (
          <>
            <p className="mt-2 text-sm text-[var(--muted)]">Retrying automatically.</p>
            <button type="button" onClick={retry} className="mt-6 bg-[var(--text)] px-5 py-2.5 text-sm font-medium text-[var(--bg)]">Retry</button>
          </>
        )}
      </main></>
    );
  }

  if (state.kind === "loading") {
    return (
      <><Header /><main className="grid gap-10 py-10 lg:grid-cols-[55fr_45fr] lg:gap-16">
        <IdleBox />
        <p role="status" className={`${styles.serif} self-center text-3xl`}>Opening the box…</p>
      </main></>
    );
  }

  const { job, reconnecting } = state;
  const box = deriveBox(job);
  const finished = isFinished(job.status);
  const siteHost = host(job.url);

  return (
    <>
    <Header siteHost={siteHost} />
    <main className="py-6 lg:py-10">
      {reconnecting && (
        <motion.p
          role="status"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="mb-6 border-l-2 border-[var(--warn)] bg-[var(--raised)] px-3 py-2 text-sm text-[var(--warn)]"
        >
          Reconnecting to the server. What you see may be a few seconds behind.
        </motion.p>
      )}
      <div className="space-y-12">
        <Workspace job={job} box={box} host={siteHost} live={!finished} />
        <div className="mx-auto min-w-0 max-w-[920px]">
          {finished ? (
            <Results job={job} box={box} />
          ) : (
            <Narration lines={box.lines} startAt={job.events[0]?.at ?? job.created_at} stage={activeStage(box)} />
          )}
        </div>
      </div>
    </main>
    </>
  );
}
