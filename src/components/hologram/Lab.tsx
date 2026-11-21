"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { getScan, type Job } from "@/lib/api";
import { host } from "../preview/box-state";
import { themeVars } from "../preview/theme";
import type { View } from "./Hud";
import { Layers } from "./Layers";
import { Projection } from "./Projection";
import { buildScene } from "./scene-data";
import styles from "./hologram.module.css";

/** Two hologram directions side by side on a real, finished scan: /preview/lab?scan=<id>&v=projection|layers */
export function Lab() {
  const params = useSearchParams();
  const scan = params.get("scan");
  const variant: View = params.get("v") === "layers" ? "layers" : "projection";
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!scan) return;
    let live = true;
    getScan(scan)
      .then((j) => live && setJob(j))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [scan]);

  const data = useMemo(() => (job ? buildScene(job) : null), [job]);
  const link = (v: string) => `/preview/lab?scan=${scan ?? ""}&v=${v}`;
  const router = useRouter();
  const chrome = { host: job ? host(job.url) : "", now: null, view: variant, onView: (v: View) => router.replace(link(v)) };

  return (
    <div className="min-h-screen bg-[var(--sunk)]" style={themeVars as React.CSSProperties}>
      <nav className={styles.bar}>
        <strong>Hologram previews</strong>
        <span>{scan ? `scan ${scan.slice(0, 8)}` : "add ?scan=<id>"}</span>
      </nav>
      {error && <p className="p-8 text-[var(--bad)]">Could not load the scan: {error}</p>}
      {!scan && <p className="p-8 text-[var(--muted)]">Open this page with ?scan=&lt;a finished scan id&gt;</p>}
      {job && data && (
        <div className={styles.labStage}>
          {variant === "projection" ? <Projection data={data} jobId={job.id} chrome={chrome} /> : <Layers data={data} jobId={job.id} chrome={chrome} />}
        </div>
      )}
    </div>
  );
}
