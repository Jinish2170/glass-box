import type { Job, JobEvent } from "@/lib/api";

// Everything the glass box draws, rebuilt from the job's event list. The events are the only source:
// a stage shows a result only after the backend reported it. Messages come from backend/app/pipeline.py,
// fetch.py and agent.py; a message this parser does not know still appears in the narration as written.

export const STAGES = ["arrive", "look", "links", "seo", "speed", "review"] as const;
export type StageId = (typeof STAGES)[number];
export type StageState = "waiting" | "working" | "done" | "skipped";

export type Tone = "neutral" | "good" | "warn" | "bad";

export interface Line {
  seq: number;
  at: string;
  stage: StageId | null;
  text: string;
  tone: Tone;
}

export interface Hop {
  url: string;
  status: number;
  ms: number;
  to: string | null;
}

export type Device = "phone" | "desktop";

/** One device's proof of a page: the first screen and the whole page as segment files, top to bottom. */
export interface Shots {
  top: string;
  full: string[];
  fullHeight: number | null;
  cut: boolean;
}

/** One page the browser captured: the homepage first, then the site's other pages in visit order. The phone shots
 * are the page's own fields; `desktop` is the same page on a laptop screen, once that visit is done. */
export interface CapturedPage extends Shots {
  id: string; // "home" or "pageN", the same name findings use in their evidence refs
  label: string;
  url: string;
  desktop?: Shots;
}

export function shotsOf(capture: CapturedPage, device: Device): Shots {
  return device === "desktop" && capture.desktop ? capture.desktop : capture;
}

function toShots(shots: RawShots): Shots {
  return {
    top: shots.top,
    full: Array.isArray(shots.full) ? shots.full : [shots.full],
    fullHeight: typeof shots.full_height === "number" ? shots.full_height : null,
    cut: shots.full_page_cut === true,
  };
}

export type SpeedState =
  | { kind: "score"; lab: number | null; realVisitors: boolean }
  | { kind: "unsure"; reason: string };

export interface BoxState {
  stages: Record<StageId, StageState>;
  hops: Hop[];
  captures: CapturedPage[];
  pagesFailed: number;
  links: { checked: number; problems: number; counts: Record<string, number> } | null;
  seo: { robots: boolean; sitemap: boolean; aiBlocked: string[]; noindex: boolean } | null;
  speed: SpeedState | null;
  findings: { title: string; area: string }[];
  rejected: number;
  reviewNote: string | null;
  stopped: { reason: string; message: string } | null;
  lines: Line[];
}

const ANSWERED = /^(\S+) answered (\d+) \((\d+) ms\)$/;
const REDIRECTS = /^(\S+) redirects to (\S+) \((\d+), (\d+) ms\)$/;
const CHECKED_LINKS = /^Checked (\d+) links: (\d+) problem/;
const ROBOTS = /^robots\.txt (found|missing), sitemap (found|missing)(?:, AI crawlers blocked: (.+?))?(, page is set to noindex)?$/;
const SPEED_UNSURE = /^Speed: no result we can stand behind \((.+)\)$/;
const SPEED = /^Speed: (.+); lab score (\S+)\/100$/;
const VISITING = /^Visiting page (\d+) of (\d+): (.+) \((\S+)\)$/;
const COULDNT_OPEN = /^Couldn't open page (\d+) of \d+ \(\S+\): (.+)$/;
const REVIEW_STEP = /^AI review step \d+: (.+)$/;
const REVIEW_STOPPED = /^AI review stopped: (.+)$/;
const REVIEW_DONE = /^AI review: (\d+) findings in (\d+) steps/;

export function deriveBox(job: Job): BoxState {
  const box: BoxState = {
    stages: { arrive: "waiting", look: "waiting", links: "waiting", seo: "waiting", speed: "waiting", review: "waiting" },
    hops: [],
    captures: [],
    pagesFailed: 0,
    links: null,
    seo: null,
    speed: null,
    findings: [],
    rejected: 0,
    reviewNote: null,
    stopped: null,
    lines: [],
  };
  const visiting: Visiting = { current: null };
  for (const event of job.events) apply(box, event, visiting);
  return box;
}

interface Visiting {
  current: { id: string; label: string } | null;
}

function apply(box: BoxState, event: JobEvent, visiting: Visiting): void {
  const { message: m, data } = event;
  const say = (stage: StageId | null, text: string, tone: Tone = "neutral") =>
    box.lines.push({ seq: event.seq, at: event.at, stage, text, tone });
  const set = (stage: StageId, state: StageState) => (box.stages[stage] = state);

  if (event.type === "status") {
    const status = data?.status;
    if (status === "queued") say(null, "Waiting for a free scanner. Two sites can be scanned at once.");
    if (status === "running") {
      set("arrive", "working");
      say("arrive", "Knocking on the front door. First we check the address is a real, public website.");
    }
    if (status === "done" || status === "failed") {
      for (const stage of STAGES) if (box.stages[stage] === "working") set(stage, status === "done" ? "done" : "skipped");
      if (status === "failed") say(null, "The scan stopped because of a problem on our side.", "bad");
    }
    return;
  }

  if (typeof data?.reason === "string") {
    box.stopped = { reason: data.reason, message: m };
    for (const stage of STAGES) if (box.stages[stage] !== "done") set(stage, "skipped");
    say(null, m, "bad");
    return;
  }

  let match: RegExpMatchArray | null;
  if ((match = m.match(REDIRECTS))) {
    box.hops.push({ url: match[1], to: match[2], status: Number(match[3]), ms: Number(match[4]) });
    say("arrive", `Your address forwards visitors on to ${host(match[2])} (code ${match[3]}).`);
  } else if ((match = m.match(ANSWERED))) {
    const ms = Number(match[3]);
    box.hops.push({ url: match[1], to: null, status: Number(match[2]), ms });
    say("arrive", `Your server answered in ${seconds(ms)}.`, "good");
  } else if (m.startsWith("Opening the page in a real browser")) {
    set("arrive", "done");
    set("look", "working");
    say("look", "Opening your homepage in a real browser, the size of a phone screen, the way a customer would.");
  } else if ((match = m.match(VISITING))) {
    visiting.current = { id: `page${match[1]}`, label: match[3] };
    say("look", `Walking to page ${match[1]} of ${match[2]}: ${match[3]}.`);
  } else if ((match = m.match(COULDNT_OPEN))) {
    box.pagesFailed += 1;
    visiting.current = null;
    say("look", `Couldn't open page ${match[1]}: ${match[2]}`, "warn");
  } else if (m.startsWith("Visited ")) {
    say("look", m.replace(/^Visited/, "Walked through") + ".");
  } else if (m.startsWith("Read ") && isShots(data?.screenshots)) {
    const shots = data.screenshots;
    const page = visiting.current ?? { id: box.captures.length ? `page${box.captures.length + 1}` : "home", label: "Homepage" };
    visiting.current = null;
    box.captures.push({ id: page.id, label: page.label, url: m.match(/^Read (\S+):/)?.[1] ?? "", ...toShots(shots) });
    const words = m.match(/(\d+) words, (\d+) links/);
    const where = page.id === "home" ? "the page" : page.label;
    const read = words
      ? `Read ${where}: ${plural(Number(words[1]), "word")} and ${plural(Number(words[2]), "link")}. Photographed it top to bottom.`
      : m;
    say("look", read);
  } else if (m.startsWith("Desktop view of ") && isShots(data?.desktop_screenshots)) {
    // The desktop visit follows the phone visit of the same page.
    const last = box.captures.at(-1);
    if (last) last.desktop = toShots(data.desktop_screenshots);
    say("look", "Opened it on a laptop screen too, and photographed that.");
  } else if (m.startsWith("Blocked the page from connecting")) {
    say("look", "The page tried to reach private network addresses. We blocked it, as we always do.", "warn");
  } else if (m.startsWith("Checking links, technical SEO and speed")) {
    set("look", "done");
    set("links", "working");
    set("seo", "working");
    set("speed", "working");
    say("links", "Now three checks run side by side: every link, what search engines are told, and loading speed.");
  } else if ((match = m.match(CHECKED_LINKS))) {
    const checked = Number(match[1]);
    const problems = Number(match[2]);
    box.links = { checked, problems, counts: isCounts(data?.counts) ? data.counts : {} };
    set("links", "done");
    say(
      "links",
      problems === 0
        ? `Followed ${plural(checked, "link")}. ${checked === 1 ? "It works" : "All of them work"}.`
        : `Followed ${plural(checked, "link")}. ${plural(problems, "needs", "need")} a look.`,
      problems === 0 ? "good" : "warn",
    );
  } else if ((match = m.match(ROBOTS))) {
    const seo = {
      robots: match[1] === "found",
      sitemap: match[2] === "found",
      aiBlocked: match[3] ? match[3].split(", ") : [],
      noindex: Boolean(match[4]),
    };
    box.seo = seo;
    set("seo", "done");
    say("seo", seoSentence(seo), seo.noindex ? "bad" : seo.sitemap && seo.robots ? "good" : "warn");
  } else if ((match = m.match(SPEED_UNSURE))) {
    box.speed = { kind: "unsure", reason: match[1] };
    set("speed", "done");
    say("speed", "The speed test did not give a result we can stand behind, so we make no speed claim.", "warn");
  } else if ((match = m.match(SPEED))) {
    const lab = Number(match[2]);
    const realVisitors = !match[1].startsWith("no real-visitor data");
    box.speed = { kind: "score", lab: Number.isFinite(lab) ? lab : null, realVisitors };
    set("speed", "done");
    say(
      "speed",
      Number.isFinite(lab)
        ? `Lab speed score: ${lab} out of 100, from a simulated phone on a slow connection.`
        : "The lab speed test ran but gave no overall score.",
      Number.isFinite(lab) ? (lab >= 90 ? "good" : lab >= 50 ? "warn" : "bad") : "neutral",
    );
  } else if (m.startsWith("Reviewing the evidence")) {
    set("review", "working");
    say("review", "The AI auditor is reading everything collected so far. It may only state what the evidence shows.");
  } else if ((match = m.match(REVIEW_STOPPED))) {
    box.reviewNote = match[1];
    say("review", "The AI auditor could not run this time. Everything above is still measured fact.", "warn");
  } else if ((match = m.match(REVIEW_DONE))) {
    set("review", Number(match[2]) === 0 && box.reviewNote ? "skipped" : "done");
    if (!box.reviewNote) say("review", `Review finished with ${plural(Number(match[1]), "finding")}.`, "good");
  } else if ((match = m.match(REVIEW_STEP))) {
    const detail = match[1];
    if (typeof data?.area === "string") {
      box.findings.push({ title: detail, area: data.area });
      say("review", detail);
    } else if (detail.startsWith("not accepted")) {
      box.rejected += 1;
      say("review", "Turned down one of the auditor's claims: it did not match the evidence.", "warn");
    } else if (!detail.startsWith("answered without")) {
      say("review", detail);
    }
  } else if (m.startsWith("AI review finished")) {
    // The summary event right after carries the totals.
  } else {
    say(null, m);
  }
}

function seoSentence(seo: NonNullable<BoxState["seo"]>): string {
  if (seo.noindex) return "This page tells search engines not to list it. Customers searching for you will not find it.";
  const parts = [
    seo.robots ? "a robots.txt for search engines" : "no robots.txt",
    seo.sitemap ? "a sitemap" : "no sitemap",
  ];
  const ai = seo.aiBlocked.length ? ` AI assistants blocked: ${seo.aiBlocked.join(", ")}.` : "";
  return `Found ${parts.join(" and ")}.${ai}`;
}

interface RawShots {
  top: string;
  full: string | string[];
  full_height?: unknown;
  full_page_cut?: unknown;
}

function isShots(value: unknown): value is RawShots {
  const v = value as { top?: unknown; full?: unknown } | null | undefined;
  return typeof v?.top === "string" && (typeof v?.full === "string" || Array.isArray(v?.full));
}

function isCounts(value: unknown): value is Record<string, number> {
  return typeof value === "object" && value !== null && Object.values(value).every((n) => typeof n === "number");
}

export function host(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}


function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} seconds`;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
