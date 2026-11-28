"use client";

import { useCallback, useEffect, useState } from "react";
import { backendOnline } from "./api";

const RECHECK_MS = 30_000;

export type Backend = "checking" | "online" | "offline";

/** Watches the demo backend: checked on load, then every 30 s while it stays offline, so the page recovers by itself.
 * `check` asks again now (before starting a scan, or from a "Check again" button). */
export function useBackend(): { backend: Backend; check: () => Promise<boolean> } {
  const [backend, setBackend] = useState<Backend>("checking");

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // State is only set after the health request answers, never synchronously in the effect body.
    const poll = async () => {
      const up = await backendOnline();
      if (cancelled) return;
      setBackend(up ? "online" : "offline");
      if (!up) timer = setTimeout(poll, RECHECK_MS);
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const check = useCallback(async () => {
    const up = await backendOnline();
    setBackend(up ? "online" : "offline");
    return up;
  }, []);

  return { backend, check };
}
