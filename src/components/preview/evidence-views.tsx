"use client";

import { useState } from "react";
import { motion } from "motion/react";
import styles from "./focus.module.css";
import type { FullResult } from "./signals";

// Google's published bands for a phone lab test (web.dev Core Web Vitals and Lighthouse scoring): good up to the
// first number, needs work up to the second, poor beyond. The gauge scale ends at twice the second number.
const METRICS = {
  lcp_ms: { label: "Main content shown", good: 2500, poor: 4000, unit: "ms" },
  fcp_ms: { label: "First content shown", good: 1800, poor: 3000, unit: "ms" },
  tbt_ms: { label: "Time the page was frozen", good: 200, poor: 600, unit: "ms" },
  cls: { label: "Layout shift", good: 0.1, poor: 0.25, unit: "" },
  speed_index_ms: { label: "Speed index", good: 3400, poor: 5800, unit: "ms" },
} as const;
type MetricKey = keyof typeof METRICS;

const EASE = [0.22, 1, 0.36, 1] as const;

function fmt(value: number, unit: string): string {
  if (unit === "ms") return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`;
  return value.toFixed(value < 1 ? 2 : 1);
}

function band(key: MetricKey, value: number): "good" | "warn" | "bad" {
  const m = METRICS[key];
  return value <= m.good ? "good" : value <= m.poor ? "warn" : "bad";
}

const BAND_TEXT = { good: "Good", warn: "Needs work", bad: "Poor" } as const;

function MetricGauge({ metric, value, focus }: { metric: MetricKey; value: number; focus: boolean }) {
  const m = METRICS[metric];
  const max = m.poor * 2;
  const at = Math.min(1, value / max);
  const verdict = band(metric, value);
  return (
    <div className={styles.metric} data-focus={focus}>
      <div className={styles.metricHead}>
        <span>{m.label}</span>
        <span className={styles.readout} data-tone={verdict}>
          {fmt(value, m.unit)} <em>{BAND_TEXT[verdict]}</em>
        </span>
      </div>
      <div className={styles.track} role="img" aria-label={`${m.label} ${fmt(value, m.unit)}, ${BAND_TEXT[verdict]}`}>
        <span data-tone="good" style={{ width: `${(m.good / max) * 100}%` }} />
        <span data-tone="warn" style={{ width: `${((m.poor - m.good) / max) * 100}%` }} />
        <span data-tone="bad" style={{ flex: 1 }} />
        <motion.i className={styles.marker} initial={{ left: "0%" }} animate={{ left: `${at * 100}%` }} transition={{ duration: 0.9, ease: EASE, delay: 0.15 }} />
      </div>
      {focus && (
        <div className={styles.scale}>
          <span>0</span>
          <span style={{ left: `${(m.good / max) * 100}%` }}>{fmt(m.good, m.unit)}</span>
          <span style={{ left: `${(m.poor / max) * 100}%` }}>{fmt(m.poor, m.unit)}</span>
        </div>
      )}
    </div>
  );
}

function SpeedView({ result, focusKey }: { result: FullResult; focusKey: MetricKey | null }) {
  const lab = result.speed.lab;
  if (!lab) return <p className={styles.note}>The speed test gave no lab numbers for this page.</p>;
  const keys = (Object.keys(METRICS) as MetricKey[]).filter((k) => typeof lab.metrics?.[k] === "number");
  const ordered = focusKey ? [focusKey, ...keys.filter((k) => k !== focusKey)] : keys;
  return (
    <div className={styles.stack}>
      {lab.performance_score != null && (
        <p className={styles.bigNumber}>
          {lab.performance_score}
          <small>/100 lab score · one simulated phone visit on a slow connection</small>
        </p>
      )}
      {ordered.map((k, i) => (
        <MetricGauge key={k} metric={k} value={lab.metrics![k] as number} focus={i === 0 && focusKey !== null} />
      ))}
      <p className={styles.note}>Bands are Google&apos;s published thresholds for a phone. Lab numbers are not what real visitors see.</p>
    </div>
  );
}

interface Field {
  type: string;
  label: string;
  required: boolean;
}

function FormsView({ forms }: { forms: { fields: Field[] }[] }) {
  if (!forms.length) return <p className={styles.note}>No forms on this page.</p>;
  return (
    <div className={styles.stack}>
      {forms.map((form, i) => (
        <table key={i} className={styles.table}>
          <thead>
            <tr>
              <th>Field{forms.length > 1 ? ` · form ${i + 1}` : ""}</th>
              <th>Type</th>
              <th>Marked *</th>
              <th>Required</th>
            </tr>
          </thead>
          <tbody>
            {form.fields.map((f, j) => {
              const starred = /\*\s*$/.test(f.label);
              return (
                <tr key={j}>
                  <td>{f.label || "No label"}</td>
                  <td className={styles.mono}>{f.type}</td>
                  <td>{starred ? "Yes" : "No"}</td>
                  <td data-tone={f.required ? "good" : starred ? "bad" : undefined}>{f.required ? "Yes" : "No"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ))}
    </div>
  );
}

function LengthView({ text, min, max, what }: { text: string; min: number; max: number; what: string }) {
  const n = text.length;
  const scale = max * 1.5;
  const tone = n < min || n > max ? "warn" : "good";
  return (
    <div className={styles.stack}>
      <blockquote className={styles.quote}>{text}</blockquote>
      <div className={styles.metricHead}>
        <span>{what} length</span>
        <span className={styles.readout} data-tone={tone}>
          {n} characters <em>{tone === "good" ? "In range" : n < min ? "Short" : "Long"}</em>
        </span>
      </div>
      <div className={styles.track}>
        <span style={{ width: `${(min / scale) * 100}%` }} />
        <span data-tone="good" style={{ width: `${((max - min) / scale) * 100}%` }} />
        <span style={{ flex: 1 }} />
        <motion.i className={styles.marker} initial={{ left: "0%" }} animate={{ left: `${Math.min(1, n / scale) * 100}%` }} transition={{ duration: 0.8, ease: EASE }} />
      </div>
      <p className={styles.note}>
        The common range is {min} to {max} characters; search results cut longer text.
      </p>
    </div>
  );
}

function PlacedText({ kind, text, box, pageHeight, viewportHeight }: { kind: string; text: string; box: number[] | null; pageHeight: number; viewportHeight: number }) {
  const screens = box ? box[1] / viewportHeight : null;
  return (
    <div className={styles.stack}>
      <p className={styles.kindTag}>{kind}</p>
      <blockquote className={styles.quote}>{text || "No text"}</blockquote>
      {box && screens !== null && (
        <dl className={styles.facts}>
          <dt>Position</dt>
          <dd>
            {box[1].toLocaleString("en-US")} px from the top{screens < 1 ? ", on the first screen" : `, ${screens.toFixed(1)} screens down`}
          </dd>
          <dt>Size</dt>
          <dd>
            {box[2]} × {box[3]} px
          </dd>
          <dt>Page length</dt>
          <dd>{pageHeight.toLocaleString("en-US")} px</dd>
        </dl>
      )}
    </div>
  );
}

const LINK_TONE: Record<string, "good" | "warn" | "bad"> = { ok: "good", blocked: "warn" };

function LinksView({ result }: { result: FullResult }) {
  const [filter, setFilter] = useState<"all" | "problems">(result.links.problems.length ? "problems" : "all");
  const rows = filter === "problems" ? result.links.problems : result.links.results;
  return (
    <div className={styles.stack}>
      <div className={styles.segmented} role="group" aria-label="Show links">
        {(["problems", "all"] as const).map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f === "problems" ? `Problems · ${result.links.problems.length}` : `All checked · ${result.links.checked}`}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className={styles.note}>Every link we followed led somewhere that works.</p>
      ) : (
        <ul className={styles.linkList}>
          {rows.slice(0, 60).map((l) => (
            <li key={l.url}>
              <span className={styles.status} data-tone={LINK_TONE[l.result] ?? "bad"}>
                {l.status ?? l.result}
              </span>
              <a href={l.url} target="_blank" rel="noopener noreferrer">
                {l.url.replace(/^https?:\/\//, "")}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RobotsView({ result }: { result: FullResult }) {
  const r = result.seo.robots_txt;
  const rows = [
    ...Object.entries(r.search_crawlers_allowed).map(([bot, ok]) => ["Search", bot, ok] as const),
    ...Object.entries(r.ai_crawlers_allowed).map(([bot, ok]) => ["AI", bot, ok] as const),
  ];
  return (
    <div className={styles.stack}>
      <p className={styles.note}>{r.found ? `robots.txt answered ${r.status ?? ""}. What each crawler may read:` : "No robots.txt file, so every crawler may read everything."}</p>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Crawler</th>
            <th>Kind</th>
            <th>Can read the site</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([kind, bot, ok]) => (
            <tr key={bot}>
              <td className={styles.mono}>{bot}</td>
              <td>{kind}</td>
              <td data-tone={ok ? "good" : "bad"}>{ok ? "Yes" : "Blocked"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SitemapView({ result }: { result: FullResult }) {
  const s = result.seo.sitemap;
  return s.found ? (
    <dl className={styles.facts}>
      <dt>Address</dt>
      <dd className={styles.mono}>{s.url}</dd>
      <dt>Pages listed</dt>
      <dd>
        {s.entries.toLocaleString("en-US")}
        {s.entries_cut ? "+" : ""}
      </dd>
    </dl>
  ) : (
    <div className={styles.stack}>
      <p className={styles.note}>We looked in these places and found nothing:</p>
      <ul className={styles.linkList}>
        {s.tried.map((u) => (
          <li key={u}>
            <span className={styles.status} data-tone="bad">
              none
            </span>
            <span className={styles.mono}>{u.replace(/^https?:\/\//, "")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function HopsView({ result }: { result: FullResult }) {
  return (
    <ol className={styles.hops}>
      {result.hops.map((h, i) => (
        <li key={i}>
          <span className={styles.status} data-tone={h.status < 300 ? "good" : h.status < 400 ? "warn" : "bad"}>
            {h.status}
          </span>
          <span className={styles.mono}>{h.url.replace(/^https?:\/\//, "")}</span>
          <span className={styles.dim}>{Math.round(h.elapsed_ms)} ms</span>
        </li>
      ))}
    </ol>
  );
}

/** Any other value, as labelled facts: never a raw JSON dump in the main view. */
function FactsView({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <p className={styles.note}>Nothing was found here.</p>;
  if (typeof value !== "object") return <blockquote className={styles.quote}>{String(value)}</blockquote>;
  if (Array.isArray(value)) {
    if (!value.length) return <p className={styles.note}>None found.</p>;
    return (
      <ul className={styles.linkList}>
        {value.slice(0, 20).map((v, i) => (
          <li key={i}>{typeof v === "object" && v ? summary(v as Record<string, unknown>) : String(v)}</li>
        ))}
      </ul>
    );
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(([k, v]) => k !== "box" && (v === null || typeof v !== "object"));
  return (
    <dl className={styles.facts}>
      {entries.map(([k, v]) => (
        <div key={k} className="contents">
          <dt>{k.replaceAll("_", " ")}</dt>
          <dd>{v === null ? "none" : typeof v === "boolean" ? (v ? "Yes" : "No") : String(v)}</dd>
        </div>
      ))}
    </dl>
  );
}

function summary(v: Record<string, unknown>): string {
  for (const k of ["text", "title", "label", "url", "href"]) if (typeof v[k] === "string" && v[k]) return String(v[k]);
  return Object.entries(v)
    .filter(([k, x]) => k !== "box" && (x === null || typeof x !== "object"))
    .slice(0, 3)
    .map(([k, x]) => `${k.replaceAll("_", " ")} ${String(x)}`)
    .join(" · ");
}

export interface EvidenceContext {
  result: FullResult;
  value: unknown;
  box: number[] | null;
  pageHeight: number;
  viewportHeight: number;
}

/** The evidence a claim rests on, drawn for a business owner. `ref` is the path the claim cited, or a check's name. */
export function EvidenceView({ path, ctx }: { path: string; ctx: EvidenceContext }) {
  const { result, value } = ctx;
  if (path === "speed" || path.startsWith("speed.")) {
    const key = (Object.keys(METRICS) as MetricKey[]).find((k) => path.endsWith(k)) ?? null;
    return <SpeedView result={result} focusKey={key} />;
  }
  if (path === "links" || path.startsWith("links.")) return <LinksView result={result} />;
  if (path === "robots" || path.startsWith("seo.robots_txt")) return <RobotsView result={result} />;
  if (path === "sitemap" || path.startsWith("seo.sitemap")) return <SitemapView result={result} />;
  if (path === "server") return <HopsView result={result} />;
  if (/\.facts\.forms/.test(path)) {
    const forms = Array.isArray(value) ? value : value && typeof value === "object" && "fields" in value ? [value] : [];
    return <FormsView forms={forms as { fields: Field[] }[]} />;
  }
  if (/\.facts\.title$/.test(path) && typeof value === "string") return <LengthView text={value} min={30} max={60} what="Title" />;
  if (/meta_description$/.test(path) && typeof value === "string") return <LengthView text={value} min={70} max={160} what="Description" />;
  const item = value as { text?: string; level?: number; href?: string } | null;
  if (/\.facts\.headings\.\d+$/.test(path) && item)
    return <PlacedText kind={`Heading level ${item.level ?? ""}`} text={item.text ?? ""} box={ctx.box} pageHeight={ctx.pageHeight} viewportHeight={ctx.viewportHeight} />;
  if (/\.facts\.(links|buttons)\.\d+$/.test(path) && item)
    return (
      <PlacedText
        kind={path.includes("buttons") ? "Button" : `Link to ${item.href?.replace(/^https?:\/\//, "") ?? ""}`}
        text={item.text ?? ""}
        box={ctx.box}
        pageHeight={ctx.pageHeight}
        viewportHeight={ctx.viewportHeight}
      />
    );
  if (/screenshots\.full_height$/.test(path) && typeof value === "number")
    return (
      <dl className={styles.facts}>
        <dt>Page length</dt>
        <dd>{value.toLocaleString("en-US")} px</dd>
        <dt>Phone screens</dt>
        <dd>{(value / ctx.viewportHeight).toFixed(1)} screens to scroll from top to bottom</dd>
      </dl>
    );
  return <FactsView value={value} />;
}
