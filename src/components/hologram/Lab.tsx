"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { getScan, type Job } from "@/lib/api";
import { host } from "../preview/box-state";
import { Layers } from "./Layers";
import { Projection } from "./Projection";
import { buildScene } from "./scene-data";
import styles from "./hologram.module.css";

const VARIANTS = [
  ["projection", "Projection stage"],
  ["layers", "Exploded layers"],
] as const;

/** Two hologram directions side by side on a real, finished scan: /preview/lab?scan=<id>&v=projection|layers */
export function Lab() {
  const params = useSearchParams();
  const scan = params.get("scan");
  const variant = params.get("v") === "layers" ? "layers" : "projection";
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

  return (
    <div className="min-h-screen bg-[#02060b]">
      <nav className={styles.bar}>
        <strong style={{ color: "#4fe3ff", letterSpacing: "0.22em" }}>Hologram previews</strong>
        {VARIANTS.map(([id, label]) => (
          <Link key={id} href={link(id)} aria-current={variant === id ? "page" : undefined}>
            {label}
          </Link>
        ))}
        <span>{scan ? `scan ${scan.slice(0, 8)}` : "add ?scan=<id>"}</span>
      </nav>
      {error && <p className="p-8 text-[#ff6678]">Could not load the scan: {error}</p>}
      {!scan && <p className="p-8 text-[#5ab8cf]">Open this page with ?scan=&lt;a finished scan id&gt;</p>}
      {job && data && variant === "projection" && <Projection data={data} jobId={job.id} host={host(job.url)} />}
      {job && data && variant === "layers" && <Layers data={data} jobId={job.id} host={host(job.url)} />}
    </div>
  );
}
