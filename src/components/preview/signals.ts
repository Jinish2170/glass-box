import type { IncompleteResult, Job } from "@/lib/api";
import type { BoxState, Tone } from "./box-state";

// Every clickable signal in the box, and the proof behind it. While a scan runs, signals come from the event
// stream and carry no proof yet; once it finishes they are rebuilt from the result, which holds the evidence.
// Ids stay the same across that switch (finding-N is the Nth recorded finding in both), so open panels survive it.

export interface Finding {
  area: string;
  title: string;
  evidence: { ref: string; value: unknown };
  impact: string;
  fix: string;
}

// The backend result carries more than api.ts types; declared here so the preview does not touch api.ts.
export type FullResult = IncompleteResult & { findings?: Finding[]; agent?: { stop_reason?: string } };

export type SignalKind = "finding" | "server" | "links" | "robots" | "sitemap" | "indexing" | "speed";

export interface EvidenceItem {
  ref: string;
  value: unknown;
}

export interface Proof {
  claim: string;
  impact: string | null;
  fix: string | null;
  /** What the claim rests on, the cited value first. */
  evidence: EvidenceItem[];
  /** The record the cited value sits in (e.g. the whole form field), when it is small enough to show. */
  context: EvidenceItem | null;
  verify: { label: string; href: string }[];
}

export interface Signal {
  id: string;
  kind: SignalKind;
  eyebrow: string;
  label: string;
  tone: Tone;
  /** The captured page to show next to the proof ("home" or "pageN"), if the signal is about one page. */
  pageId: string | null;
  /** Which screen the evidence was read on, for findings: a path through `.desktop.` is the laptop view. */
  device?: "phone" | "desktop";
  proof: Proof | null;
}

const MAX_CONTEXT_CHARS = 2_000;

export function signalsFor(job: Job, box: BoxState): Signal[] {
  const result = job.result;
  return result?.outcome === "incomplete" ? fromResult(result as FullResult) : fromBox(box);
}

function fromBox(box: BoxState): Signal[] {
  const signals: Signal[] = [];
  const last = box.hops.at(-1);
  if (last) signals.push(serverSignal(last.status, box.hops.length - 1));
  if (box.links) signals.push(linksSignal(box.links.checked, box.links.problems));
  if (box.seo) {
    signals.push(robotsSignal(box.seo.robots), sitemapSignal(box.seo.sitemap), indexingSignal(box.seo.noindex));
  }
  if (box.speed) signals.push(speedSignal(box.speed.kind === "score" ? box.speed.lab : null, box.speed.kind === "unsure"));
  box.findings.forEach((f, i) => signals.push(findingSignal(i, f.area, f.title, null)));
  return signals;
}

function fromResult(result: FullResult): Signal[] {
  const root = evidenceRoot(result);
  const home = result.home.url;
  const { seo, speed, links } = result;
  const robotsUrl = seo.robots_txt.url;
  const sitemapUrl = seo.sitemap.found ? seo.sitemap.url : seo.sitemap.tried[0];

  const server = serverSignal(result.status, result.hops.length - 1);
  server.proof = {
    claim: `The address answered with HTTP ${result.status}${result.hops.length > 1 ? ` after ${result.hops.length - 1} redirect(s)` : ""}.`,
    impact: null,
    fix: null,
    evidence: [{ ref: "hops", value: result.hops }],
    context: null,
    verify: [{ label: "Open the final address", href: result.final_url }],
  };

  const linkSignal = linksSignal(links.checked, links.problems.length);
  linkSignal.proof = {
    claim: `We followed ${links.checked} links found on the pages we visited.`,
    impact: null,
    fix: null,
    evidence: [
      { ref: "links.counts", value: links.counts },
      ...(links.problems.length ? [{ ref: "links.problems", value: links.problems }] : []),
    ],
    context: null,
    verify: links.problems.slice(0, 5).map((p) => ({ label: `Try ${p.url}`, href: p.url })),
  };

  const robots = robotsSignal(seo.robots_txt.found);
  robots.proof = {
    claim: seo.robots_txt.found ? "The site has a robots.txt file for search engines." : "No robots.txt file was found.",
    impact: null,
    fix: null,
    evidence: [{ ref: "seo.robots_txt", value: seo.robots_txt }],
    context: null,
    verify: [{ label: "Open robots.txt", href: robotsUrl }],
  };

  const sitemap = sitemapSignal(seo.sitemap.found);
  sitemap.proof = {
    claim: seo.sitemap.found ? "The site lists its pages in a sitemap." : "No sitemap was found at the addresses we tried.",
    impact: null,
    fix: null,
    evidence: [{ ref: "seo.sitemap", value: seo.sitemap }],
    context: null,
    verify: sitemapUrl ? [{ label: "Open the sitemap address", href: sitemapUrl }] : [],
  };

  const indexing = indexingSignal(seo.indexing.noindex);
  indexing.proof = {
    claim: seo.indexing.noindex ? "The homepage asks search engines not to list it." : "Nothing on the homepage asks search engines to hide it.",
    impact: null,
    fix: null,
    evidence: [{ ref: "seo.indexing", value: seo.indexing }],
    context: null,
    verify: [{ label: "Open the homepage", href: home }],
  };

  const lab = speed.status === "checked" ? (speed.lab?.performance_score ?? null) : null;
  const speedSig = speedSignal(lab, speed.status !== "checked");
  speedSig.proof = {
    claim:
      speed.status === "checked"
        ? `Lab score ${lab ?? "not given"} out of 100, from one simulated phone visit on a slow connection. Not real visitors.`
        : `No speed claim: ${speed.reason ?? "the test gave no result we can stand behind"}.`,
    impact: null,
    fix: null,
    evidence: [
      ...(speed.lab ? [{ ref: "speed.lab", value: speed.lab }] : []),
      ...(speed.field ? [{ ref: "speed.field", value: speed.field }] : []),
      ...(speed.note ? [{ ref: "speed.note", value: speed.note }] : []),
    ],
    context: null,
    verify: [{ label: "Check it yourself on PageSpeed Insights", href: speed.verify_link }],
  };

  const findings = (result.findings ?? []).map((f, i) => {
    const pageId = pageOf(f.evidence.ref);
    const signal = findingSignal(i, f.area, f.title, pageId);
    signal.device = deviceOf(f.evidence.ref);
    signal.proof = {
      claim: f.title,
      impact: f.impact,
      fix: f.fix,
      evidence: [f.evidence],
      context: contextOf(root, f.evidence.ref),
      verify: verifyFor(f.evidence.ref, pageId, root, result),
    };
    return signal;
  });

  return [server, linkSignal, robots, sitemap, indexing, speedSig, ...findings];
}

/** The evidence tree the AI auditor cited from (backend/app/pipeline.py: the run_agent call). */
export function evidenceRoot(result: FullResult): Record<string, unknown> {
  const visited = Object.fromEntries((result.pages ?? []).filter((p) => p.page).map((p) => [p.name, p.page]));
  return { home: result.home, ...visited, links: result.links, seo: result.seo, speed: result.speed };
}

const MISSING = Symbol("missing");

export function resolveRef(root: unknown, ref: string): unknown {
  let node = root;
  for (const part of ref.split(".")) {
    if (Array.isArray(node) && /^\d+$/.test(part) && Number(part) < node.length) node = node[Number(part)];
    else if (node && typeof node === "object" && !Array.isArray(node) && part in node) node = (node as Record<string, unknown>)[part];
    else return MISSING;
  }
  return node;
}

export type Box = [x: number, y: number, width: number, height: number];

const boxOf = (v: unknown): Box | null =>
  v && typeof v === "object" && !Array.isArray(v) && Array.isArray((v as { box?: unknown }).box) && (v as { box: unknown[] }).box.length === 4
    ? ((v as { box: Box }).box)
    : null;

/** Where on its page the cited element sits, for drawing proof: the deepest value on the path that has a position,
 * or the first positioned item when the ref names a list (a page's forms). Null when nothing on the path is drawn. */
export function locate(root: Record<string, unknown>, ref: string): Box | null {
  const parts = ref.split(".");
  let found: Box | null = null;
  for (let i = 1; i <= parts.length; i++) {
    const value = resolveRef(root, parts.slice(0, i).join("."));
    if (value === MISSING) break;
    found = boxOf(value) ?? found;
  }
  const value = resolveRef(root, ref);
  if (Array.isArray(value)) for (const item of value) found = found ?? boxOf(item);
  return found;
}

/** The item a claim is about: the deepest value on its path that has a position (a heading, a link, a form), so a
 * claim citing `home.facts.headings.20.text` still draws on heading 20. Falls back to the cited value itself. */
export function anchorOf(root: Record<string, unknown>, ref: string): { path: string; value: unknown; box: Box | null } {
  const parts = ref.split(".");
  for (let i = parts.length; i >= 1; i--) {
    const path = parts.slice(0, i).join(".");
    const value = resolveRef(root, path);
    if (value !== MISSING && boxOf(value)) return { path, value, box: boxOf(value) };
  }
  const value = resolveRef(root, ref);
  return { path: ref, value: value === MISSING ? null : value, box: locate(root, ref) };
}

function contextOf(root: Record<string, unknown>, ref: string): EvidenceItem | null {
  const parts = ref.split(".");
  if (parts.length < 2) return null;
  const parentRef = parts.slice(0, -1).join(".");
  const value = resolveRef(root, parentRef);
  if (value === MISSING || typeof value !== "object" || value === null) return null;
  return JSON.stringify(value).length <= MAX_CONTEXT_CHARS ? { ref: parentRef, value } : null;
}

export function deviceOf(ref: string): "phone" | "desktop" {
  return /^(home|page\d+)\.desktop\./.test(ref) ? "desktop" : "phone";
}

export function pageOf(ref: string): string | null {
  const head = ref.split(".")[0];
  if (head === "home" || /^page\d+$/.test(head)) return head;
  if (head === "seo" || head === "speed") return "home";
  return null;
}

function verifyFor(ref: string, pageId: string | null, root: Record<string, unknown>, result: FullResult): Proof["verify"] {
  const head = ref.split(".")[0];
  if (head === "speed") return [{ label: "Check it yourself on PageSpeed Insights", href: result.speed.verify_link }];
  if (ref.startsWith("seo.robots_txt")) return [{ label: "Open robots.txt", href: result.seo.robots_txt.url }];
  if (ref.startsWith("seo.sitemap")) {
    const href = result.seo.sitemap.found ? result.seo.sitemap.url : result.seo.sitemap.tried[0];
    return href ? [{ label: "Open the sitemap address", href }] : [];
  }
  if (pageId) {
    const url = resolveRef(root, `${pageId}.url`);
    if (typeof url === "string") return [{ label: "Open this page yourself", href: url }];
  }
  return [];
}

function serverSignal(status: number, redirects: number): Signal {
  return {
    id: "server",
    kind: "server",
    eyebrow: "Address",
    label: `HTTP ${status}${redirects > 0 ? `, ${redirects} redirect${redirects === 1 ? "" : "s"}` : ""}`,
    tone: status < 400 ? "good" : "bad",
    pageId: "home",
    proof: null,
  };
}

function linksSignal(checked: number, problems: number): Signal {
  return {
    id: "links",
    kind: "links",
    eyebrow: "Links",
    label: problems === 0 ? `${checked} followed, all work` : `${problems} of ${checked} need a look`,
    tone: problems === 0 ? "good" : "warn",
    pageId: null,
    proof: null,
  };
}

function robotsSignal(found: boolean): Signal {
  return { id: "robots", kind: "robots", eyebrow: "Search", label: `robots.txt ${found ? "found" : "missing"}`, tone: found ? "good" : "warn", pageId: null, proof: null };
}

function sitemapSignal(found: boolean): Signal {
  return { id: "sitemap", kind: "sitemap", eyebrow: "Search", label: `sitemap ${found ? "found" : "missing"}`, tone: found ? "good" : "warn", pageId: null, proof: null };
}

function indexingSignal(noindex: boolean): Signal {
  return {
    id: "indexing",
    kind: "indexing",
    eyebrow: "Search",
    label: noindex ? "hidden from search" : "open to search",
    tone: noindex ? "bad" : "good",
    pageId: "home",
    proof: null,
  };
}

function speedSignal(lab: number | null, unsure: boolean): Signal {
  return {
    id: "speed",
    kind: "speed",
    eyebrow: "Speed · lab",
    label: unsure ? "no reliable result" : lab === null ? "no overall score" : `${lab} / 100`,
    tone: unsure || lab === null ? "neutral" : lab >= 90 ? "good" : lab >= 50 ? "warn" : "bad",
    pageId: "home",
    proof: null,
  };
}

function findingSignal(index: number, area: string, title: string, pageId: string | null): Signal {
  return { id: `finding-${index}`, kind: "finding", eyebrow: area, label: title, tone: "neutral", pageId, proof: null };
}
