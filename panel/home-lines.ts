// The words about a design's state: why it is in Needs you (a sentence), and the state pill on its row.
import type { DesignState, DrawingProgress, HomeDesign } from "../shared/protocol";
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

/** What the panel says about a design file that can't be read, and what to do (C9); null when there is none to show. */
export function storageLine(design: HomeDesign): string | null {
  if (!design.storageError || design.state.state === "working") return null;
  return t(design.storageError.file === "comments.json" ? "panelCommentsUnreadable" : "panelTweaksUnreadable");
}

/** A reason as a sentence: capital first, full stop last. */
export const sentence = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) + (/[.?!]$/.test(text) ? "" : ".") : text);

export type PillTone = "info" | "warning" | "danger";
export interface StatePill {
  text: string;
  tone: PillTone;
}
/** What a row's state mark is: the row of the Designs card and the callout share it. */
export type RowMark = "rest" | "review" | "unsent" | "working" | "error";

/** A design's state as the row shows it: the mark in the 16px column, and the pill on line 2 (none for a design at rest). */
export function stateOfRow(design: HomeDesign, drawing: DrawingProgress | null): { mark: RowMark; pill: StatePill | null } {
  if (design.error) return { mark: "error", pill: { text: t("panelState_unreadable"), tone: "danger" } };
  // A comments.json or tweaks.json that can't be read (C9); a design its agent is writing is left to it.
  if (design.storageError && design.state.state !== "working") {
    return { mark: "error", pill: { text: t(design.storageError.file === "comments.json" ? "panelState_commentsUnreadable" : "panelState_tweaksUnreadable"), tone: "danger" } };
  }
  const { state, reasons } = design.state;
  if (state === "working") {
    const mine = drawing && drawing.slug === design.slug ? drawing : null;
    const text = !mine ? t("panelState_working")
      : mine.mode === "creating" ? t("panelState_drawing", { n: String(mine.position), total: String(mine.total) })
        : mine.comments ? t("panelState_revisingComments", { done: String(mine.comments.done), total: String(mine.comments.total) }) : t("panelState_revising");
    return { mark: "working", pill: { text, tone: "info" } };
  }
  if (state === "needs-you") {
    if (reasons.unfinished && reasons.resolved === 0 && reasons.changedArtboards.length === 0) return { mark: "review", pill: { text: t("panelState_unfinished"), tone: "warning" } };
    if (reasons.resolved > 0 || reasons.changedArtboards.length > 0) return { mark: "review", pill: { text: t("panelState_review"), tone: "warning" } };
    if (reasons.unsent > 0) return { mark: "unsent", pill: { text: counted("panelState_send", reasons.unsent), tone: "warning" } };
  }
  return { mark: "rest", pill: null };
}
