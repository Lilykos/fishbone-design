// The cards about the agent, drawn from the workspace's `dc.status`: the Working card (the checklist of artboards while the
// agent draws, a revision's progress, "Sent to" after Create, the agent working on something unnamed) and the callout when
// the agent needs an answer. What waits for the person (a review, comments to send) is the Needs you callout in the list.
// Nothing is drawn when nothing is happening: the headline says what happened last.
import type { DrawingBoard, HomeDesign, WorkspaceStatus } from "../shared/protocol";
import { t } from "../editor/i18n";
import { ago, agentMark, el, icon } from "./home-dom";
import { previewSlot, setPreview } from "./home-boards";

export interface BannerActions {
  /** Open the canvas on a design. */
  open(slug: string): void;
  /** Ask the agent drawing here to stop its turn. */
  stop(): void;
}

export interface BannerInput {
  status: WorkspaceStatus;
  /** The workspace's designs. */
  designs: readonly HomeDesign[];
  now: number;
  /** Stop was pressed and the agent has not stopped yet; or the last try failed. */
  stop?: { pending: boolean; failed: boolean; /** The agent is in another workspace Orca would not open: its name, or "" when unknown. Absent for any other failure. */ elsewhere?: string };
}

/** What identifies a banner: when it changes (a new sentence, another design, another round) a dismissed Later comes back. */
export const bannerKey = (status: WorkspaceStatus): string => `${status.ws}|${status.banner.kind}|${status.banner.slug ?? ""}|${status.banner.round ?? ""}|${status.banner.text}`;

/** A card's title row (UI guide §5.2): a 14px icon, the title, and at most one control pushed right: here the agent. */
export function titleRow(iconHtml: string, title: string, agent?: { mark: string; name: string }): HTMLElement {
  const row = el("div", "st");
  row.insertAdjacentHTML("afterbegin", iconHtml);
  row.append(el("h2", "", title));
  if (agent) {
    const push = el("span", "push muted");
    push.insertAdjacentHTML("afterbegin", agent.mark);
    push.append(agent.name);
    row.append(push);
  }
  return row;
}

/** The ring that turns while the agent works: an open arc, 14px, in the info ink. */
export const workingMark = (): string => '<svg class="spin info" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';

/** The sentence with the design's name in bold, when the sentence names it. */
function say(text: string, title: string | null): HTMLElement {
  const node = el("p", "say");
  node.setAttribute("role", "status");
  const at = title ? text.indexOf(title) : -1;
  if (title && at >= 0) node.append(text.slice(0, at), el("b", "", title), text.slice(at + title.length));
  else node.textContent = text;
  return node;
}

function button(label: string, iconName: "eye" | "stop" | null, onClick: () => void): HTMLButtonElement {
  const node = el("button", "btn raised sm");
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
  mark.innerHTML = board.state === "done" ? icon("check", 14) : board.state === "active" ? workingMark() : icon("circle", 14);
  row.append(mark, previewSlot(board), el("span", "t"), el("span", "when"));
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
  row.querySelector(".when")!.textContent = board.state === "active" ? state : "";
  row.title = `${board.title}: ${state}`;
  row.setAttribute("aria-label", `${board.title}, ${state}`);
  setPreview(row.querySelector<HTMLElement>(".bthumb")!, ws, slug, updatedAt, board);
}

/**
 * The checklist of artboards: done, being drawn, still to come. Given the list it drew last time, it updates the rows in
 * place, so a row keeps its preview when the card is painted again; a row whose artboard changed state is made again.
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

/** The segmented bar (UI guide §5.5): one segment per artboard, done in the accent, the one being drawn lit in the info colour. */
function bar(node: HTMLElement | null, artboards: readonly DrawingBoard[], label: string): HTMLElement {
  const host = node ?? el("div", "bar");
  host.setAttribute("role", "progressbar");
  host.setAttribute("aria-label", label);
  host.setAttribute("aria-valuemin", "0");
  host.setAttribute("aria-valuemax", String(artboards.length));
  host.setAttribute("aria-valuenow", String(artboards.filter((board) => board.state === "done").length));
  while (host.children.length > artboards.length) host.lastElementChild!.remove();
  artboards.forEach((board, at) => {
    const segment = (host.children[at] as HTMLElement | undefined) ?? host.appendChild(el("i"));
    segment.className = board.state === "done" ? "done" : board.state === "active" ? "work" : "";
  });
  return host;
}

/** Two stat tiles (UI guide §5.4): what is done of what, and since when. */
function tiles(host: HTMLElement | null, first: { label: string; value: string }, started: string): HTMLElement {
  const node = host ?? el("div", "tiles");
  const make = (iconName: "grid" | "clock", label: string, value: string, at: number): void => {
    let tile = node.children[at] as HTMLElement | undefined;
    if (!tile) {
      tile = el("div", "tile");
      const square = el("span", "sq tone info");
      square.innerHTML = icon(iconName, 13);
      const text = el("span");
      text.append(el("span", "fb-label"), el("br"), el("span", "v num"));
      tile.append(square, text);
      node.append(tile);
    }
    tile.querySelector(".fb-label")!.textContent = label;
    tile.querySelector(".v")!.textContent = value;
  };
  make("grid", first.label, first.value, 0);
  make("clock", t("panelTileStarted"), started, 1);
  return node;
}

/** Watch on canvas, then Stop when the worker can stop the agent (busy while Stop is pending). The buttons are updated in place, not made again, so a button with focus keeps it while the status changes. */
function paintButtons(acts: HTMLElement, input: BannerInput, actions: BannerActions, slug: string): void {
  if (!acts.firstElementChild) acts.append(button(t("panelWatch"), "eye", () => actions.open(slug)));
  let stop = acts.querySelector<HTMLButtonElement>(".stop");
  if (!input.status.canStop) {
    stop?.remove();
    return;
  }
  if (!stop) {
    stop = button(t("panelStop"), "stop", () => actions.stop());
    stop.classList.add("stop");
    acts.append(stop);
  }
  const pending = input.stop?.pending === true;
  const label = pending ? t("panelStopping") : t("panelStop");
  if (stop.lastChild!.textContent !== label) stop.lastChild!.textContent = label;
  stop.classList.toggle("busy", pending);
  if (pending) stop.setAttribute("aria-disabled", "true");
  else stop.removeAttribute("aria-disabled");
}

/** When a Stop failed, the reason as an alert; it follows the buttons. */
function stopFailure(input: BannerInput): HTMLElement | null {
  if (!input.status.canStop || !input.stop?.failed || input.stop.pending) return null;
  const { elsewhere } = input.stop;
  const failed = el("p", "stopfail", elsewhere === undefined ? t("panelStopFailed") : elsewhere ? t("panelStopFailedAt", { workspace: elsewhere }) : t("panelStopFailedElsewhere"));
  failed.setAttribute("role", "alert");
  return failed;
}

/** The card's buttons and its Stop failure, for a new card. */
function liveFooter(input: BannerInput, actions: BannerActions, slug: string): HTMLElement[] {
  const acts = el("div", "acts");
  paintButtons(acts, input, actions, slug);
  const failed = stopFailure(input);
  return failed ? [acts, failed] : [acts];
}

/** The Working card shell: the title row with the agent, then a body of `children`. */
function workingCard(name: string, agentKind: string | null, ...children: HTMLElement[]): HTMLElement {
  const card = el("section", "card working");
  card.setAttribute("aria-label", t("panelWorking"));
  const body = el("div", "wk");
  body.append(...children);
  card.append(titleRow(workingMark(), t("panelWorking"), { mark: agentMark(agentKind), name }), body);
  return card;
}

/** Whether an agent of the workspace needs an answer from the person: the banner says so, or the attention summary's agent does. */
export const asksAnswer = (status: WorkspaceStatus): boolean => status.banner.kind === "needs-answer" || status.agent.state === "needs-answer";

/** The agent on the design run; older workers say nothing about the run, and the workspace's agent is the one drawing then. */
export const runnerOf = (status: WorkspaceStatus): WorkspaceStatus["agent"] | null =>
  status.run !== undefined ? status.run : status.agent.state === "working" ? status.agent : null;

/** The callout when an agent of the workspace needs an answer; kept when it says the same, so it does not enter again. */
function answerCallout(kept: Element | null, text: string, agent: { agent: string | null; name: string }): HTMLElement {
  const key = `${agent.agent ?? ""}|${agent.name}|${text}`;
  if (kept instanceof HTMLElement && kept.dataset.answer === key) return kept;
  const card = el("section", "card callout tone warning");
  card.dataset.answer = key;
  card.setAttribute("aria-label", t("panelNeedsYou"));
  const body = el("div", "wk");
  body.append(say(text, null));
  card.append(titleRow(icon("msgDot", 14), t("panelNeedsYou"), { mark: agentMark(agent.agent), name: agent.name }), body);
  return card;
}

/**
 * Paints the cards about the agent into `host`: nothing when the agent is idle. The design run (the Working card, named
 * after the agent drawing, with its Stop) and the workspace's attention (another agent that needs an answer) are separate
 * cards, so one never takes the other's name or button.
 */
export function renderBanner(host: HTMLElement, input: BannerInput, actions: BannerActions): void {
  const { status, designs, now } = input;
  const { banner, agent, drawing } = status;
  const name = agent.name || t("bannerAgentFallback");
  const runner = runnerOf(status);
  const answer = asksAnswer(status) ? { text: banner.kind === "needs-answer" ? banner.text : t("bannerNeedsAnswer", { agent: name }), agent: agent.agent, name } : null;
  // Drawing or revising: the checklist, with a way to watch it on the canvas, and Stop when the worker can stop the agent.
  // The card is kept while the same design is drawn: its previews are frames of the artboards, and a frame moved or made again would load its page again.
  if (drawing && runner?.state === "working") {
    const runName = runner.name || t("bannerAgentFallback");
    const creating = drawing.mode === "creating";
    const first = drawing.comments
      ? { label: t("panelTileComments"), value: t("panelTileOf", { n: String(drawing.comments.done), total: String(drawing.comments.total) }) }
      : { label: t("panelTileArtboards"), value: t("panelTileOf", { n: String(drawing.position), total: String(drawing.total) }) };
    const barLabel = drawing.comments ? t("panelProgressCommentsLabel", { done: String(drawing.comments.done), total: String(drawing.comments.total) }) : t("panelProgressLabel", { n: String(drawing.position), total: String(drawing.total) });
    const design = designs.find((candidate) => candidate.slug === drawing.slug);
    const noun = design?.kind === "wireframe" || design?.kind === "prototype" ? t(`panelNoun_${design.kind}`) : t("panelNoun_design");
    const text = creating ? t("panelSayDrawing", { design: drawing.title, kind: noun }) : t("panelSayRevising", { design: drawing.title });
    const started = ago(runner.since ?? now, now);
    const key = `${status.ws}|${drawing.slug}|${drawing.mode}`;
    const updatedAt = design?.updatedAt ?? 0;
    const kept = host.firstElementChild as HTMLElement | null;
    const keptAnswer = kept?.nextElementSibling ?? null;
    if (kept?.dataset.drawing === key) {
      kept.querySelector(".st .push")!.lastChild!.textContent = runName;
      if (kept.querySelector(".say")!.textContent !== text) kept.querySelector(".say")!.replaceWith(say(text, drawing.title));
      tiles(kept.querySelector<HTMLElement>(".tiles"), first, started);
      bar(kept.querySelector<HTMLElement>(".bar"), drawing.artboards, barLabel);
      checklist(kept.querySelector<HTMLElement>(".tl"), status.ws, drawing.slug, updatedAt, drawing.artboards);
      // The buttons change on their own (pending, failed): they are updated in place, so a focused button keeps its focus, and only the Stop failure is made again.
      paintButtons(kept.querySelector<HTMLElement>(".acts")!, input, actions, drawing.slug);
      kept.querySelector(".stopfail")?.remove();
      const failed = stopFailure(input);
      if (failed) kept.querySelector(".wk")!.append(failed);
      const callout = answer ? answerCallout(keptAnswer, answer.text, answer) : null;
      if (callout !== keptAnswer) keptAnswer?.remove();
      if (callout && callout !== keptAnswer) host.append(callout);
      return;
    }
    host.replaceChildren();
    const card = workingCard(runName, runner.agent, say(text, drawing.title), tiles(null, first, started), bar(null, drawing.artboards, barLabel), checklist(null, status.ws, drawing.slug, updatedAt, drawing.artboards), ...liveFooter(input, actions, drawing.slug));
    card.dataset.drawing = key;
    host.append(card);
    if (answer) host.append(answerCallout(null, answer.text, answer));
    return;
  }

  if (answer) {
    host.replaceChildren(answerCallout(host.firstElementChild, answer.text, answer));
    return;
  }

  host.replaceChildren();
  // The agent is working, but not on a design we can tell.
  if (agent.state === "working") host.append(workingCard(name, agent.agent, say(banner.text, null)));
}
