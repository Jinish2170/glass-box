import type { Job } from "@/lib/api";
import { deriveBox, type BoxState, type CapturedPage } from "../preview/box-state";
import { anchorOf, deviceOf, evidenceRoot, pageOf, signalsFor, type Box, type FullResult, type Signal } from "../preview/signals";

/** A finding that points at a place on a page, with where it is. */
export interface Pin {
  signal: Signal;
  pageId: string;
  device: "phone" | "desktop";
  box: Box;
}

export interface SceneData {
  box: BoxState;
  signals: Signal[];
  result: FullResult | null;
  captures: CapturedPage[];
  /** Findings with a place on their page. */
  pins: Pin[];
  /** Everything else: site-wide checks, and findings that point at no single element. */
  readouts: Signal[];
}

export function buildScene(job: Job, derived?: BoxState): SceneData {
  const box = derived ?? deriveBox(job);
  const signals = signalsFor(job, box);
  const result = job.result?.outcome === "incomplete" ? (job.result as FullResult) : null;
  const root = result ? evidenceRoot(result) : null;
  const pins: Pin[] = [];
  const readouts: Signal[] = [];
  for (const signal of signals) {
    const ref = signal.kind === "finding" ? signal.proof?.evidence[0]?.ref : undefined;
    const anchor = root && ref ? anchorOf(root, ref) : null;
    if (ref && anchor?.box) pins.push({ signal, pageId: pageOf(ref) ?? "home", device: deviceOf(ref), box: anchor.box });
    else readouts.push(signal);
  }
  return { box, signals, result, captures: box.captures, pins, readouts };
}

/** The facts of one page on one screen, as far as the scene draws them (positioned elements). */
export interface PlacedItem {
  kind: "heading" | "link" | "button" | "form";
  box: Box;
}

export function placedItems(result: FullResult | null, pageId: string, device: "phone" | "desktop"): PlacedItem[] {
  if (!result) return [];
  const page = evidenceRoot(result)[pageId] as { facts?: Record<string, unknown>; desktop?: { facts?: Record<string, unknown> } } | undefined;
  const facts = device === "desktop" ? page?.desktop?.facts : page?.facts;
  if (!facts) return [];
  const out: PlacedItem[] = [];
  const kinds = { headings: "heading", links: "link", buttons: "button", forms: "form" } as const;
  for (const [key, kind] of Object.entries(kinds)) {
    const list = facts[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const b = (item as { box?: unknown }).box;
      if (Array.isArray(b) && b.length === 4 && b.every((n) => typeof n === "number")) out.push({ kind, box: b as Box });
    }
  }
  return out;
}
