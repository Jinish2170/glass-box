"use client";

import { useCallback, useMemo, useState } from "react";
import type { Job } from "@/lib/api";
import type { BoxState } from "../preview/box-state";
import type { Signal } from "../preview/signals";
import type { Chrome, View } from "./Hud";
import { Layers } from "./Layers";
import { Projection } from "./Projection";
import { buildScene } from "./scene-data";

const VIEW_KEY = "glassbox.view";

/** Which hologram the visitor last chose, kept in this browser only. Never server-rendered (it needs WebGL). */
function useViewPreference(): [View, (v: View) => void] {
  const [view, setView] = useState<View>(() => {
    try {
      return window.localStorage.getItem(VIEW_KEY) === "layers" ? "layers" : "projection";
    } catch {
      return "projection";
    }
  });
  const choose = useCallback((v: View) => {
    setView(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // private mode or storage blocked: the choice lasts for this visit only
    }
  }, []);
  return [view, choose];
}

/** The scan as a hologram, in whichever view the visitor chose. */
export function HoloStage({
  job,
  box,
  host,
  live,
  fullscreen,
  onOpenFull,
}: {
  job: Job;
  box: BoxState;
  host: string;
  live: boolean;
  fullscreen: { on: boolean; toggle: () => void };
  onOpenFull: (signal: Signal) => void;
}) {
  const data = useMemo(() => buildScene(job, box), [job, box]);
  const [view, setView] = useViewPreference();
  const chrome: Chrome = {
    host,
    now: live ? (box.lines.at(-1)?.text ?? "Starting the scan") : null,
    stopped: box.stopped?.message ?? null,
    view,
    onView: setView,
    onOpenFull: data.result ? onOpenFull : undefined,
    fullscreen,
  };
  return view === "layers" ? <Layers data={data} jobId={job.id} chrome={chrome} /> : <Projection data={data} jobId={job.id} chrome={chrome} />;
}
