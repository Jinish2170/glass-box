"use client";

import type { Dispatch } from "react";
import type { BoxState, CapturedPage } from "./box-state";
import type { Signal } from "./signals";
import type { Workbench, WorkbenchAction } from "./workbench";

export interface StageProps {
  /** Null on the landing page: an empty, idle case. */
  jobId: string | null;
  box: BoxState | null;
  captures: CapturedPage[];
  /** Signals not dismissed, in display order. */
  signals: Signal[];
  workbench: Workbench;
  dispatch: Dispatch<WorkbenchAction>;
  /** True while the scan runs: work animations play. False once finished or idle. */
  live: boolean;
  fullscreen: boolean;
}

export default function Stage3D(props: StageProps) {
  return <div data-testid="stage-3d" data-signals={props.signals.length} />;
}
