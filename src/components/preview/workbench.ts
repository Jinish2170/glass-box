import type { CapturedPage, Device } from "./box-state";
import type { Signal } from "./signals";

// What the visitor is looking at in the box. Both renderers (the 3D stage and the CSS fallback) read this and
// send the same actions, so pointer, touch and keyboard all go through one reducer.

export type CaptureMode = "top" | "full";

export interface View {
  pageId: string;
  device: Device;
  mode: CaptureMode;
  /** How far down the full-page capture the window sits: 0 = top, 1 = bottom. */
  scroll: number;
}

export interface Workbench {
  /** The signal whose proof is open in the inspector. */
  open: string | null;
  /** Signals pulled out of the box, most recent first. */
  pulled: string[];
  dismissed: string[];
  view: View;
}

export type WorkbenchAction =
  | { type: "open"; signal: Signal }
  | { type: "close" }
  | { type: "dismiss"; id: string }
  | { type: "restore" }
  | { type: "view"; view: Partial<View> };

export const initialWorkbench: Workbench = { open: null, pulled: [], dismissed: [], view: { pageId: "home", device: "phone", mode: "top", scroll: 0 } };

export function workbenchReducer(state: Workbench, action: WorkbenchAction): Workbench {
  switch (action.type) {
    case "open": {
      const { id, pageId, device } = action.signal;
      const view = { ...state.view, device: device ?? state.view.device };
      return {
        ...state,
        open: id,
        pulled: [id, ...state.pulled.filter((p) => p !== id)],
        dismissed: state.dismissed.filter((d) => d !== id),
        view: pageId && (pageId !== view.pageId || view.device !== state.view.device) ? { ...view, pageId, mode: "top", scroll: 0 } : view,
      };
    }
    case "close":
      return { ...state, open: null };
    case "dismiss":
      return {
        ...state,
        open: state.open === action.id ? null : state.open,
        pulled: state.pulled.filter((p) => p !== action.id),
        dismissed: [...state.dismissed.filter((d) => d !== action.id), action.id],
      };
    case "restore":
      return { ...state, dismissed: [] };
    case "view": {
      const view = { ...state.view, ...action.view };
      return { ...state, view: { ...view, scroll: Math.min(1, Math.max(0, view.scroll)) } };
    }
  }
}

/** The capture in view, falling back to the homepage when the chosen page is not captured (yet). */
export function captureInView(captures: CapturedPage[], view: View): CapturedPage | null {
  return captures.find((c) => c.id === view.pageId) ?? captures[0] ?? null;
}
