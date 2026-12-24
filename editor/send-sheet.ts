// Orca: before anything reaches an agent, the person sees the exact request and who gets it.
// UP sent straight to the panel's own agent; Orca editors have none, and a workspace may run
// several agents, or none.
import type { Anchor, Comment, Manifest } from "../shared/design";
import { agentKindName } from "../shared/agent-name";
import type { AgentRow, RequestKind } from "../shared/protocol";
import { DEFAULT_AGENTS, type DefaultAgent } from "../shared/settings";
import { button, el } from "./dom";
import { describeFailure } from "./errors";
import { EXPLORE_MAX } from "../shared/prompts";
import { holdModal } from "./modal";
import { claudeMark, icon } from "./icons";
import { t } from "./i18n";

/** The option value that resumes the design's recorded agent session (the worker does the resume). */
export const RESUME = "__resume__";
const START_PREFIX = "__start__:";
const PICK_AGENT = "__pick_agent__";
const START_AGENTS = DEFAULT_AGENTS.filter((agent) => agent !== "ask");

export interface SheetModel {
  options: { terminalId: string; label: string }[];
  selected: string | null;
  canSend: boolean;
  offerLaunch: boolean;
  /** The agent kind to resume when the design's recorded session is not running; else null. */
  resume: string | null;
}

/** An agent's name in the picker: its kind, then a short id that tells twin terminals apart. */
function agentLabel(row: AgentRow, drewThis: boolean): string {
  const parts = [row.agent ? agentKindName(row.agent) : t("sendSheetTo")];
  if (row.terminalId) parts.push(`#${row.terminalId.slice(-4)}`);
  if (drewThis) parts.push(t("sendSheetDrew"));
  if (row.state === "working") parts.push(t("sendSheetWorking"));
  return parts.join(" · ");
}

const capitalised = agentKindName;

/**
 * Which agents to offer and which one is chosen at first: the recorded session (resumed when it is
 * not running, spec fix 9), else a lone agent.
 */
export function sheetModel(rows: readonly AgentRow[], preferred: string | null): SheetModel {
  const agents = rows.filter((row) => row.agent && row.terminalId);
  const at = preferred ? preferred.indexOf(":") : -1;
  const recordedAgent = at > 0 ? preferred!.slice(0, at) : null;
  const session = at > 0 ? preferred!.slice(at + 1) : null;
  const running = agents.find((row) => session && row.sessionId === session);
  const options = agents.map((row) => ({ terminalId: row.terminalId!, label: agentLabel(row, row === running) }));
  const resume = !running && recordedAgent && session ? recordedAgent : null;
  if (resume) options.unshift({ terminalId: RESUME, label: t("sendSheetResume", { agent: capitalised(resume) }) });
  const selected = running?.terminalId ?? (resume ? RESUME : agents.length === 1 ? agents[0]!.terminalId : null);
  return { options, selected, canSend: selected !== null, offerLaunch: options.length === 0, resume };
}

/** The name of the agent a model preselects, for the line that says where a request goes. */
export function pickedName(model: SheetModel, rows: readonly AgentRow[], terminalId: string | null): string | null {
  if (!terminalId) return null;
  if (terminalId === RESUME && model.resume) return capitalised(model.resume);
  const row = rows.find((candidate) => candidate.terminalId === terminalId);
  return row ? (row.agent ? agentKindName(row.agent) : null) : null;
}

/** Where a request goes, in words: the first line of the send sheet. */
export function sendLead(model: SheetModel, rows: readonly AgentRow[], terminalId: string | null): string {
  if (model.offerLaunch) {
    const start = START_AGENTS.find((agent) => terminalId === `${START_PREFIX}${agent}`) ?? "claude";
    return t("sendSheetLeadNew", { agent: agentTitle(start) });
  }
  if (terminalId === RESUME && model.resume) return t("sendSheetLeadResume", { agent: capitalised(model.resume) });
  const name = pickedName(model, rows, terminalId);
  return name ? t("sendSheetLead", { agent: name }) : t("sendSheetLeadChoose");
}

/**
 * The batch of comments in a designer's words: how many, on which design (and artboard, when they all
 * share one), then each pin's number, place and note. Nothing here names a file, a tag or a command.
 */
export function commentsSummary(manifest: Manifest | null, comments: readonly Comment[], nameOf: (anchor: Anchor) => string): string {
  const design = manifest?.title ?? t("sendSummaryFallback");
  const artboards = new Set(comments.map((comment) => comment.anchor.artboardId));
  const titleOf = (id: string) => manifest?.artboards.find((board) => board.id === id)?.title ?? id;
  const only = artboards.size === 1 ? titleOf(comments[0]!.anchor.artboardId) : null;
  const where = only ? t("sendSummaryWhere", { design, artboard: only }) : design;
  const head = t(comments.length === 1 ? "sendSummary_one" : "sendSummary_other", { count: String(comments.length), where });
  const items = comments.map((comment) => {
    const place = only ? nameOf(comment.anchor) : `${titleOf(comment.anchor.artboardId)} · ${nameOf(comment.anchor)}`;
    return `#${comment.number} · ${place}\n    ${comment.body.replace(/\n/g, "\n    ")}`;
  });
  return [head, "", ...items].join("\n");
}

/** Where a new design goes, for the New design card: the same agent choice as the send sheet. */
export function newDesignTarget(rows: readonly AgentRow[], workspaceName: string | null, defaultAgent: DefaultAgent = "claude"): string {
  const model = sheetModel(rows, null);
  const where = workspaceName ?? "";
  if (model.offerLaunch) {
    if (defaultAgent === "ask") return t("newDesignTargetChoose");
    const agent = agentTitle(defaultAgent);
    return workspaceName ? t("newDesignTargetNew", { agent, workspace: where }) : t("sendSheetLeadNew", { agent });
  }
  const name = pickedName(model, rows, model.selected);
  if (name) return t("sendSheetLead", { agent: name });
  return t("newDesignTargetChoose");
}

/** Whether the sheet may close: not while it is sending or starting an agent (that would lose track of it). */
export function sheetState(): { busy: boolean; requestClose(): boolean } {
  return {
    busy: false,
    requestClose() {
      return !this.busy;
    },
  };
}

export interface SheetOptions {
  host: HTMLElement;
  text: string;
  /** What is sent: names the sheet ("Send these comments to Claude"). Comments when not given. */
  kind?: RequestKind;
  /** The person's own words, shown in place of `text`. The full request always sits behind a disclosure. */
  summary?: string;
  /** Fact labels and values shown in a row under the title (Comments, Design, Artboard). */
  facts?: Array<[string, string]>;
  /** Variants: the person picks 2 or 3 and may say what to explore; `compose` makes the request from them. The request shown is rewritten as they choose. */
  variants?: { count: number; explore: string; compose(count: number, explore: string): string; /** The most the design has room for (2 or 3). */ max?: number };
  /** Hears the request's text whenever the choices above rewrite it, so what is sent is what the person last saw. */
  onText?(text: string): void;
  /** One line under the title that tells without blocking (a build's open comments). */
  note?: string;
  /** The exact request is shown open, not behind "Show what the agent will read". */
  showRequest?: boolean;
  /** Called once the person confirms in the sheet, as the send or launch starts. */
  onConfirm?(): void;
  rows: readonly AgentRow[];
  preferred: string | null;
  /** The terminal the person already picked beside the Send button, when it is one of the options. */
  choose?: string;
  defaultAgent?: DefaultAgent;
  onSend(terminalId: string): Promise<void>;
  onLaunch(agent: string): Promise<void>;
  onPickAgent?(): Promise<boolean>;
}

const TITLES: Record<RequestKind, string> = {
  comments: "sendSheetTitleComments",
  tweaks: "sendSheetTitleTweaks",
  "apply-tweaks": "sendSheetTitleApplyTweaks",
  fix: "sendSheetTitleFix",
  new: "sendSheetTitleBrief",
  variants: "sendSheetTitleVariants",
  build: "sendSheetTitleBuild",
};

/** Swaps a button's content for a pulsing dot and a busy label; `restore` puts its own content back. */
function showBusy(control: HTMLButtonElement, label: string): Node[] {
  const idle = [...control.childNodes];
  const dot = el("span", "dc-dot");
  dot.setAttribute("aria-hidden", "true");
  control.textContent = "";
  control.append(dot, document.createTextNode(label));
  return idle;
}

function showIdle(control: HTMLButtonElement, idle: Node[]): void {
  control.textContent = "";
  control.append(...idle);
}

/** How many variants, and what to explore: each change makes the request again and hands it to `show`. */
function variantsControls(choice: NonNullable<SheetOptions["variants"]>, show: (text: string) => void): HTMLElement {
  const box = el("div", "dc-variants");
  const max = choice.max === 2 ? 2 : 3;
  let count = choice.count === 3 && max === 3 ? 3 : 2;
  const group = el("div", "dc-variants-count");
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", t("variantsCount"));
  const input = el("input", "dc-variants-explore") as HTMLInputElement;
  input.type = "text";
  input.id = "dc-variants-explore";
  input.maxLength = EXPLORE_MAX;
  input.value = choice.explore;
  input.placeholder = t("variantsExplorePlaceholder");
  const label = el("label", "", t("variantsExplore"));
  label.setAttribute("for", input.id);
  const again = () => show(choice.compose(count, input.value));
  const radios = [2, 3].map((value) => {
    const radio = el("button", "dc-variants-option", t(value === 2 ? "variantsTwo" : "variantsThree"));
    radio.setAttribute("type", "button");
    radio.setAttribute("role", "radio");
    radio.dataset.count = String(value);
    // A design holds 48 artboards: a count it has no room for is shown, but can't be picked.
    if (value > max) radio.disabled = true;
    radio.addEventListener("click", () => select(value));
    return radio;
  });
  const select = (value: number, rewrite = true) => {
    count = value;
    for (const radio of radios) {
      const on = Number(radio.dataset.count) === count;
      radio.setAttribute("aria-checked", String(on));
      // One tab stop for the group; the arrow keys move inside it.
      radio.tabIndex = on ? 0 : -1;
      radio.classList.toggle("dc-on", on);
    }
    if (rewrite) again();
  };
  group.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    if (max === 2) return;
    select(count === 2 ? 3 : 2);
    radios.find((radio) => Number(radio.dataset.count) === count)?.focus();
  });
  input.addEventListener("input", again);
  group.append(...radios);
  const countField = el("div", "dc-variants-field");
  const countLabel = el("span", "dc-variants-legend", t("variantsCount"));
  countField.append(countLabel, group);
  const exploreField = el("div", "dc-variants-field");
  exploreField.append(label, input);
  box.append(countField, exploreField);
  // The request already shows the first choice; only a change by the person rewrites it.
  select(count, false);
  return box;
}

/** Shows the sheet; resolves true once sent or launched, false when cancelled. */
export function openSendSheet(options: SheetOptions): Promise<boolean> {
  const model = sheetModel(options.rows, options.preferred);
  if (options.choose && model.options.some((option) => option.terminalId === options.choose)) {
    model.selected = options.choose;
    model.canSend = true;
  }
  const state = sheetState();
  return new Promise((resolve) => {
    const veil = el("div", "dc-sheet-veil");
    const sheet = el("div", "dc-sheet");
    sheet.tabIndex = -1;
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-labelledby", "dc-sheet-title");
    veil.append(sheet);
    // Set once the sheet is shown: the page behind it inert until it closes, and focus back to whatever opened it (the Send button).
    let release = () => {};
    const finish = (done: boolean) => {
      veil.remove();
      release();
      resolve(done);
    };
    const close = (done: boolean) => {
      if (done || state.requestClose()) finish(done);
    };

    const title = el("h3", "", t(TITLES[options.kind ?? "comments"]));
    title.id = "dc-sheet-title";
    const subline = el("div", "dc-lead");
    const queued = el("div", "dc-hint");
    // Always in the DOM, so a screen reader announces the error when it is filled in.
    const error = el("div", "dc-error");
    error.setAttribute("role", "alert");
    queued.hidden = true;
    const head = el("div", "dc-sheet-head");
    head.append(title, subline);
    sheet.append(head);
    if (options.facts?.length) {
      const facts = el("div", "dc-facts");
      for (const [label, value] of options.facts) {
        const fact = el("span", "dc-fact");
        fact.append(el("span", "dc-fact-label", label), el("span", "dc-fact-value", value));
        facts.append(fact);
      }
      sheet.append(facts);
    }
    if (options.note) {
      const note = el("div", "dc-sheet-note", options.note);
      note.setAttribute("role", "status");
      sheet.append(note);
    }
    if (options.variants) sheet.append(variantsControls(options.variants, (text) => {
      request.textContent = text;
      options.onText?.(text);
    }));
    // What the agent reads, in plain words when there is a summary; the request itself (file names, commands) is one click away.
    if (options.summary) sheet.append(el("pre", "", options.summary));
    const request = el("pre", "", options.text);
    const full = el("details");
    if (options.showRequest) full.open = true;
    full.append(el("summary", "", t("sendSheetFull")), request);
    const discs = el("div", "dc-discs");
    discs.append(full);
    sheet.append(discs);
    // The file-path explanation is for the curious: plain words, behind a disclosure.
    const how = el("details", "dc-how");
    how.append(el("summary", "", t("sendSheetHow")), el("p", "", t("sendSheetHint")));
    discs.append(how);
    sheet.append(queued);
    const row = el("div", "dc-sheet-acts");
    const cancel = button(t("cancel"), null, () => close(false), "dc-btn dc-ghost");

    // Runs one action. Cancel and Escape stay blocked until it settles: a send that is cancelled but
    // still delivered would be sent again. The sheet takes focus while it waits, so Tab stays inside.
    // On failure the message sits above the buttons and focus goes back to the button.
    const run = async (
      control: HTMLButtonElement,
      busyLabel: string,
      select: HTMLSelectElement,
      action: () => Promise<void | boolean>,
      picking: boolean,
    ) => {
      if (!picking) options.onConfirm?.();
      const idle = showBusy(control, busyLabel);
      control.disabled = true;
      cancel.disabled = true;
      select.disabled = true;
      sheet.setAttribute("aria-busy", "true");
      state.busy = true;
      error.textContent = "";
      sheet.focus();
      try {
        const sent = (await action()) !== false;
        if (sent && picking) options.onConfirm?.();
        finish(sent);
      } catch (failure) {
        state.busy = false;
        sheet.removeAttribute("aria-busy");
        showIdle(control, idle);
        control.disabled = false;
        cancel.disabled = false;
        select.disabled = false;
        error.innerHTML = icon("alert");
        error.append(document.createTextNode(t("sendSheetFailed", { error: describeFailure(failure) })));
        control.focus();
      }
    };

    const defaultAgent = options.defaultAgent ?? "claude";
    const selected = model.selected ?? (model.offerLaunch
      ? options.onPickAgent ? PICK_AGENT : defaultAgent !== "ask" ? `${START_PREFIX}${defaultAgent}` : ""
      : "");
    const select = el("select");
    select.id = "dc-sheet-agent";
    const agentName = el("label", "", t("sendSheetTo"));
    agentName.setAttribute("for", select.id);
    // The chosen agent's own mark (guide 3.5) stands before the picker: Claude's, or a terminal for any other.
    const agentMark = el("span", "dc-agent-mark");
    agentMark.setAttribute("aria-hidden", "true");
    if (!selected) select.append(new Option(t("sendSheetChoose"), "", true, true));
    for (const option of model.options) select.append(new Option(option.label, option.terminalId));
    if (options.onPickAgent) select.append(new Option(t("sendSheetPickAgent"), PICK_AGENT));
    else for (const agent of START_AGENTS) {
      select.append(new Option(t("sendSheetNewAgent", { agent: agentTitle(agent) }), `${START_PREFIX}${agent}`));
    }
    select.value = selected;
    const newAgent = () => START_AGENTS.find((agent) => select.value === `${START_PREFIX}${agent}`);
    const send = button("", "send", () => {
      const start = newAgent();
      const target = select.value;
      const picking = target === PICK_AGENT && options.onPickAgent;
      if (picking) void run(send, t("sendSheetPicking"), select, picking, true);
      else void run(send, start ? t("sendSheetStarting", { agent: agentTitle(start) }) : t("sendSheetSending"), select, () =>
        start ? options.onLaunch(start) : options.onSend(target),
      false);
    }, "dc-btn dc-primary");
    // Ctrl+Enter (Cmd+Enter on a Mac) sends from anywhere in the sheet, as it does in the comment box.
    sheet.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || send.disabled) return;
      event.preventDefault();
      send.click();
    });
    const label = send.appendChild(el("span", "dc-send-label"));
    const update = () => {
      const start = newAgent();
      const picked = options.rows.find((candidate) => candidate.terminalId === select.value);
      send.disabled = !select.value;
      const picking = select.value === PICK_AGENT;
      label.textContent = picking ? t("sendSheetChooseAgentAction") : start ? t("sendSheetLaunch", { agent: agentTitle(start) }) : t("sendSheetSend");
      agentMark.innerHTML = picked?.agent === "claude" || (select.value === RESUME && model.resume === "claude") || (select.value.startsWith(START_PREFIX) && select.value.endsWith("claude")) ? claudeMark() : select.value ? icon("terminal") : "";
      subline.textContent = picking
        ? t("sendSheetLeadPickAgent")
        : start ? t("sendSheetLeadNew", { agent: agentTitle(start) })
          : select.value ? sendLead(model, options.rows, select.value) : t("sendSheetLeadChoose");
      // Named for the agent picked, which is the one that is busy.
      queued.textContent = t("sendSheetBusy", { agent: picked?.agent ? agentKindName(picked.agent) : t("bannerAgentFallback") });
      queued.hidden = picked?.state !== "working";
    };
    select.addEventListener("change", update);
    update();
    row.append(cancel, send);
    const field = el("div", "dc-sheet-agent");
    const pick = el("div", "dc-select-row");
    pick.append(agentMark, select);
    field.append(agentName, pick);
    // The error sits just above the buttons.
    sheet.append(field, error, row);
    // Keys pressed in the sheet are the sheet's, never the canvas's shortcuts.
    veil.addEventListener("keydown", (event) => event.stopPropagation());
    options.host.append(veil);
    release = holdModal(veil, sheet, () => close(false));
    (sheet.querySelector("select, .dc-primary") as HTMLElement | null)?.focus();
  });
}

function agentTitle(agent: (typeof START_AGENTS)[number]): string {
  return agent === "codex" ? "Codex" : "Claude";
}
