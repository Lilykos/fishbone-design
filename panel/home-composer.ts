// The composer: what should it be, how finished, and who draws it. It is the panel's "+ New" screen and,
// under the explanation, the first-run screen. Starting a design and importing one live here.
import { CHUNK } from "../shared/protocol";
import { describeFailure } from "../editor/errors";
import { t } from "../editor/i18n";
import { newDesignPrompt } from "../shared/prompts";
import { createStarters } from "../shared/starters-ui";
import { uploadImage } from "../shared/starters";
import { KIND_PLACEHOLDER_KEY, promptKind, START_KINDS, type StartKind } from "../shared/kinds";
import type { Settings } from "../shared/settings";
import { agentKindName } from "../shared/agent-name";
import { agentLabel, agentMark, el, fileToBase64, icon } from "./home-dom";

type Request = (name: string, input: unknown, options?: { timeoutMs: number }) => Promise<any>;

/** What failed after a brief went out: the sentence, and whether Open canvas can try again. */
export interface StartProblem {
  text: string;
  openCanvas: boolean;
}

export interface ComposerDeps {
  request: Request;
  settings(): Settings;
  /** The workspace the picker shows; null until one is chosen. */
  workspace(): string | null;
  workspaceCount(): number;
  /** The slugs the chosen workspace has now: the canvas jumps to the one that appears. */
  knownSlugs(ws: string): string[];
  /** The agent has the request. */
  /** The agent has the brief; `problem` is what failed after it went out (opening the canvas, or noting it for the canvas). */
  started(info: { ws: string; brief: string; known: string[]; agent: string; problem?: StartProblem }): void;
  /** A design was imported: the list should be read again. */
  imported(): Promise<void>;
}

export interface Composer {
  node: HTMLElement;
  focus(): void;
  /** Re-reads what depends on the chosen workspace and the settings. */
  workspaceChanged(): void;
  /** An agent or a terminal came or went: the list of running agents is asked for again (settles quickly, so a burst is one ask). */
  agentsChanged(): void;
  settingsChanged(): void;
  importZip(file: File | null): Promise<void>;
  say(text: string): void;
  fail(text: string): void;
}

const KIND_BLURB: Record<StartKind, string> = { wireframe: "kindBlurb_wireframe", prototype: "kindBlurb_prototype", other: "kindBlurb_other" };
const KIND_TITLE: Record<StartKind, string> = { wireframe: "kind_wireframe", prototype: "highFidelity", other: "kind_other" };

export function createComposer(deps: ComposerDeps): Composer {
  const node = el("div", "composer");
  let kind: StartKind = deps.settings().startKind;
  let kindTouched = false;

  // ---- What should it be? ----
  const briefField = el("div", "field");
  const brief = el("textarea", "ta");
  brief.id = "f-brief";
  brief.placeholder = t(KIND_PLACEHOLDER_KEY[kind]);
  const briefLabel = el("label", "lab", t("panelWhat"));
  briefLabel.htmlFor = brief.id;
  briefField.append(briefLabel, brief);

  // ---- How finished? ----
  const kindField = el("fieldset", "field");
  kindField.append(el("legend", "lab", t("panelHow")));
  const kinds = el("div", "kinds");
  const radios = new Map<StartKind, HTMLInputElement>();
  for (const value of START_KINDS) {
    const label = el("label", `kind${value === "other" ? " wide" : ""}`);
    const input = el("input");
    input.type = "radio";
    input.name = "kind";
    input.value = value;
    input.addEventListener("change", () => {
      kind = value;
      kindTouched = true;
      brief.placeholder = t(KIND_PLACEHOLDER_KEY[value]);
    });
    radios.set(value, input);
    label.append(input, el("i", "rad"), el("b", "", t(KIND_TITLE[value])), el("span", "", t(KIND_BLURB[value])));
    kinds.append(label);
  }
  kindField.append(kinds);
  const syncKind = (): void => {
    for (const [value, input] of radios) input.checked = value === kind;
    brief.placeholder = t(KIND_PLACEHOLDER_KEY[kind]);
  };

  // ---- Something to start from: a template, a screenshot, a web address ----
  const starters = createStarters({
    t,
    brief: { value: () => brief.value, set: (text) => (brief.value = text), focus: () => brief.focus() },
    setKind(next) {
      kind = next;
      kindTouched = true;
      syncKind();
    },
    changed: () => syncActions(),
    idPrefix: "f",
  });
  briefField.append(starters.node);
  starters.attach(node);

  // ---- Who draws it, and go ----
  const agentSelect = el("select");
  agentSelect.id = "f-agent";
  agentSelect.setAttribute("aria-label", t("panelDrawnBy"));
  const agentChip = el("label", "agent");
  const agentText = el("span", "label");
  const agentSub = el("span", "sub");
  agentChip.append(el("span", "mark"), agentText, agentSub);
  agentChip.insertAdjacentHTML("beforeend", icon("chevronDown", 14));
  agentChip.append(agentSelect);
  const agentField = el("div", "field");
  const agentLabelNode = el("label", "lab", t("panelDrawnBy"));
  agentLabelNode.htmlFor = agentSelect.id;
  agentField.append(agentLabelNode, agentChip);
  const create = el("button", "btn pri");
  create.type = "button";
  const createText = el("span", "", t("create"));
  create.append(createText);
  create.title = t("panelCreateHint");
  const go = el("div", "cta");
  go.append(create, el("span", "keys", t("panelCreateHint")));
  const wsHint = el("div", "hint hint-ws");
  const message = el("div", "error");
  message.setAttribute("role", "alert");
  // A success note (an import's title) that clears itself after a few seconds.
  const note = el("div", "hint empty-line");
  note.setAttribute("role", "status");
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  function say(text: string): void {
    note.textContent = text;
    if (noteTimer) clearTimeout(noteTimer);
    noteTimer = setTimeout(() => (note.textContent = ""), 3000);
    (noteTimer as { unref?: () => void }).unref?.();
  }

  const importButton = el("button", "link", t("panelImportZip"));
  importButton.type = "button";
  const alt = el("div", "linkrow alt");
  alt.insertAdjacentHTML("afterbegin", icon("upload", 14));
  alt.append(el("span", "ell", t("panelImportLead")), importButton);
  const picker = el("input");
  picker.type = "file";
  picker.accept = ".zip,application/zip";
  picker.style.display = "none";
  const form = el("div", "form");
  form.append(briefField, kindField, agentField, wsHint, go, message, note);
  node.append(form, alt, picker);

  // A running agent in the chosen workspace, when there is exactly one: the default way to send.
  let running: { terminalId: string; title: string; agent: string | null } | null = null;
  let agentChoice: string | null = null;
  const pickAgent = "native-picker";
  let nativePicker = false;
  let agentsFor = "";
  let loadingAgents = false;
  let agentsAsked = 0;
  const optionLabel = (value: string): string =>
    value === "running" && running ? t("panelRunningShort", { agent: agentKindName(running.agent ?? "agent") })
      : value === pickAgent ? t("sendSheetPickAgent")
        : value ? agentLabel(value) : t("panelChooseAgent");
  function syncAgentChip(): void {
    const value = agentSelect.value;
    // A running agent is its name, and "running" beside it (tells it from a new one); a new one is "New Claude".
    agentText.textContent = value === "running" && running ? agentKindName(running.agent ?? "agent") : optionLabel(value);
    agentSub.textContent = value === "running" && running ? t("panelRunningWord") : "";
    agentChip.title = agentSelect.selectedOptions[0]?.text ?? "";
    const mark = agentChip.querySelector(".mark")!;
    mark.innerHTML = !value || value === pickAgent ? "" : agentMark(value === "running" ? running?.agent : value);
  }
  function renderAgents(): void {
    const { defaultAgent } = deps.settings();
    agentSelect.textContent = "";
    if (running) agentSelect.append(new Option(t("panelRunning", { title: agentKindName(running.agent ?? "agent") }), "running"));
    if (nativePicker) {
      agentSelect.append(new Option(t("sendSheetPickAgent"), pickAgent));
      agentSelect.value = running && agentChoice !== pickAgent ? "running" : pickAgent;
      syncAgentChip();
      return;
    }
    // The default agent from Settings comes first among the new ones; "ask each time" starts on a blank choice instead.
    if (defaultAgent === "ask" && !running && !agentChoice) {
      const blank = new Option(t("panelChooseAgent"), "");
      blank.disabled = true;
      agentSelect.append(blank);
    }
    const preferred: string[] = defaultAgent === "ask" ? [] : [defaultAgent];
    for (const agent of [...preferred, ...["claude", "codex", "gemini", "opencode"].filter((each) => !preferred.includes(each))]) {
      agentSelect.append(new Option(t("panelNewAgent", { agent: agentLabel(agent) }), agent));
    }
    const options = Array.from(agentSelect.options, (option) => option.value);
    // A choice that is gone (the running agent's terminal closed) falls back to the default, and the select stays usable.
    if (agentChoice && !options.includes(agentChoice)) agentChoice = null;
    agentSelect.value = agentChoice ?? options[0]!;
    syncAgentChip();
  }
  agentSelect.addEventListener("change", () => {
    agentChoice = agentSelect.value;
    syncActions();
    syncAgentChip();
  });
  let agentsTimer: ReturnType<typeof setTimeout> | null = null;
  async function loadAgents(): Promise<void> {
    const ws = deps.workspace() ?? "";
    agentsFor = ws;
    loadingAgents = Boolean(ws);
    const asked = ++agentsAsked;
    syncActions();
    let next: typeof running = null;
    let canPick = false;
    if (ws) {
      try {
        const { rows, nativePicker: supported } = await deps.request("dc.agents", { ws });
        canPick = supported === true;
        if (rows.length === 1 && rows[0].terminalId) next = { terminalId: rows[0].terminalId, title: rows[0].title ?? rows[0].agent ?? "agent", agent: rows[0].agent ?? null };
      } catch {
        // No list: the person can still start a new agent.
      }
    }
    // An older answer never overwrites a newer one, and a list for another workspace is dropped.
    if ((deps.workspace() ?? "") !== ws || asked !== agentsAsked) return;
    // The agent the failed send named is gone: its error goes with it.
    if (running && !next && message.textContent === t("errTerminalNotAgent")) message.textContent = "";
    running = next;
    loadingAgents = false;
    nativePicker = canPick;
    renderAgents();
    syncActions();
  }

  // No workspace is ever picked for the person, unless it is the only one. Until one is chosen, Create and Import stay disabled;
  // Create also waits for a brief with text in it.
  let starting = false;
  function syncActions(): void {
    const ws = deps.workspace();
    create.disabled = starting || loadingAgents || !ws || !agentSelect.value || (!brief.value.trim() && !starters.hasSource());
    importButton.disabled = !ws;
    create.setAttribute("aria-busy", String(starting));
    wsHint.textContent = deps.workspaceCount() === 0 ? t("panelNoWorkspace") : !ws ? t("panelChooseWorkspace") : "";
    wsHint.hidden = !wsHint.textContent;
  }

  async function startDesign(): Promise<void> {
    const text = brief.value.trim();
    const ws = deps.workspace();
    if (create.disabled || !ws) return;
    // An address that cannot be used is said at the field, before anything is sent.
    if (!starters.checkUrl()) return;
    const choice = agentSelect.value;
    const file = starters.image();
    const url = starters.url();
    starting = true;
    createText.textContent = choice === "running" ? t("panelSending")
      : choice === pickAgent ? t("sendSheetPicking") : t("panelStarting", { agent: agentLabel(choice) });
    syncActions();
    message.textContent = "";
    const known = deps.knownSlugs(ws);
    let label = optionLabel(choice);
    let image: string | undefined;
    const source = (): { image?: string; url?: string } => ({ ...(image ? { image } : {}), ...(url ? { url } : {}) });
    try {
      // Remembering the workspace for next time never stops a request.
      await orca.storage.set("home:lastWs", ws).catch(() => {});
      if (choice === "running" && running) {
        await deps.request("dc.init", { ws });
        // The screenshot is stored when Create is pressed, not before: nothing is kept for a composer that is closed.
        if (file) image = await uploadImage(file, (name, input) => deps.request(name, { ws, ...input }, { timeoutMs: 120000 }));
        await deps.request("dc.send", { ws, kind: "new", text: newDesignPrompt(text, promptKind(kind), source()), terminalId: running.terminalId, ...(image ? { image } : {}) }, { timeoutMs: 120000 });
      } else {
        const { defaultAgent } = deps.settings();
        const launchChoice = choice === pickAgent
          ? { nativePicker: true, ...(defaultAgent === "ask" ? {} : { agent: defaultAgent }) }
          : { agent: choice };
        if (file) image = await uploadImage(file, (name, input) => deps.request(name, { ws, ...input }, { timeoutMs: 120000 }));
        const result = await deps.request("dc.start", { ws, brief: text, ...(promptKind(kind) ? { kind: promptKind(kind) } : {}), ...source(), ...launchChoice }, { timeoutMs: 120000 });
        if (result?.cancelled) return;
        if (result?.agent) label = agentLabel(result.agent);
      }
    } catch (error) {
      // Nothing went out: the brief stays, and Create can be pressed again. A stored screenshot nobody used is removed (the worker does too; this covers a request it refused before it began).
      if (image) void deps.request("dc.image.discard", { ws, image }).catch(() => {});
      message.textContent = describeFailure(error);
      return;
    } finally {
      starting = false;
      createText.textContent = t("create");
      syncActions();
    }
    // The agent has the brief. What follows can fail on its own; it says the request went out and what else did not work,
    // and the brief is not left in the box as if Create should be pressed again (review U4).
    brief.value = "";
    starters.clear();
    syncActions();
    let problem: StartProblem | undefined;
    // With "Open the canvas on create" off, the canvas isn't opened, so it has nothing to expect either.
    if (deps.settings().openCanvasOnCreate) {
      try {
        await orca.storage.set(`expectNew:${ws}`, known);
        await orca.storage.set(`expectBrief:${ws}`, text);
      } catch (error) {
        await orca.storage.delete(`expectNew:${ws}`).catch(() => {});
        problem = { text: t("panelSentNoteFailed", { agent: label, error: describeFailure(error) }), openCanvas: false };
      }
      try {
        await deps.request("dc.openCanvas", { ws });
      } catch (error) {
        problem = { text: t("panelSentOpenFailed", { agent: label, error: describeFailure(error) }), openCanvas: true };
      }
    }
    deps.started({ ws, brief: text || (url ?? t("starterShotQuote")), known, agent: label, ...(problem ? { problem } : {}) });
  }
  create.addEventListener("click", () => void startDesign());
  brief.addEventListener("input", syncActions);
  brief.addEventListener("keydown", (event) => {
    // The Enter that picks an IME candidate is not a request to start the design.
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void startDesign();
    }
  });

  async function importZip(file: File | null): Promise<void> {
    const ws = deps.workspace();
    if (!file) return;
    if (!ws) {
      message.textContent = t("chooseWorkspaceFirst");
      return;
    }
    message.textContent = "";
    try {
      await orca.storage.set("home:lastWs", ws);
      const base64 = await fileToBase64(file);
      const { id } = await deps.request("dc.import.begin", { ws });
      for (let at = 0; at < base64.length; at += CHUNK) await deps.request("dc.import.part", { ws, id, part: base64.slice(at, at + CHUNK) });
      const result = await deps.request("dc.import.commit", { ws, id }, { timeoutMs: 120000 });
      await deps.request("dc.open", { ws, slug: result.slug });
      const dropped = result.droppedImages ?? 0;
      const note = dropped ? t(dropped === 1 ? "importedImages_one" : "importedImages_other", { count: String(dropped) }) : "";
      const said = result.kept?.length ? t("designImportedKept", { title: result.title, files: result.kept.join(", ") }) : t("designImported", { title: result.title });
      say(note ? `${said}${said.endsWith(".") ? "" : "."} ${note}` : said);
      await deps.imported();
    } catch (error) {
      message.textContent = describeFailure(error);
    }
  }
  // A pick is imported, then the picker is emptied: a change event only comes when the input's value changes, so the same zip picked again would do nothing.
  async function importPicked(): Promise<void> {
    try {
      await importZip(picker.files?.[0] ?? null);
    } finally {
      picker.value = "";
    }
  }
  picker.addEventListener("change", () => void importPicked());
  importButton.addEventListener("click", () => picker.click());

  syncKind();
  renderAgents();
  syncActions();

  return {
    node,
    focus: () => brief.focus(),
    workspaceChanged() {
      syncActions();
      // The agents are listed again only when the chosen workspace is not the one they were listed for.
      if ((deps.workspace() ?? "") !== agentsFor) void loadAgents();
    },
    agentsChanged() {
      if (agentsTimer) clearTimeout(agentsTimer);
      agentsTimer = setTimeout(() => void loadAgents(), 150);
      (agentsTimer as { unref?: () => void }).unref?.();
    },
    settingsChanged() {
      // The kind the settings name is the one the person starts on, until they pick one here.
      if (!kindTouched) {
        kind = deps.settings().startKind;
        syncKind();
      }
      renderAgents();
      syncActions();
    },
    importZip,
    say,
    fail: (text) => (message.textContent = text),
  };
}
