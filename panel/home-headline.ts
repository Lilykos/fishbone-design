// The headline (UI guide §5.1): one pill that answers "what's going on", then muted follow-on facts joined by ", ".
// "3 designs, Claude finished 12m ago". A problem in the facts (not refreshed) is drawn in warning ink.
import type { HomeDesign, WorkspaceStatus } from "../shared/protocol";
import { t } from "../editor/i18n";
import { ago, counted, el } from "./home-dom";

export interface Headline {
  pill: string;
  /** What follows the pill, without the comma that joins them. Empty when there is nothing to add. */
  rest: string;
  /** The follow-on facts are a problem: drawn in warning ink. */
  warn?: boolean;
}

export interface HeadlineInput {
  status: WorkspaceStatus | null;
  /** The chosen workspace's designs. */
  designs: readonly HomeDesign[];
  /** When the last read that failed left the panel showing older data: when that data was read. */
  staleSince?: number | null;
  now?: number;
}

/** Whether a design waits for a look at what the agent did (as opposed to comments only waiting to be sent). */
export const needsReview = (design: HomeDesign): boolean => {
  const { resolved, changedArtboards, unfinished } = design.state.reasons;
  return design.state.state === "needs-you" && (resolved > 0 || changedArtboards.length > 0 || Boolean(unfinished));
};

/** What the agent is doing or did last, as a follow-on fact. */
function agentFact(status: WorkspaceStatus, now: number): string {
  const { agent } = status;
  const name = agent.name || t("bannerAgentFallback");
  if (agent.state === "none") return t("headlineNoAgent");
  if (agent.state === "done") return agent.since !== null ? t("headlineAgentDone", { agent: name, when: ago(agent.since, now) }) : t("bannerAgentDone", { agent: name });
  return t("headlineAgentIdle", { agent: name });
}

/** How long the list has been out of date, as a follow-on fact; under a minute there is no number to give. */
const staleFact = (since: number, now: number): string =>
  now - since < 60_000 ? t("headlineStaleNow") : t("headlineStale", { when: ago(since, now).replace(/ ago$/, "") });

/** The headline for a workspace; null when there is nothing to say (no designs yet, or nothing known). */
export function headlineFor(input: HeadlineInput): Headline | null {
  const { status, designs } = input;
  const now = input.now ?? Date.now();
  if (!status || designs.length === 0) return null;
  const { agent, drawing, banner } = status;
  const name = agent.name || t("bannerAgentFallback");
  const count = designs.length;
  if (input.staleSince != null) return { pill: counted("bannerDesigns", count), rest: staleFact(input.staleSince, now), warn: true };
  const toSend = designs.reduce((sum, design) => sum + design.state.reasons.unsent, 0);
  const ready = designs.filter((design) => design.state.state !== "working").length;
  const readyFact = ready > 0 ? counted("headlineReady", ready) : "";

  if (agent.state === "needs-answer" || banner.kind === "needs-answer") return { pill: t("headlineAnswer", { agent: name }), rest: "" };
  if (agent.state === "working") {
    if (drawing && (banner.kind === "drawing" || banner.kind === "revising")) {
      const drawer = status.run?.name || name;
      const pill = drawing.mode === "creating"
        ? t("headlineDrawing", { agent: drawer, n: String(drawing.position), total: String(drawing.total) })
        : drawing.comments ? t("headlineRevisingComments", { agent: drawer, done: String(drawing.comments.done), total: String(drawing.comments.total) }) : t("headlineRevising", { agent: drawer });
      return { pill, rest: readyFact };
    }
    return { pill: t("headlineWorking", { agent: name }), rest: readyFact };
  }
  const reviewing = designs.filter(needsReview).length;
  const needing = designs.filter((design) => design.state.state === "needs-you").length;
  const sendFact = toSend > 0 ? counted("headlineToSend", toSend) : "";
  if (reviewing > 0) return { pill: counted("headlineReview", reviewing), rest: sendFact };
  if (toSend > 0) return { pill: counted("headlineToSend", toSend), rest: agentFact(status, now) };
  if (needing > 0) return { pill: counted("headlineNeedsYou", needing), rest: agentFact(status, now) };
  return { pill: counted("bannerDesigns", count), rest: agentFact(status, now) };
}

/** The comma that joins the pill to its facts is hidden when the facts wrap onto the next line, so it never sits alone at a line end. It keeps its room, so hiding it cannot change the wrapping. */
export function markWrapped(host: HTMLElement): void {
  const lead = host.querySelector<HTMLElement>(".hl-lead");
  const rest = host.querySelector<HTMLElement>(".hl-rest");
  host.classList.toggle("wrapped", Boolean(lead && rest && rest.offsetTop > lead.offsetTop + 2));
}
const watched = new WeakSet<HTMLElement>();

/** Paints the headline into `host` (an aria-live region): the pill and its facts; empty when there is none. */
export function paintHeadline(host: HTMLElement, headline: Headline | null): void {
  host.hidden = headline === null;
  if (!headline) {
    host.replaceChildren();
    // The key stands for what is drawn; once nothing is drawn, the next headline must draw again.
    delete host.dataset.key;
    return;
  }
  const key = `${headline.pill}|${headline.rest}|${headline.warn ? 1 : 0}`;
  if (host.dataset.key === key) return;
  host.dataset.key = key;
  const lead = el("span", "hl-lead");
  const pill = el("span", "hl-pill", headline.pill);
  pill.title = headline.pill;
  lead.append(pill);
  if (!headline.rest) {
    host.replaceChildren(lead);
    host.classList.remove("wrapped");
    return;
  }
  lead.append(el("span", "hl-sep", ","));
  const rest = el("span", `hl-rest${headline.warn ? " warn" : ""}`, headline.rest);
  host.replaceChildren(lead, " ", rest);
  markWrapped(host);
  if (!watched.has(host) && typeof ResizeObserver !== "undefined") {
    watched.add(host);
    new ResizeObserver(() => markWrapped(host)).observe(host);
  }
}
