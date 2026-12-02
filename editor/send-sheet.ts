// Orca: before anything reaches an agent, the person sees the exact request and who gets it.
// UP sent straight to the panel's own agent; Orca editors have none, and a workspace may run
// several agents, or none.
import type { AgentRow, RequestKind } from "../shared/protocol";
import { button, el } from "./dom";
import { icon } from "./icons";
import { t } from "./i18n";

/** The option value that resumes the design's recorded agent session (the worker does the resume). */
export const RESUME = "__resume__";

/** After this long, Cancel stops waiting for a send that has not come back (its request may still arrive). */
export const PATIENCE_MS = 10_000;

export interface SheetModel {
  options: { terminalId: string; label: string }[];
  selected: string | null;
  canSend: boolean;
  offerLaunch: boolean;
  /** The agent kind to resume when the design's recorded session is not running; else null. */
  resume: string | null;
}

/** An agent's name in the picker: its title, its kind, a short id that tells twin terminals apart. */
function agentLabel(row: AgentRow, drewThis: boolean): string {
  const name = row.title ?? row.agent!;
  const parts = [name];
  if (row.agent && row.agent !== name) parts.push(row.agent);
  parts.push(`#${row.terminalId!.slice(-4)}`);
  if (drewThis) parts.push(t("sendSheetDrew"));
  if (row.state === "working") parts.push(t("sendSheetWorking"));
  return parts.join(" · ");
}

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
  if (resume) {
    const name = resume.charAt(0).toUpperCase() + resume.slice(1);
    options.unshift({ terminalId: RESUME, label: t("sendSheetResume", { agent: name }) });
  }
  const selected = running?.terminalId ?? (resume ? RESUME : agents.length === 1 ? agents[0]!.terminalId : null);
  return { options, selected, canSend: selected !== null, offerLaunch: options.length === 0, resume };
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
  rows: readonly AgentRow[];
  preferred: string | null;
  onSend(terminalId: string): Promise<void>;
  onLaunch(agent: string): Promise<void>;
}

const TITLES: Record<RequestKind, string> = {
  comments: "sendSheetTitleComments",
  tweaks: "sendSheetTitleTweaks",
  "apply-tweaks": "sendSheetTitleApplyTweaks",
  new: "sendSheetTitleBrief",
};

/** Swaps a button's content for a pulsing dot and a busy label; `restore` puts its own content back. */
function showBusy(control: HTMLButtonElement, label: string): Node[] {
  const idle = [...control.childNodes].map((node) => node.cloneNode(true));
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

/** Shows the sheet; resolves true once sent or launched, false when cancelled. */
export function openSendSheet(options: SheetOptions): Promise<boolean> {
  const model = sheetModel(options.rows, options.preferred);
  const state = sheetState();
  // Focus goes back to whatever opened the sheet (the Send button) when it closes.
  const returnFocus = document.activeElement as HTMLElement | null;
  return new Promise((resolve) => {
    const veil = el("div", "dc-sheet-veil");
    const sheet = el("div", "dc-sheet");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-labelledby", "dc-sheet-title");
    veil.append(sheet);
    let settled = false;
    let patience: ReturnType<typeof setTimeout> | undefined;
    const finish = (done: boolean) => {
      settled = true;
      clearTimeout(patience);
      veil.remove();
      returnFocus?.focus?.();
      resolve(done);
    };
    const close = (done: boolean) => {
      if (done || state.requestClose()) finish(done);
    };

    const title = el("h3", "", t(TITLES[options.kind ?? "comments"]));
    title.id = "dc-sheet-title";
    const subline = el("div", "dc-hint");
    const queued = el("div", "dc-hint", t("sendSheetBusy"));
    const waiting = el("div", "dc-hint", t("sendSheetWaiting"));
    const error = el("div", "dc-error");
    error.setAttribute("role", "alert");
    error.hidden = true;
    waiting.hidden = true;
    queued.hidden = true;
    sheet.append(title, subline, el("pre", "", options.text), el("div", "dc-hint", t("sendSheetHint")), queued, waiting, error);
    const row = el("div", "dc-row");
    const cancel = button(t("cancel"), null, () => close(false));

    // Runs one action. Cancel stays disabled for PATIENCE_MS; then it can abandon the wait, and a late
    // result is ignored. On failure the message sits above the buttons and focus goes back to the button.
    const run = async (control: HTMLButtonElement, busyLabel: string, select: HTMLSelectElement | null, action: () => Promise<void>) => {
      const idle = showBusy(control, busyLabel);
      control.disabled = true;
      cancel.disabled = true;
      if (select) select.disabled = true;
      sheet.setAttribute("aria-busy", "true");
      state.busy = true;
      error.hidden = true;
      patience = setTimeout(() => {
        state.busy = false;
        cancel.disabled = false;
        waiting.hidden = false;
      }, PATIENCE_MS);
      try {
        await action();
        if (!settled) finish(true);
      } catch (failure) {
        if (settled) return;
        clearTimeout(patience);
        state.busy = false;
        sheet.removeAttribute("aria-busy");
        waiting.hidden = true;
        showIdle(control, idle);
        control.disabled = false;
        cancel.disabled = false;
        if (select) select.disabled = false;
        error.innerHTML = icon("alert");
        error.append(document.createTextNode(t("sendSheetFailed", { error: failure instanceof Error ? failure.message : String(failure) })));
        error.hidden = false;
        control.focus();
      }
    };

    if (model.offerLaunch) {
      row.append(el("span", "dc-hint", t("sendSheetNoAgent")), el("span", "dc-spacer"), cancel);
      const launch = button(t("sendSheetLaunch"), "sparkles", () => void run(launch, t("sendSheetStarting"), null, () => options.onLaunch("claude")), "dc-btn dc-primary");
      row.append(launch);
    } else {
      const select = el("select");
      select.id = "dc-sheet-agent";
      const agentName = el("label", "dc-hint", t("sendSheetTo"));
      agentName.setAttribute("for", select.id);
      if (!model.selected) select.append(new Option(t("sendSheetChoose"), "", true, true));
      for (const option of model.options) select.append(new Option(option.label, option.terminalId, false, option.terminalId === model.selected));
      const send = button(t("sendSheetSend"), "send", () => void run(send, t("sendSheetSending"), select, () => options.onSend(select.value)), "dc-btn dc-primary");
      send.disabled = !model.canSend;
      // The picked agent's name under the title, and the note when it is busy with another task.
      const update = () => {
        const picked = options.rows.find((candidate) => candidate.terminalId === select.value);
        send.disabled = !select.value;
        subline.textContent = picked ? t("sendSheetGoesTo", { agent: picked.title ?? picked.agent ?? "" }) : "";
        queued.hidden = picked?.state !== "working";
      };
      select.addEventListener("change", update);
      update();
      row.append(agentName, select, cancel, send);
    }
    sheet.append(row);
    veil.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Escape") close(false);
      else if (event.key === "Tab") cycleFocus(event, sheet);
    });
    options.host.append(veil);
    (sheet.querySelector("select, .dc-primary") as HTMLElement | null)?.focus();
  });
}

/** Keeps Tab and Shift+Tab inside the sheet: from its last control to its first, and back. */
function cycleFocus(event: KeyboardEvent, sheet: HTMLElement): void {
  const stops = [...sheet.querySelectorAll<HTMLElement>("button:not(:disabled), select:not(:disabled)")];
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !sheet.contains(active as Node))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !sheet.contains(active as Node))) {
    event.preventDefault();
    first.focus();
  }
}
