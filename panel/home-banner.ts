// The banner: the one sentence about what the agent is doing and what to do next. It follows the workspace's
// `dc.status`: neutral facts when idle, blue with the artboards' checklist while the agent draws, amber when
// something needs the person (a review, an answer).
import type { DrawingBoard, HomeDesign, WorkspaceStatus } from "../shared/protocol";
import { t } from "../editor/i18n";
import { ago, agentMark, counted, el, elapsed, icon, SPINNER } from "./home-dom";
import { previewSlot, setPreview } from "./home-boards";

export interface BannerActions {
  /** Open the canvas on a design. */
  open(slug: string): void;
  /** Open the canvas with no particular design. */
  openCanvas(): void;
  /** Dismiss the banner until the next change. */
  later(key: string): void;
  /** Ask the agent drawing here to stop its turn. */
  stop(): void;
}

export interface BannerInput {
  status: WorkspaceStatus;
  /** The workspace's designs. */
  designs: readonly HomeDesign[];
  /** The key of the banner the person put off with Later, if any. */
  dismissed: string | null;
  now: number;
  /** Stop was pressed and the agent has not stopped yet; or the last try failed. */
  stop?: { pending: boolean; failed: boolean; /** The agent is in another workspace Orca would not open: its name, or "" when unknown. Absent for any other failure. */ elsewhere?: string };
}

/** What identifies a banner: when it changes (a new sentence, another design, another round) a dismissed one comes back. */
export const bannerKey = (status: WorkspaceStatus): string => `${status.ws}|${status.banner.kind}|${status.banner.slug ?? ""}|${status.banner.round ?? ""}|${status.banner.text}`;

/** "4 designs · 3 to send · Claude idle": the facts, for when nothing is happening (the worker's own sentence for that state). */
export function factsText(status: WorkspaceStatus): string {
  const { counts, agent } = status;
  const name = agent.name || t("bannerAgentFallback");
  const parts = [counts.designs === 0 ? t("bannerNoDesigns") : counted("bannerDesigns", counts.designs)];
  if (counts.toSend > 0) parts.push(t("bannerToSend", { count: String(counts.toSend) }));
  parts.push(agent.state === "none" ? t("bannerNoAgent") : t(agent.state === "done" ? "bannerAgentDone" : "bannerAgentIdle", { agent: name }));
  return parts.join(" · ");
}

function facts(text: string, agentRunning: boolean): HTMLElement {
  const line = el("div", `facts${agentRunning ? " on" : ""}`);
  line.append(el("i", "d"), el("span", "text", text));
  line.title = text;
  return line;
}

/** The sentence with the design's name underlined, when the sentence names it. */
function say(text: string, title: string | null): HTMLElement {
  const node = el("p", "say");
  node.setAttribute("role", "status");
  const at = title ? text.indexOf(title) : -1;
  if (title && at >= 0) node.append(text.slice(0, at), el("em", "", title), text.slice(at + title.length));
  else node.textContent = text;
  return node;
}

function button(label: string, iconName: "eye" | null, primary: boolean, onClick: () => void): HTMLButtonElement {
  const node = el("button", primary ? "btn pri" : "btn");
  node.type = "button";
  if (iconName) node.insertAdjacentHTML("afterbegin", icon(iconName));
  node.append(label);
  node.addEventListener("click", onClick);
  return node;
}

/** One artboard of the checklist, with its preview once it is finished. */
function checklistRow(ws: string, slug: string, updatedAt: number, board: DrawingBoard): HTMLElement {
  const row = el("li");
  const mark = el("span", "mk");
  mark.innerHTML = board.state === "done" ? icon("check") : board.state === "active" ? SPINNER : '<i class="o"></i>';
  row.append(mark, previewSlot(board), el("span", "t"));
  syncRow(row, ws, slug, updatedAt, board);
  return row;
}

/** Brings a row up to date with its artboard: its words, and its preview. The mark is only made when the state changes, so a spinner keeps turning. */
function syncRow(row: HTMLElement, ws: string, slug: string, updatedAt: number, board: DrawingBoard): void {
  row.dataset.id = board.id;
  row.dataset.state = board.state;
  row.className = board.state === "pending" ? "" : board.state;
  const state = t(board.state === "done" ? "panelBoardDone" : board.state === "active" ? "panelBoardActive" : "panelBoardPending");
  row.querySelector(".t")!.textContent = board.title;
  row.title = `${board.title}: ${state}`;
  row.setAttribute("aria-label", `${board.title}, ${state}`);
  setPreview(row.querySelector<HTMLElement>(".bthumb")!, ws, slug, updatedAt, board);
}

/**
 * The checklist of artboards: done, being drawn, still to come. Given the list it drew last time, it updates the rows in
 * place, so a row keeps its preview when the banner is painted again; a row whose artboard changed state is made again.
 */
function checklist(list: HTMLElement | null, ws: string, slug: string, updatedAt: number, artboards: readonly DrawingBoard[]): HTMLElement {
  const ol = list ?? el("ol", "tl");
  artboards.forEach((board, at) => {
    const current = ol.children[at] as HTMLElement | undefined;
    if (current && current.dataset.id === board.id && current.dataset.state === board.state) syncRow(current, ws, slug, updatedAt, board);
    else if (current) current.replaceWith(checklistRow(ws, slug, updatedAt, board));
    else ol.append(checklistRow(ws, slug, updatedAt, board));
  });
  while (ol.children.length > artboards.length) ol.lastElementChild!.remove();
  return ol;
}

/** When the design a review sentence is about last changed (the newest of the review designs when it names none); null when there is none. */
function reviewedAt(designs: readonly HomeDesign[], slug: string | null): number | null {
  const reviewed = designs.filter((design) => (slug ? design.slug === slug : design.state.state === "needs-you"));
  return reviewed.length > 0 ? Math.max(...reviewed.map((design) => design.updatedAt)) : null;
}

/**
 * The live card's buttons, after the checklist: Watch on canvas, then Stop when the worker can stop the agent (busy while
 * Stop is pending). When a Stop failed, the reason follows the buttons as an alert.
 */
function liveFooter(input: BannerInput, actions: BannerActions, slug: string): HTMLElement[] {
  const acts = el("div", "acts");
  acts.append(button(t("panelWatch"), "eye", true, () => actions.open(slug)));
  const { status } = input;
  if (status.canStop) {
    const pending = input.stop?.pending === true;
    const stop = button(pending ? t("panelStopping") : t("panelStop"), null, false, () => actions.stop());
    stop.classList.add("stop");
    if (pending) {
      stop.setAttribute("aria-disabled", "true");
      stop.classList.add("busy");
    }
    acts.append(stop);
  }
  const nodes: HTMLElement[] = [acts];
  if (status.canStop && input.stop?.failed && !input.stop.pending) {
    const { elsewhere } = input.stop;
    const failed = el("p", "stopfail", elsewhere === undefined ? t("panelStopFailed") : elsewhere ? t("panelStopFailedAt", { workspace: elsewhere }) : t("panelStopFailedElsewhere"));
    failed.setAttribute("role", "alert");
    nodes.push(failed);
  }
  return nodes;
}

/** Paints the banner for a workspace into `host`. */
export function renderBanner(host: HTMLElement, input: BannerInput, actions: BannerActions): void {
  const { status, designs, now } = input;
  const { banner, agent, drawing } = status;
  const name = agent.name || t("bannerAgentFallback");
  const titleOf = (slug: string | null) => designs.find((design) => design.slug === slug)?.title ?? null;
  // Drawing or revising: the checklist, with a way to watch it on the canvas, and Stop when the worker can stop the agent.
  // The card is kept while the same design is drawn: its previews are frames of the artboards, and a frame moved or made again would load its page again.
  if (drawing && agent.state === "working" && (banner.kind === "drawing" || banner.kind === "revising")) {
    const creating = drawing.mode === "creating";
    const side = drawing.comments ? t("panelCommentsDone", { done: String(drawing.comments.done), total: String(drawing.comments.total) }) : t("panelBoardsOf", { n: String(drawing.position), total: String(drawing.total) });
    const design = designs.find((candidate) => candidate.slug === drawing.slug);
    const noun = design?.kind === "wireframe" || design?.kind === "prototype" ? t(`panelNoun_${design.kind}`) : t("panelNoun_design");
    const text = creating ? t("panelSayDrawing", { design: drawing.title, kind: noun }) : t("panelSayRevising", { design: drawing.title });
    const whoText = `${t(creating ? "panelAgentDrawing" : "panelAgentRevising", { agent: name })} · ${elapsed(agent.since, now)}`;
    const key = `${status.ws}|${drawing.slug}|${drawing.mode}`;
    const updatedAt = design?.updatedAt ?? 0;
    const kept = host.firstElementChild as HTMLElement | null;
    if (kept?.dataset.drawing === key) {
      const who = kept.querySelector(".who")!;
      who.querySelector(".text")!.textContent = whoText;
      who.querySelector(".side")!.textContent = side;
      if (kept.querySelector(".say")!.textContent !== text) kept.querySelector(".say")!.replaceWith(say(text, drawing.title));
      checklist(kept.querySelector<HTMLElement>(".tl"), status.ws, drawing.slug, updatedAt, drawing.artboards);
      // The buttons and the Stop message change on their own (pending, failed), so they are made again; they hold no frame.
      kept.querySelector(".acts")!.remove();
      kept.querySelector(".stopfail")?.remove();
      kept.append(...liveFooter(input, actions, drawing.slug));
      return;
    }
    host.replaceChildren();
    const card = el("section", "banner live");
    card.dataset.drawing = key;
    const who = el("div", "who");
    who.insertAdjacentHTML("afterbegin", SPINNER);
    who.append(el("span", "text", whoText));
    who.append(el("span", "side num", side));
    card.append(who, say(text, drawing.title), checklist(null, status.ws, drawing.slug, updatedAt, drawing.artboards), ...liveFooter(input, actions, drawing.slug));
    host.append(card);
    return;
  }

  host.replaceChildren();

  if (banner.kind === "review" && input.dismissed !== bannerKey(status)) {
    const card = el("section", "banner needs");
    const who = el("div", "who");
    const mark = el("span", "text marked");
    mark.innerHTML = agentMark(agent.agent);
    // When the agent finished: when its state began while it reads done; otherwise when the design it reviewed last changed.
    const finished = agent.state === "done" && agent.since !== null ? agent.since : reviewedAt(designs, banner.slug);
    mark.append(finished !== null ? t("panelFinished", { agent: name, when: ago(finished, now) }) : name);
    who.append(mark);
    if (banner.round !== null) who.append(el("span", "side num", t("panelRound", { n: String(banner.round) })));
    const acts = el("div", "acts");
    const slug = banner.slug;
    acts.append(button(t("panelReview"), "eye", true, () => (slug ? actions.open(slug) : actions.openCanvas())), button(t("panelLater"), null, false, () => actions.later(bannerKey(status))));
    card.append(who, say(banner.text, titleOf(slug)), acts);
    host.append(card);
    return;
  }

  if (banner.kind === "needs-answer") {
    const card = el("section", "banner needs");
    const who = el("div", "who");
    who.innerHTML = agentMark(agent.agent);
    who.append(el("span", "text", name));
    card.append(who, say(banner.text, null));
    host.append(card);
    return;
  }

  // The agent is working, but not on a design we can tell.
  if (agent.state === "working") {
    const card = el("section", "banner live");
    const who = el("div", "who");
    who.insertAdjacentHTML("afterbegin", SPINNER);
    who.append(el("span", "text", `${name} · ${elapsed(agent.since, now)}`));
    card.append(who, say(banner.text, null));
    host.append(card);
    return;
  }

  host.append(facts(banner.kind === "facts" ? banner.text : factsText(status), agent.state !== "none"));
}
