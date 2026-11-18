// Types mirror backend/app/main.py (JobView) and backend/app/pipeline.py (result dict).
export const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/+$/, "");

export const SCAN_MODES = ["quick", "standard", "deep"] as const;
export type ScanMode = (typeof SCAN_MODES)[number];

// Page caps from DESIGN.md section 3; time limits from backend/app/modes.py.
export const MODE_INFO: Record<ScanMode, { label: string; pages: string; limit: string }> = {
  quick: { label: "Quick", pages: "Homepage", limit: "up to 3 min" },
  standard: { label: "Standard", pages: "Up to 5 pages", limit: "up to 5 min" },
  deep: { label: "Deep", pages: "Up to 15 pages", limit: "up to 10 min" },
};

export type JobStatus = "queued" | "running" | "done" | "failed";

export interface JobEvent {
  seq: number;
  at: string;
  type: "status" | "progress";
  message: string;
  data: Record<string, unknown> | null;
}

export interface Hop {
  url: string;
  status: number;
  elapsed_ms: number;
}

export interface StoppedResult {
  outcome: "stopped";
  reason: string;
  message: string;
  evidence: Record<string, unknown> & { hops?: Hop[] };
}

export interface LinkCheck {
  url: string;
  status: number | null;
  result: string;
  final_url?: string;
}

export interface Speed {
  status: "checked" | "unsure" | "failed";
  reason?: string;
  source?: "lighthouse" | "pagespeed_insights";
  note?: string;
  verify_link: string;
  field?: {
    scope: "page" | "site" | null;
    overall: string | null;
    metrics: Partial<Record<"lcp_ms" | "inp_ms" | "cls" | "fcp_ms" | "ttfb_ms", { p75: number; rating: string | null }>>;
  };
  lab?: {
    performance_score: number | null;
    metrics: Partial<Record<"lcp_ms" | "fcp_ms" | "tbt_ms" | "cls" | "speed_index_ms", number>>;
  };
  measured_at?: string | null;
  tested_url?: string | null;
}

export interface Seo {
  robots_txt: {
    url: string;
    found: boolean;
    status: number | null;
    search_crawlers_allowed: Record<string, boolean>;
    ai_crawlers_allowed: Record<string, boolean>;
  };
  sitemap: { found: true; url: string; is_index: boolean; entries: number; entries_cut: boolean } | { found: false; tried: string[] };
  indexing: {
    noindex: boolean;
    meta_robots: string | null;
    x_robots_tag: string | null;
    canonical: string | null;
    canonical_points_elsewhere: boolean;
  };
  page: {
    https: boolean;
    title: string;
    title_length: number;
    meta_description: string | null;
    meta_description_length: number;
    h1_count: number;
    h1_visible_count: number;
    lang: string | null;
    mobile_viewport_tag: boolean;
    structured_data_types: string[];
    images_missing_alt: number;
    images_total: number;
  };
}

export interface PageVisit {
  url: string;
  status: number | null;
  captured_at: string;
  device: { name: string; viewport: { width: number; height: number } };
  /** `full` is the whole page, top to bottom, in segments of FULL_PAGE_SEGMENT CSS pixels (the last one shorter). */
  screenshots: { top: string; full: string[]; full_height: number; full_page_cut: boolean };
  facts: {
    title: string;
    lang: string | null;
    word_count: number;
    page_height: number;
    links: { href: string; internal?: boolean }[];
    buttons: unknown[];
    forms: unknown[];
    images: { total: number; missing_alt: number; broken: number };
    structured_data_types: string[];
    timing_ms: { first_byte: number | null; dom_ready: number | null; loaded: number | null };
  };
  contact: { phone_links: string[]; email_links: string[] };
  problems: { console_errors: unknown[]; failed_requests: unknown[]; error_responses: unknown[] };
}

// Matches FULL_PAGE_SEGMENT in backend/app/browser.py.
export const FULL_PAGE_SEGMENT = 4000;

/** A page the scan chose from the homepage's links (backend/app/pages.py): visited, or why it wasn't. */
export type PageEntry = { name: string; url: string; label: string } & ({ page: PageVisit; error?: never } | { page?: never; error: string });

export const FINDING_AREAS = ["Clarity", "Offer", "Conversion", "Trust", "Experience", "Findability"] as const;
export type FindingArea = (typeof FINDING_AREAS)[number];

/** One point from the AI review (backend/app/agent.py), already checked against the evidence it cites. */
export interface Finding {
  area: FindingArea;
  title: string;
  evidence: { ref: string; value: unknown };
  impact: string;
  fix: string;
}

export interface AgentStats {
  stop_reason: "finished" | "step_limit" | "token_limit" | "time_limit" | "model_unavailable" | string;
  error: string | null;
  steps: number;
  rejected_calls: number;
  tokens: { total: number; limit: number };
  seconds: number;
}

export interface IncompleteResult {
  outcome: "incomplete";
  final_url: string;
  status: number;
  content_type: string | null;
  page_bytes: number;
  truncated: boolean;
  hops: Hop[];
  home: PageVisit;
  pages: PageEntry[];
  network: {
    hosts: Record<string, number>;
    refused: { host: string; port: number; reason: string; attempts: number }[];
    downloaded_bytes: number;
    over_budget: boolean;
  };
  words: { raw_html: number; in_browser: number };
  speed: Speed;
  links: { checked: number; skipped: number; counts: Record<string, number>; problems: LinkCheck[]; results: LinkCheck[] };
  seo: Seo;
  findings: Finding[];
  agent: AgentStats;
}

export type ScanResult = StoppedResult | IncompleteResult;

export interface Job {
  id: string;
  url: string;
  mode: ScanMode;
  status: JobStatus;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  events: JobEvent[];
  result: ScanResult | null;
  error: string | null;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
  }
}

const REQUEST_TIMEOUT_MS = 15_000;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch {
    throw new ApiError("Can't reach the Glass Box server. Check your connection and try again.", null);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(errorMessage(response.status, body), response.status);
  }
  return response.json() as Promise<T>;
}

function errorMessage(status: number, body: unknown): string {
  if (status === 404) return "This scan doesn't exist. Scans are kept only while the server runs, so it may have restarted.";
  if (status === 422) return "That doesn't look like a web address. Try something like example.com.";
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  return `The server had a problem (status ${status}). Try again in a moment.`;
}

export function createScan(url: string, mode: ScanMode): Promise<{ job_id: string; status: JobStatus }> {
  return request("/api/scans", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url, mode }),
  });
}

export function getScan(jobId: string): Promise<Job> {
  return request(`/api/scans/${encodeURIComponent(jobId)}`);
}

export function eventsUrl(jobId: string): string {
  return `${API_URL}/api/scans/${encodeURIComponent(jobId)}/events`;
}

export function fileUrl(jobId: string, name: string): string {
  return `${API_URL}/api/scans/${encodeURIComponent(jobId)}/files/${encodeURIComponent(name)}`;
}

export function isFinished(status: JobStatus): boolean {
  return status === "done" || status === "failed";
}
