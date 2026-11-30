"use client";

import { useState } from "react";
import Link from "next/link";
import { motion } from "motion/react";
import type { IncompleteResult, Job, StoppedResult } from "@/lib/api";
import { LogList } from "./Narration";
import type { BoxState, Tone } from "./box-state";
import styles from "./preview.module.css";

// The backend result carries more than api.ts types; declared here so the preview does not touch api.ts.
interface Finding {
  area: string;
  title: string;
  evidence: { ref: string; value: unknown };
  impact: string;
  fix: string;
}
type FullResult = IncompleteResult & { findings?: Finding[]; agent?: { stop_reason?: string } };

const LINK_LABELS: [string, string][] = [
  ["ok", "work"],
  ["broken", "broken"],
  ["server_error", "server error"],
  ["domain_not_found", "address not found"],
  ["tls_error", "security certificate error"],
  ["unsafe_url", "unsafe address"],
  ["blocked", "couldn't tell"],
];

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const scoreTone = (n: number): Tone => (n >= 90 ? "good" : n >= 50 ? "warn" : "bad");
const ratingTone = (r: string | null): Tone => (!r ? "neutral" : /good|fast/i.test(r) ? "good" : /poor|slow/i.test(r) ? "bad" : "warn");

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-[var(--line)] py-7">
      <h2 className={`${styles.mono} mb-4 text-[11px] uppercase tracking-[0.16em] text-[var(--muted)]`}>{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, value, tone = "neutral" }: { label: string; value: React.ReactNode; tone?: Tone }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-[var(--line)] py-2.5 last:border-b-0 sm:flex-row sm:items-baseline sm:gap-6">
      <dt className="text-sm text-[var(--muted)] sm:w-48 sm:shrink-0">{label}</dt>
      <dd className={`${styles.tone} text-sm break-words`} data-tone={tone}>
        {value}
      </dd>
    </div>
  );
}

/** Copies this report's address, so it can be sent to someone (it stays valid while the demo server keeps the scan). */
function CopyLink({ jobId }: { jobId: string }) {
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/?scan=${encodeURIComponent(jobId)}`);
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }
  return (
    <button type="button" onClick={copy} data-testid="copy-report-link" className={buttonClass}>
      {copied === "done" ? "Link copied" : copied === "failed" ? "Copy failed: use the address bar" : "Copy link to this report"}
    </button>
  );
}

function Actions({ children }: { children: React.ReactNode }) {
  return <div className="mt-6 flex flex-wrap gap-3">{children}</div>;
}

const buttonClass =
  "inline-flex items-center border border-[var(--text)] bg-[var(--text)] px-5 py-2.5 text-sm font-medium text-[var(--bg)] transition-colors hover:bg-white";
const ghostClass =
  "inline-flex items-center border border-[var(--line)] px-5 py-2.5 text-sm text-[var(--text)] transition-colors hover:border-[var(--muted)]";

export function Results({ job, box }: { job: Job; box: BoxState }) {
  const result = job.result;
  const log = (
    <details className={`${styles.details} border-t border-[var(--line)] py-5`}>
      <summary className="text-sm text-[var(--muted)]">Full log</summary>
      <div className="mt-4 max-h-80 overflow-y-auto">
        <LogList lines={box.lines} startAt={job.events[0]?.at ?? job.created_at} />
      </div>
    </details>
  );

  return (
    <motion.div
      data-testid="results"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: "easeOut" }}
    >
      {job.status === "failed" || !result ? (
        <Failed job={job} />
      ) : result.outcome === "stopped" ? (
        <Stopped result={result} />
      ) : (
        <Complete jobId={job.id} result={result as FullResult} />
      )}
      {log}
    </motion.div>
  );
}

function Failed({ job }: { job: Job }) {
  return (
    <div className="pb-6">
      <h2 className={`${styles.serif} text-4xl leading-tight`}>The scan didn&rsquo;t finish</h2>
      <p className="mt-3 max-w-prose text-[var(--muted)]">{job.error ?? "Something went wrong on our side before the scan could finish. Nothing was found, and nothing is claimed."}</p>
      <Actions>
        <Link href="/" className={buttonClass}>Try another address</Link>
      </Actions>
    </div>
  );
}

function Stopped({ result }: { result: StoppedResult }) {
  const hops = result.evidence.hops ?? [];
  return (
    <div data-testid="results-stopped" className="pb-6">
      <h2 className={`${styles.serif} text-4xl leading-tight`}>We couldn&rsquo;t get in</h2>
      <p className="mt-3 max-w-prose">{result.message}</p>
      <p className={`${styles.mono} mt-2 text-xs text-[var(--muted)]`}>reason: {result.reason}</p>
      {hops.length > 0 && (
        <table className={`${styles.mono} mt-6 w-full text-xs`}>
          <caption className="sr-only">Door log</caption>
          <thead className="text-left text-[var(--muted)]">
            <tr>
              <th className="py-1 pr-4 font-normal">Code</th>
              <th className="py-1 pr-4 font-normal">Address</th>
              <th className="py-1 text-right font-normal">Time</th>
            </tr>
          </thead>
          <tbody>
            {hops.map((h, i) => (
              <tr key={i} className="border-t border-[var(--line)]">
                <td className="py-1.5 pr-4">{h.status}</td>
                <td className="break-all py-1.5 pr-4">{h.url}</td>
                <td className="py-1.5 text-right whitespace-nowrap">{h.elapsed_ms} ms</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Actions>
        <Link href="/" className={buttonClass}>Try another address</Link>
      </Actions>
    </div>
  );
}

function Complete({ jobId, result }: { jobId: string; result: FullResult }) {
  const { seo, speed, links } = result;
  const p = seo.page;
  const findings = result.findings ?? [];
  const noReview = result.agent?.stop_reason === "model_unavailable";
  // Only a gap this big matters: a page whose text arrives with scripts is invisible to crawlers that do not run them.
  const { in_browser: seen, raw_html: raw } = result.words;
  const scriptOnly = seen > raw * 2;

  return (
    <div>
      <h2 className={`${styles.serif} pb-6 text-4xl leading-tight`}>What we found</h2>

      <Section title="Key facts">
        <dl>
          <Row label="Final address" value={<span className={styles.mono}>{result.final_url}</span>} />
          <Row label="Server answer" value={<span className={styles.mono}>HTTP {result.status}</span>} tone={result.status < 400 ? "good" : "bad"} />
          <Row label="Redirects" value={result.hops.length > 1 ? result.hops.length - 1 : "None"} />
          <Row label="Page title" value={p.title || "No title found"} tone={p.title ? "neutral" : "bad"} />
          <Row
            label="Text search engines can read"
            tone={scriptOnly ? "warn" : "good"}
            value={
              scriptOnly
                ? `Only ${raw.toLocaleString("en-US")} of the ${seen.toLocaleString("en-US")} words a visitor sees`
                : `About ${raw.toLocaleString("en-US")} words, in the page itself`
            }
          />
        </dl>
        {scriptOnly && (
          <p className="mt-3 max-w-prose text-sm text-[var(--muted)]">
            Most of these words appear only once the page runs in a browser. Tools that read just the raw HTML, like some search
            crawlers, see far less.
          </p>
        )}
      </Section>

      <Section title="Links">
        <p className="text-sm">
          We followed <span className={styles.mono}>{links.checked}</span> {links.checked === 1 ? "link" : "links"} from your homepage.
        </p>
        <ul className={`${styles.mono} mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs`}>
          {LINK_LABELS.filter(([k]) => links.counts[k] !== undefined).map(([k, label]) => (
            <li key={k} className={styles.tone} data-tone={k === "ok" ? "good" : links.counts[k] > 0 ? "warn" : "neutral"}>
              {links.counts[k]} {label}
            </li>
          ))}
        </ul>
        {links.problems.length > 0 && (
          <ul className="mt-4 space-y-2">
            {links.problems.slice(0, 5).map((l) => (
              <li key={l.url} className="text-sm">
                <span className={`${styles.mono} break-all text-xs`}>{l.url}</span>
                <span className="text-[var(--warn)]"> · {l.result.replace(/_/g, " ")}{l.status ? ` (${l.status})` : ""}</span>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Search engines">
        <dl>
          <Row label="robots.txt" value={seo.robots_txt.found ? "Found" : "Missing"} tone={seo.robots_txt.found ? "good" : "warn"} />
          <Row
            label="Sitemap"
            value={seo.sitemap.found ? `Found, ${seo.sitemap.entries}${seo.sitemap.entries_cut ? "+" : ""} entries` : "Missing"}
            tone={seo.sitemap.found ? "good" : "warn"}
          />
          <Row
            label="Indexing"
            value={seo.indexing.noindex ? "Tells search engines not to list this page (noindex)" : seo.indexing.canonical_points_elsewhere ? "Points search engines to a different address (canonical)" : "Open to search engines"}
            tone={seo.indexing.noindex ? "bad" : seo.indexing.canonical_points_elsewhere ? "warn" : "good"}
          />
          <Row label="Title length" value={p.title_length ? `${p.title_length} characters` : "No title"} tone={p.title_length ? "good" : "bad"} />
          <Row
            label="Meta description"
            value={p.meta_description ? `Present, ${p.meta_description_length} characters` : "Missing"}
            tone={p.meta_description ? "good" : "warn"}
          />
          <Row label="Visible main headings (h1)" value={p.h1_visible_count} tone={p.h1_visible_count === 1 ? "good" : "warn"} />
          <Row label="Mobile viewport tag" value={p.mobile_viewport_tag ? "Present" : "Missing"} tone={p.mobile_viewport_tag ? "good" : "bad"} />
          <Row label="Structured data" value={p.structured_data_types.length ? p.structured_data_types.join(", ") : "None found"} />
          <Row
            label="Images missing alt text"
            value={`${p.images_missing_alt} of ${p.images_total}`}
            tone={p.images_missing_alt === 0 ? "good" : "warn"}
          />
        </dl>
      </Section>

      <Section title="Speed">
        {speed.status === "checked" ? (
          <>
            {speed.lab?.performance_score != null ? (
              <div className="flex items-baseline gap-4">
                <span className={`${styles.serif} ${styles.tone} text-6xl leading-none`} data-tone={scoreTone(speed.lab.performance_score)}>
                  {speed.lab.performance_score}
                </span>
                <span className="max-w-xs text-sm text-[var(--muted)]">Lab test (simulated phone, slow 4G), not real visitors</span>
              </div>
            ) : (
              <p className="text-sm">No overall score from the lab test.</p>
            )}
            {speed.lab && (
              <dl className={`${styles.mono} mt-4`}>
                {([["LCP", "lcp_ms"], ["FCP", "fcp_ms"], ["TBT", "tbt_ms"], ["CLS", "cls"], ["Speed index", "speed_index_ms"]] as const).map(([label, key]) => {
                  const v = speed.lab?.metrics[key];
                  if (v == null) return null;
                  return <Row key={key} label={label} value={key === "cls" ? v.toFixed(2) : key === "tbt_ms" ? `${Math.round(v)} ms` : secs(v)} />;
                })}
              </dl>
            )}
            <h3 className="mt-6 mb-2 text-sm font-medium">Real visitors (Google)</h3>
            {speed.field?.scope ? (
              <dl className={styles.mono}>
                {Object.entries(speed.field.metrics).map(([key, m]) => (
                  <Row
                    key={key}
                    label={key.replace("_ms", "").toUpperCase()}
                    value={`${key === "cls" ? m.p75.toFixed(2) : key === "inp_ms" ? `${Math.round(m.p75)} ms` : secs(m.p75)}${m.rating ? ` · ${m.rating.replace(/_/g, " ").toLowerCase()}` : ""}`}
                    tone={ratingTone(m.rating)}
                  />
                ))}
              </dl>
            ) : (
              <p className="text-sm text-[var(--muted)]">No real-visitor data for this run.{speed.note ? ` ${speed.note}` : ""}</p>
            )}
          </>
        ) : (
          <p className="max-w-prose text-sm">
            We make no speed claim for this site.{" "}
            <span className="text-[var(--muted)]">{speed.reason ? `Reason: ${speed.reason}.` : "The speed test did not give a result we can stand behind."}</span>
          </p>
        )}
        <a
          href={speed.verify_link}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="speed-verify-link"
          className="mt-4 inline-block text-sm text-[var(--accent)] underline underline-offset-4"
        >
          Check it yourself on PageSpeed Insights
        </a>
      </Section>

      <Section title="AI findings">
        {findings.length > 0 ? (
          <ul className="space-y-6">
            {findings.map((f, i) => (
              <li key={i}>
                <p className={`${styles.mono} text-[11px] uppercase tracking-[0.14em] text-[var(--accent)]`}>{f.area}</p>
                <h3 className={`${styles.serif} mt-1 text-2xl leading-snug`}>{f.title}</h3>
                <p className="mt-2 max-w-prose text-sm">{f.impact}</p>
                <p className="mt-1 max-w-prose text-sm text-[var(--muted)]">What to do: {f.fix}</p>
                <p className={`${styles.mono} mt-2 text-xs text-[var(--muted)]`}>
                  evidence: {f.evidence.ref}
                  {typeof f.evidence.value === "string" || typeof f.evidence.value === "number" ? ` = ${f.evidence.value}` : ""}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="max-w-prose text-sm text-[var(--muted)]">
            {noReview ? "The AI review did not run this time, so there are no written findings. The facts above are all measured." : "The AI review ran and found nothing to report this time."}
          </p>
        )}
      </Section>

      <div className="border-t border-[var(--line)] pt-6 pb-4">
        <Actions>
          <CopyLink jobId={jobId} />
          <Link href="/" className={ghostClass}>Scan another site</Link>
        </Actions>
      </div>
    </div>
  );
}
