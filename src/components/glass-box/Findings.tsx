"use client";

import Image from "next/image";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { FINDING_AREAS, fileUrl, type Finding, type FindingArea, type IncompleteResult, type PageVisit } from "@/lib/api";
import { cn } from "@/lib/utils";
import { formatMs, Verify } from "./Report";

const AREA_TITLES: Record<FindingArea, string> = {
  Clarity: "Is it clear what you do?",
  Offer: "What you're offering",
  Conversion: "Turning visitors into enquiries",
  Trust: "Reasons to trust you",
  Experience: "How it feels to use",
  Findability: "Being found on Google",
};

// Evidence paths (agent.py) -> plain words. First match wins; the fallback humanizes the last segment.
const REF_LABELS: [RegExp, string][] = [
  [/lab\.metrics\.lcp_ms$/, "Main content shown (lab test)"],
  [/lab\.metrics\.fcp_ms$/, "First content shown (lab test)"],
  [/lab\.metrics\.tbt_ms$/, "Time the page was frozen (lab test)"],
  [/lab\.metrics\.cls$/, "Layout shift (lab test)"],
  [/lab\.metrics\.speed_index_ms$/, "Speed index (lab test)"],
  [/lab\.performance_score$/, "Lab speed score"],
  [/^speed\.field/, "Real-visitor speed (Google)"],
  [/facts\.forms/, "Forms on the page"],
  [/facts\.buttons/, "Buttons on the page"],
  [/facts\.headings/, "Heading on the page"],
  [/facts\.links/, "Links on the page"],
  [/facts\.images/, "Images on the page"],
  [/facts\.structured_data_types/, "Structured data (schema.org)"],
  [/facts\.title$/, "Page title"],
  [/facts\.meta/, "Page description tag"],
  [/facts\.word_count$/, "Words on the page"],
  [/facts\.text/, "Text on the page"],
  [/facts\.og/, "Social sharing tags"],
  [/contact\.phone_links/, "Tap-to-call links"],
  [/contact\.email_links/, "Email links"],
  [/^seo\.sitemap/, "Sitemap check"],
  [/^seo\.robots_txt/, "robots.txt"],
  [/^seo\.indexing/, "Search indexing settings"],
  [/^seo\.page/, "Search basics"],
  [/^links\.problems/, "Links that don't work"],
  [/^links/, "Link check"],
];

function refLabel(ref: string): string {
  const known = REF_LABELS.find(([pattern]) => pattern.test(ref));
  if (known) return known[1];
  const last = ref.split(".").filter((part) => !/^\d+$/.test(part)).at(-1) ?? ref;
  const words = last.replace(/_ms$/, "").replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function formatValue(ref: string, value: unknown): string {
  if (value === null || value === undefined) return "Nothing found";
  if (typeof value === "number") return /_ms$/.test(ref) ? formatMs(value) : value.toLocaleString("en-US");
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "string") return value ? `“${value}”` : "Empty";
  if (Array.isArray(value)) {
    if (value.length === 0) return "None found";
    const items = value.slice(0, 6).map((item) => (typeof item === "object" && item ? describe(item) : String(item)));
    return items.join(" · ") + (value.length > 6 ? ` · and ${value.length - 6} more` : "");
  }
  return describe(value as object);
}

// A readable line for one object: prefer what a person would recognise (text, title, url), else key: value pairs.
function describe(item: object): string {
  const record = item as Record<string, unknown>;
  for (const key of ["text", "title", "label", "url", "href"]) if (typeof record[key] === "string" && record[key]) return String(record[key]);
  return Object.entries(record)
    .filter(([, v]) => v === null || typeof v !== "object")
    .slice(0, 4)
    .map(([k, v]) => `${k.replaceAll("_", " ")}: ${v === null ? "none" : String(v)}`)
    .join(", ");
}

interface Source {
  page: { label: string; visit: PageVisit } | null;
  verify: string | null;
}

function sourceOf(finding: Finding, result: IncompleteResult): Source {
  const root = finding.evidence.ref.split(".")[0];
  const value = finding.evidence.value as { url?: unknown } | null;
  const ownUrl = value && typeof value === "object" && typeof value.url === "string" ? value.url : null;
  if (root === "home") return { page: { label: "Homepage", visit: result.home }, verify: ownUrl ?? result.home.url };
  const entry = result.pages.find((p) => p.name === root);
  if (entry?.page) return { page: { label: `${entry.label} page`, visit: entry.page }, verify: ownUrl ?? entry.page.url };
  if (root === "speed") return { page: { label: "Homepage", visit: result.home }, verify: result.speed.verify_link };
  return { page: null, verify: ownUrl };
}

// The reviewer also records what already works; its fix then tells the owner to keep it.
const isStrength = (f: Finding) => /^keep\b/i.test(f.fix.trim());

export function Findings({ jobId, result }: { jobId: string; result: IncompleteResult }) {
  const { agent } = result;
  const issues = result.findings.filter((f) => !isStrength(f));
  const strengths = result.findings.filter(isStrength);
  const byArea = FINDING_AREAS.map((area) => [area, issues.filter((f) => f.area === area)] as const).filter(([, list]) => list.length);

  return (
    <div data-testid="findings">
      <ReviewStatus result={result} />
      {byArea.length > 0 && (
        <div className="mt-8 space-y-10">
          {byArea.map(([area, list]) => (
            <div key={area}>
              <h3 className="text-[13px] font-medium uppercase tracking-[0.08em] text-muted">
                {AREA_TITLES[area]} <span className="text-faint">· {list.length}</span>
              </h3>
              <ol className="mt-3 space-y-3">
                {list.map((finding) => (
                  <FindingCard key={`${finding.evidence.ref}|${finding.title}`} jobId={jobId} finding={finding} source={sourceOf(finding, result)} />
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
      {strengths.length > 0 && (
        <div className="mt-10">
          <h3 className="text-[13px] font-medium uppercase tracking-[0.08em] text-good">
            What&apos;s already working <span className="text-faint">· {strengths.length}</span>
          </h3>
          <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-surface">
            {strengths.map((f) => (
              <li key={`${f.evidence.ref}|${f.title}`} className="px-4 py-3 text-sm leading-relaxed sm:px-5">
                <p className="font-medium">{f.title}</p>
                <p className="mt-0.5 text-muted">{f.impact}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {agent && (
        <p className="mt-6 text-[13px] text-faint">
          Review took {agent.seconds.toFixed(0)} s and {agent.tokens.total.toLocaleString("en-US")} AI tokens.
        </p>
      )}
    </div>
  );
}

function ReviewStatus({ result }: { result: IncompleteResult }) {
  const { findings, agent } = result;
  const n = findings.length;
  const rejected = agent?.rejected_calls ?? 0;
  let text: string;
  if (!agent || (agent.stop_reason === "model_unavailable" && n === 0)) {
    text = "The AI review couldn't run this time because the AI service didn't answer. Everything else in this report was still measured, so the facts below stand on their own.";
  } else if (n === 0) {
    text = "Our AI reviewer read everything we measured and found nothing it could back up with evidence from this scan.";
  } else {
    const fixes = findings.filter((f) => !isStrength(f)).length;
    const good = n - fixes;
    text = `Our AI reviewer read everything we measured: ${fixes} thing${fixes === 1 ? "" : "s"} to fix${good ? ` and ${good} already working` : ""}. Each point had to cite a value we measured, and we checked every one before showing it.`;
    if (rejected) text += ` ${rejected} suggestion${rejected === 1 ? " was" : "s were"} left out because the proof didn't hold up.`;
  }
  const limit =
    agent && n > 0 && ["step_limit", "token_limit", "time_limit"].includes(agent.stop_reason)
      ? "The review hit its time limit for this scan size, so it may not cover everything. A bigger scan reviews more."
      : null;
  return (
    <div className="max-w-2xl space-y-2 text-[15px] leading-relaxed text-muted">
      <p>{text}</p>
      {limit && <p className="text-[13px]">{limit}</p>}
    </div>
  );
}

function FindingCard({ jobId, finding, source }: { jobId: string; finding: Finding; source: Source }) {
  const [open, setOpen] = useState(false);
  const proofId = `proof-${finding.evidence.ref.replaceAll(".", "-")}-${finding.title.length}`;
  return (
    <li className="rounded-xl border border-border bg-surface">
      <div className="p-4 sm:p-5">
        <p className="text-base font-semibold leading-snug tracking-[-0.01em]">{finding.title}</p>
        <dl className="mt-3 grid gap-3 text-sm leading-relaxed sm:grid-cols-2 sm:gap-6">
          <div>
            <dt className="text-[13px] font-medium text-muted">Why it matters</dt>
            <dd className="mt-0.5">{finding.impact}</dd>
          </div>
          <div>
            <dt className="text-[13px] font-medium text-muted">What to do</dt>
            <dd className="mt-0.5">{finding.fix}</dd>
          </div>
        </dl>
      </div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={proofId}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 border-t border-border px-4 py-2.5 text-left text-[13px] font-medium text-muted transition-colors hover:bg-subtle hover:text-foreground sm:px-5"
      >
        <span>
          Proof: {refLabel(finding.evidence.ref)}
          {source.page && <span className="font-normal"> · {source.page.label}</span>}
        </span>
        <ChevronDown size={16} aria-hidden="true" className={cn("shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div id={proofId} className="flex flex-col gap-4 border-t border-border px-4 py-4 sm:flex-row sm:px-5">
          {source.page && (
            <a
              href={fileUrl(jobId, source.page.visit.screenshots.top)}
              target="_blank"
              rel="noopener noreferrer"
              className="block w-28 shrink-0 overflow-hidden rounded-lg border border-border"
            >
              <Image
                unoptimized
                src={fileUrl(jobId, source.page.visit.screenshots.top)}
                alt={`First screen of the ${source.page.label}`}
                width={source.page.visit.device.viewport.width}
                height={source.page.visit.device.viewport.height}
                className="h-auto w-full"
              />
            </a>
          )}
          <div className="min-w-0 space-y-2 text-sm">
            <p className="text-[13px] text-muted">What we measured</p>
            <p className="wrap-anywhere font-medium">{formatValue(finding.evidence.ref, finding.evidence.value)}</p>
            {source.verify && (
              <p>
                <Verify href={source.verify}>Check it yourself</Verify>
              </p>
            )}
            <p className="font-mono text-[11px] text-faint">{finding.evidence.ref}</p>
          </div>
        </div>
      )}
    </li>
  );
}
