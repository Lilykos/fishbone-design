// The one line under a design in Needs you and Working: why it is there, in the words of the panel.
import type { DesignState, DrawingProgress } from "../shared/protocol";
import { t } from "../editor/i18n";
import { counted } from "./home-dom";

type Dot = "done" | "pin" | "live";
export interface Line {
  dot: Dot | null;
  text: string;
  spin?: boolean;
}

/** Why a design is in Needs you: what the agent did and what is waiting to be sent. */
export function needsLine(state: DesignState): Line {
  const { resolved, changedArtboards, isNew, unsent, unfinished } = state.reasons;
  const parts: string[] = [];
  if (unfinished) parts.push(t("panelUnfinished", { done: String(unfinished.done), total: String(unfinished.total) }));
  else if (resolved > 0) parts.push(counted("panelResolved", resolved));
  else if (isNew) parts.push(t("panelIsNew"));
  else if (changedArtboards.length > 0) parts.push(counted("panelChanged", changedArtboards.length));
  const agentDid = parts.length > 0;
  if (unsent > 0) parts.push(counted("panelUnsent", unsent));
  return { dot: agentDid ? "done" : "pin", text: parts.join(", ") };
}

/** What the agent is doing to a design in Working. */
export function workingLine(slug: string, drawing: DrawingProgress | null): Line {
  if (drawing && drawing.slug === slug) {
    if (drawing.mode === "creating") return { dot: null, spin: true, text: t("panelLineDrawing", { n: String(drawing.position), total: String(drawing.total) }) };
    if (drawing.comments) return { dot: null, spin: true, text: t("panelLineRevisingComments", { done: String(drawing.comments.done), total: String(drawing.comments.total) }) };
    return { dot: null, spin: true, text: t("panelLineRevising") };
  }
  return { dot: null, spin: true, text: t("panelLineWorking") };
}
