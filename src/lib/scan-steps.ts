// Turns the backend's progress events (backend/app/pipeline.py, agent.py, jobs.py) into client-facing steps.
// Events are matched by message prefix; an event we don't recognize leaves the steps as they were.
import type { Job, JobEvent } from "./api";

export type StepId = "reach" | "visit" | "links" | "seo" | "speed" | "review" | "report";
export type StepState = "pending" | "active" | "done" | "stopped";
export type TipTopic = "visit" | "links" | "seo" | "speed" | "review";

interface StepInfo {
  id: StepId;
  label: string;
  headline: string;
  topic: TipTopic;
}

export const STEPS: readonly StepInfo[] = [
  { id: "reach", label: "Finding your site", headline: "Making sure your address works and is safe to visit", topic: "visit" },
  { id: "visit", label: "Visiting on a phone", headline: "Opening your site the way a phone visitor would", topic: "visit" },
  { id: "links", label: "Checking your links", headline: "Checking that the links on your pages still work", topic: "links" },
  { id: "seo", label: "Checking what search engines see", headline: "Checking what Google and other search engines can read", topic: "seo" },
  { id: "speed", label: "Timing your page", headline: "Timing how fast your page loads on a typical phone", topic: "speed" },
  { id: "review", label: "Reading it like a customer", headline: "Reading your page the way a first-time customer would", topic: "review" },
  { id: "report", label: "Writing up your report", headline: "Putting your report together", topic: "review" },
];

export interface Step extends StepInfo {
  state: StepState;
  detail: string | null;
}

export interface ScanProgress {
  steps: Step[];
  /** The step the headline talks about: the first active (or stopped) one. Null while queued or once finished. */
  current: Step | null;
  /** Screenshots in the order they arrived: the homepage first, then the site's other pages. */
  screenshots: { url: string; top: string }[];
  /** Points the AI review has accepted so far, newest last. */
  findings: { title: string; area: string }[];
}

type Draft = Record<StepId, { state: StepState; detail: string | null }>;

const ORDER = STEPS.map((s) => s.id);

function activate(draft: Draft, ids: StepId[]) {
  const first = Math.min(...ids.map((id) => ORDER.indexOf(id)));
  for (const id of ORDER.slice(0, first)) if (draft[id].state !== "done") draft[id].state = "done";
  for (const id of ids) if (draft[id].state === "pending") draft[id].state = "active";
}

function complete(draft: Draft, id: StepId, detail: string | null) {
  draft[id] = { state: "done", detail };
}

const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

function linksDetail(counts: Record<string, number>): string {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const refused = counts.blocked ?? 0;
  const problems = total - (counts.ok ?? 0) - refused;
  if (total === 0) return "No links to check";
  const head = problems === 0 ? `${plural(total - refused, "link")} ${total - refused === 1 ? "works" : "work"}` : `${plural(problems, "link")} need attention`;
  return refused ? `${head}, ${refused} couldn't be checked` : head;
}

function seoDetail(message: string): string {
  if (message.includes("noindex")) return "This page asks to be left out of search results";
  const robots = message.startsWith("robots.txt found");
  const sitemap = message.includes("sitemap found");
  if (robots && sitemap) return "Found your robots.txt and sitemap";
  if (sitemap) return "Found your sitemap; no robots.txt";
  if (robots) return "Found your robots.txt; no sitemap";
  return "No robots.txt or sitemap found";
}

function speedDetail(message: string): string {
  const score = /lab score (\d+)\/100/.exec(message);
  return score ? `Lab score ${score[1]} out of 100` : "No reading we can stand behind";
}

interface Tally {
  draft: Draft;
  redirects: number;
  screenshots: ScanProgress["screenshots"];
  findings: ScanProgress["findings"];
}

function apply(tally: Tally, event: JobEvent) {
  const { draft, screenshots } = tally;
  const { message, data } = event;
  if (event.type === "status") {
    const status = data?.status;
    if (status === "running") activate(draft, ["reach"]);
    if (status === "failed") for (const id of ORDER) if (draft[id].state === "active") draft[id].state = "stopped";
    return;
  }
  if (typeof data?.reason === "string") {
    for (const id of ORDER) if (draft[id].state === "active") draft[id].state = "stopped";
    return;
  }
  const shots = data?.screenshots as { top?: string } | undefined;
  if (message.startsWith("Opening the page in a real browser")) {
    activate(draft, ["visit"]);
    draft.reach.detail = tally.redirects ? `Your site answered after ${plural(tally.redirects, "redirect")}` : "Your site answered";
  } else if (message.includes(" redirects to ")) {
    tally.redirects += 1;
  } else if (message.startsWith("Read ") && shots?.top) {
    if (screenshots.length === 0) {
      const read = /: ([\d,]+) words, ([\d,]+) links/.exec(message);
      draft.visit.detail = read ? `Read ${read[1]} words and found ${read[2]} link${read[2] === "1" ? "" : "s"}` : "Saved what a visitor sees";
    }
    screenshots.push({ url: message.slice(5, message.indexOf(": ")), top: shots.top });
  } else if (message.startsWith("Visiting page ") && typeof data?.label === "string") {
    draft.visit.detail = `Visiting your ${data.label} page (${String(data.number)} of ${String(data.total)})`;
  } else if (message.startsWith("Visited ") && typeof data?.visited === "number") {
    draft.visit.detail = `Visited ${data.visited} of ${plural(Number(data.total), "page")}`;
  } else if (message.startsWith("Checking links, technical SEO and speed")) {
    activate(draft, ["links", "seo", "speed"]);
  } else if (message.startsWith("Checked ") && data?.counts) {
    complete(draft, "links", linksDetail(data.counts as Record<string, number>));
  } else if (message.startsWith("robots.txt ")) {
    complete(draft, "seo", seoDetail(message));
  } else if (message.startsWith("Speed: ")) {
    complete(draft, "speed", speedDetail(message));
  } else if (message.startsWith("Reviewing the evidence")) {
    activate(draft, ["review"]);
    draft.review.detail = "Reading everything we measured";
  } else if (message.startsWith("AI review step ") && typeof data?.area === "string") {
    // Only accepted points carry an area; rejected attempts stay in the technical log.
    tally.findings.push({ title: message.slice(message.indexOf(": ") + 2), area: data.area });
    draft.review.detail = `${plural(tally.findings.length, "point")} to act on so far`;
  } else if (message.startsWith("AI review stopped")) {
    draft.review.detail = "The AI review couldn't run this time";
  } else if (message.startsWith("AI review:")) {
    const n = tally.findings.length;
    complete(draft, "review", n ? `${plural(n, "point")} to act on` : (draft.review.detail ?? "Nothing we could back up with evidence"));
    activate(draft, ["report"]);
  }
}

export function scanProgress(job: Job): ScanProgress {
  const draft = Object.fromEntries(ORDER.map((id) => [id, { state: "pending", detail: null }])) as Draft;
  const tally: Tally = { draft, redirects: 0, screenshots: [], findings: [] };
  for (const event of job.events) apply(tally, event);
  if (job.status === "done" && job.result?.outcome === "incomplete") for (const id of ORDER) draft[id].state = "done";
  const steps = STEPS.map((info) => ({ ...info, ...draft[info.id] }));
  const current = steps.find((s) => s.state === "stopped") ?? steps.find((s) => s.state === "active") ?? null;
  return { steps, current, screenshots: tally.screenshots, findings: tally.findings };
}
