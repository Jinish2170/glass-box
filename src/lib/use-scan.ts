"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, createScan, eventsUrl, getScan, isFinished, type Job, type JobEvent, type JobStatus, type ScanMode } from "./api";

const RETRY_MS = 3_000;
// Some proxies buffer a live stream until it ends (Cloudflare quick tunnels do). When no event has arrived for
// STREAM_QUIET_MS, ask the server for the event list directly so progress still moves.
const POLL_MS = 2_500;
const STREAM_QUIET_MS = 4_000;

export type ScanState =
  | { kind: "loading" }
  | { kind: "error"; error: ApiError }
  | { kind: "job"; job: Job; reconnecting: boolean };

/** Follows one scan: loads it, streams live progress until it finishes, then loads the result. */
export function useScan(jobId: string): { state: ScanState; retry: () => void } {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let pollTimer: ReturnType<typeof setInterval> | undefined;

    async function load() {
      try {
        const loaded = await getScan(jobId);
        if (cancelled) return;
        setJob(loaded);
        setError(null);
        setReconnecting(false);
        if (!isFinished(loaded.status)) follow();
      } catch (e) {
        if (cancelled) return;
        const failure = e instanceof ApiError ? e : new ApiError(String(e), null);
        setError(failure);
        if (failure.status === 404) setJob(null);
        else retryTimer = setTimeout(load, RETRY_MS);
      }
    }

    function follow() {
      // A new EventSource replays every event; appending only the next seq drops the ones we already have.
      // On a dropped connection the browser reconnects by itself and sends Last-Event-ID, so nothing repeats.
      const stream = new EventSource(eventsUrl(jobId));
      source = stream;
      let lastEventAt = Date.now();
      clearInterval(pollTimer);
      pollTimer = setInterval(async () => {
        if (Date.now() - lastEventAt < STREAM_QUIET_MS) return;
        try {
          const latest = await getScan(jobId);
          if (cancelled) return;
          setJob((prev) => (prev && latest.events.length > prev.events.length ? latest : prev));
          if (isFinished(latest.status)) {
            stream.close();
            clearInterval(pollTimer);
            void load();
          }
        } catch {
          // The next tick tries again; the stream's own error handling covers a real outage.
        }
      }, POLL_MS);
      const onEvent = (message: MessageEvent<string>) => {
        const event = JSON.parse(message.data) as JobEvent;
        const status = event.type === "status" ? (event.data?.status as JobStatus) : null;
        lastEventAt = Date.now();
        setReconnecting(false);
        setJob((prev) =>
          prev && event.seq === prev.events.length
            ? { ...prev, events: [...prev.events, event], status: status ?? prev.status }
            : prev,
        );
        if (status && isFinished(status)) {
          stream.close();
          void load();
        }
      };
      stream.addEventListener("status", onEvent);
      stream.addEventListener("progress", onEvent);
      stream.onopen = () => setReconnecting(false);
      stream.onerror = () => {
        if (stream.readyState === EventSource.CLOSED) {
          // The server refused the stream (e.g. it restarted and lost the scan): ask it what happened.
          void load();
        } else {
          setReconnecting(true);
        }
      };
    }

    void load();
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
      clearInterval(pollTimer);
      source?.close();
    };
  }, [jobId, attempt]);

  const state: ScanState = job
    ? { kind: "job", job, reconnecting: reconnecting || (error !== null && error.status !== 404) }
    : error
      ? { kind: "error", error }
      : { kind: "loading" };
  return { state, retry: () => setAttempt((n) => n + 1) };
}

/** Starts a scan and opens its report page, where progress streams in. */
export function useStartScan(): { start: (url: string, mode: ScanMode) => Promise<void>; pending: boolean; error: string | null } {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start(url: string, mode: ScanMode) {
    setPending(true);
    setError(null);
    try {
      const { job_id } = await createScan(url, mode);
      router.push(`/report/${job_id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.");
      setPending(false);
    }
  }

  return { start, pending, error };
}
