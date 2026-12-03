// The Design home panel (Paseo's home screen, in Orca's right sidebar): start a design, import one,
// and open recent designs from every workspace with a live thumbnail of their first artboard.
import "../shared/protocol";
import type { HomeDesign, HomeWorkspace } from "../shared/protocol";
import { CHUNK } from "../shared/protocol";
import { buildSrcdoc } from "../editor/runtime";
import { readChunks } from "../editor/api";
import { describeDesignError, describeFailure } from "../editor/errors";
import { t } from "../editor/i18n";
import { newDesignPrompt } from "../shared/prompts";
import { createKindControl, KIND_PLACEHOLDER_KEY, promptKind, type StartKind } from "../shared/kinds";
import { readSettings, writeSetting, type DesignList } from "../shared/settings";
import { workspaceLabel } from "../shared/workspace-label";

const request = (name: string, input: unknown, options?: { timeoutMs: number }) => orca.plugin.request(name as never, input as never, options) as Promise<any>;

const css = `
:root { color-scheme: light dark; }
/* 56px at the bottom keeps Orca's floating button in the bottom-right corner clear of the last card (as the editor's side panel does); the sides stay even with the composer. */
body { margin: 0; padding: 12px 12px 56px; font: 13px/1.45 var(--orca-font-sans, system-ui); color: var(--orca-foreground); background: var(--orca-background); }
h2 { margin: 16px 0 8px; font-size: 12px; font-weight: 600; color: var(--orca-muted-foreground); text-transform: uppercase; letter-spacing: .04em; }
.card { border: 1px solid var(--orca-border); border-radius: var(--orca-radius, 8px); background: var(--orca-card); padding: 10px; }
.seg { display: flex; gap: 2px; padding: 2px; border-radius: 7px; background: var(--orca-muted); margin-bottom: 8px; }
.seg button { flex: 1; border: 0; border-radius: 5px; padding: 4px 6px; background: transparent; color: var(--orca-muted-foreground); font: inherit; cursor: pointer; }
.seg button.on { background: var(--orca-background); color: var(--orca-foreground); box-shadow: 0 0 0 1px var(--orca-border); }
textarea { box-sizing: border-box; width: 100%; min-height: 84px; resize: vertical; border: 1px solid var(--orca-input); border-radius: 6px; padding: 8px;
  background: var(--orca-background); color: var(--orca-foreground); font: inherit; }
textarea:focus, select:focus, button:focus-visible { outline: 2px solid var(--orca-ring); outline-offset: 1px; }
.row { display: flex; gap: 6px; align-items: center; margin-top: 8px; }
.fields { display: flex; gap: 6px; margin-top: 8px; }
.field { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.field.ws { flex: 1 1 auto; }
.field.agent { flex: 0 0 auto; width: 120px; }
.field label { font-size: 11px; color: var(--orca-muted-foreground); }
.wstext { height: 28px; line-height: 28px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drawing { margin-top: 8px; }
.drawing q { display: block; margin-top: 2px; font-style: normal; color: var(--orca-muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.empty-title { font-weight: 600; margin-bottom: 2px; }
.link { border: 0; padding: 0; background: none; color: var(--orca-foreground); text-decoration: underline; font: inherit; font-size: 12px; cursor: pointer; }
.filter { box-sizing: border-box; width: 100%; height: 28px; margin-bottom: 8px; border: 1px solid var(--orca-input); border-radius: 6px; padding: 0 8px; background: var(--orca-background); color: var(--orca-foreground); font: inherit; }
.more-btn { width: 100%; margin-top: 8px; }
.note { color: var(--orca-destructive); font-size: 12px; white-space: normal; }
select { min-width: 0; width: 100%; height: 28px; border: 1px solid var(--orca-input); border-radius: 6px; background: var(--orca-background); color: var(--orca-foreground); font: inherit; }
.btn { height: 28px; padding: 0 10px; border-radius: 6px; border: 1px solid var(--orca-border); background: var(--orca-secondary); color: var(--orca-secondary-foreground); font: inherit; cursor: pointer; white-space: nowrap; }
.btn.primary { background: var(--orca-primary); color: var(--orca-primary-foreground); border-color: transparent; }
.btn:disabled { opacity: .5; cursor: default; }
.hint { color: var(--orca-muted-foreground); font-size: 12px; }
.error { color: var(--orca-destructive); font-size: 12px; margin-top: 6px; }
.head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 16px 0 8px; }
.head h2 { margin: 0; }
.views { display: flex; gap: 2px; }
.views button { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 1px solid transparent; border-radius: 5px;
  background: transparent; color: var(--orca-muted-foreground); cursor: pointer; }
.views button:hover { color: var(--orca-foreground); }
.views button[aria-pressed="true"] { background: var(--orca-muted); color: var(--orca-foreground); border-color: var(--orca-border); }
.views button:focus-visible { outline: 2px solid var(--orca-ring); outline-offset: 1px; }
.views svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.list.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(150px, 100%), 1fr)); gap: 10px; }
/* A narrow panel gets two columns. */
@media (max-width: 419px) { .list.grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.list.rows { display: block; }
.ws-heading { margin: 0 0 8px; font-weight: 600; color: var(--orca-muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.others { margin-top: 12px; }
.others > summary { margin-bottom: 8px; color: var(--orca-muted-foreground); font-size: 12px; font-weight: 600; cursor: pointer; }
.design { display: block; width: 100%; text-align: left; padding: 0; border: 1px solid var(--orca-border); border-radius: var(--orca-radius, 8px); overflow: hidden;
  background: var(--orca-card); color: inherit; font: inherit; cursor: pointer; transition: border-color 120ms, background-color 120ms; }
.grid .design:active { transform: scale(.985); transition: transform 120ms cubic-bezier(.23,1,.32,1); }
.design.fresh { animation: card-in 180ms cubic-bezier(.23,1,.32,1) both; }
@keyframes card-in { from { opacity: 0; transform: translateY(6px); } }
/* Reduced motion: a new card fades in place rather than rising, and presses do not scale. */
@media (prefers-reduced-motion: reduce) {
  .design, .grid .design:active { transition: none; transform: none; }
  .design.fresh { animation: card-fade 120ms linear both; }
  .thumb iframe { transition: none; }
}
@keyframes card-fade { from { opacity: 0; } }
.grid .design:hover { border-color: var(--orca-ring); }
.rows .design { display: flex; align-items: center; gap: 10px; border: 0; border-top: 1px solid var(--orca-border); border-radius: 0; padding: 8px 6px; background: transparent; }
.rows .design:first-child { border-top-color: transparent; }
.rows .design:hover { background: var(--orca-muted); }
.thumb { position: relative; overflow: hidden; background: var(--orca-muted); pointer-events: none; }
.grid .thumb { height: 110px; }
.rows .thumb { flex: none; width: 72px; height: 46px; border-radius: 4px; }
.rows .meta { flex: 1; min-width: 0; padding: 0; }
.rows .meta b, .rows .meta .hint { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rows .meta .sub > span + span::before { content: " · "; }
/* Until its cover is drawn a thumbnail shows the design's title on the muted background; the frame fades in over it. */
.thumb .ph { position: absolute; inset: 0; padding: 8px 10px; overflow: hidden; color: var(--orca-muted-foreground); font-size: 12px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.thumb iframe { position: absolute; left: 0; top: 0; border: 0; transform-origin: 0 0; opacity: 0; transition: opacity 180ms ease; }
.thumb iframe.on { opacity: 1; }
.thumb:has(> iframe.on) .ph { opacity: 0; }
/* A design that can't be read: a warning mark in place of the thumbnail. */
.thumb .warn { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: var(--orca-muted); }
.thumb .warn svg { width: 22px; height: 22px; fill: none; stroke: var(--orca-destructive); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.meta { padding: 8px 10px; }
.meta b, .meta .hint { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* Grid cards: the title may take two lines, and the workspace and the time each have their own. */
.grid .meta b { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; white-space: normal; }
.grid .meta .sub > span { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* A design that can't be read says why under its title: one short line (two in a grid card). */
.meta .unread { margin-top: 2px; font-size: 12px; color: var(--orca-destructive); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.grid .meta .unread { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.rows .more { display: none; }
.drop { outline: 2px dashed var(--orca-ring); outline-offset: -6px; }
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "short" });
function ago(ms: number): string {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return t("justNow");
  if (s < 3600) return relative.format(-Math.round(s / 60), "minute");
  if (s < 86_400) return relative.format(-Math.round(s / 3600), "hour");
  return relative.format(-Math.round(s / 86_400), "day");
}

function fileToBase64(file: Blob): Promise<string> {
  return file.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return btoa(binary);
  });
}

let workspaces: HomeWorkspace[] = [];
let designs: HomeDesign[] = [];
// Orcanvas's settings (Orca Settings › Plugins), read once as the panel opens; the view and the other workspaces follow later changes.
let settings = await readSettings(orca);
let kind: StartKind = settings.startKind;
let chosenWs: string | null = null;

const style = el("style");
style.textContent = css;
document.head.append(style);

const field = (className: string, label: string, control: HTMLElement): HTMLElement => {
  const box = el("div", `field ${className}`);
  const name = el("label", "", label);
  control.id = `f-${className}`;
  name.htmlFor = control.id;
  box.append(name, control);
  return box;
};

// ---- Start a design ----
const startCard = el("div", "card");
const kinds = createKindControl({
  label: (key) => t(key),
  className: "seg",
  initial: kind,
  onChange(next) {
    kind = next;
    brief.placeholder = t(KIND_PLACEHOLDER_KEY[next]);
  },
});
const brief = el("textarea");
brief.placeholder = t(KIND_PLACEHOLDER_KEY[kind]);
brief.setAttribute("aria-label", t("briefLabel"));
const wsSelect = el("select");
const wsText = el("div", "wstext");
const agentSelect = el("select");
const agentLabel = (agent: string): string => (agent === "opencode" ? "OpenCode" : agent[0]!.toUpperCase() + agent.slice(1));
const create = el("button", "btn primary", t("create"));
const importButton = el("button", "btn", t("importDesign"));
const message = el("div", "error");
// A success note (an import's title) that clears itself after a few seconds.
const importNote = el("div", "hint");
let importNoteTimer: ReturnType<typeof setTimeout> | null = null;
function say(text: string): void {
  importNote.textContent = text;
  if (importNoteTimer) clearTimeout(importNoteTimer);
  importNoteTimer = setTimeout(() => (importNote.textContent = ""), 3000);
}
const wsHint = el("div", "hint");
wsHint.style.marginTop = "6px";
const drawing = el("div", "hint drawing");
drawing.hidden = true;

// A running agent for the chosen workspace, when there is exactly one: the default way to send.
let running: { terminalId: string; title: string } | null = null;
let agentChoice: string | null = null;
function renderAgents(): void {
  agentSelect.textContent = "";
  if (running) agentSelect.append(new Option(t("panelRunning", { title: running.title }), "running"));
  // The default agent from Settings comes first among the new ones; "ask each time" starts on a blank choice instead.
  const ask = settings.defaultAgent === "ask" && !running && !agentChoice;
  if (ask) {
    const blank = new Option(t("panelChooseAgent"), "");
    blank.disabled = true;
    agentSelect.append(blank);
  }
  const preferred: string[] = settings.defaultAgent === "ask" ? [] : [settings.defaultAgent];
  for (const agent of [...preferred, ...["claude", "codex", "gemini", "opencode"].filter((each) => !preferred.includes(each))]) {
    agentSelect.append(new Option(t("panelNewAgent", { agent: agentLabel(agent) }), agent));
  }
  const options = Array.from(agentSelect.options, (o) => o.value);
  agentSelect.value = agentChoice && options.includes(agentChoice) ? agentChoice : options[0]!;
  agentSelect.title = agentSelect.selectedOptions[0]?.text ?? "";
}
agentSelect.addEventListener("change", () => {
  agentChoice = agentSelect.value;
  syncActions();
  agentSelect.title = agentSelect.selectedOptions[0]?.text ?? "";
});
let agentsFor = "";
async function loadAgents(): Promise<void> {
  const ws = wsSelect.value;
  agentsFor = ws;
  let next: typeof running = null;
  if (ws) {
    try {
      const { rows } = await request("dc.agents", { ws });
      if (rows.length === 1 && rows[0].terminalId) next = { terminalId: rows[0].terminalId, title: rows[0].title ?? rows[0].agent ?? "agent" };
    } catch {
      // No list: the person can still start a new agent.
    }
  }
  if (wsSelect.value !== ws) return;
  running = next;
  renderAgents();
}

// No workspace is ever picked for the person, unless it is the only one. Until one is chosen, Create and Import stay disabled;
// Create also waits for a brief with text in it.
let starting = false;
function syncActions(): void {
  create.disabled = starting || !wsSelect.value || !agentSelect.value || !brief.value.trim();
  importButton.disabled = !wsSelect.value;
  create.setAttribute("aria-busy", String(starting));
  wsHint.textContent = workspaces.length === 0 ? t("panelNoWorkspace") : !wsSelect.value ? t("panelChooseWorkspace") : "";
  wsHint.hidden = !wsHint.textContent;
}

function renderWorkspaces(): void {
  const keep = wsSelect.value || chosenWs;
  wsSelect.textContent = "";
  const placeholder = new Option(t("panelChooseWorkspace"), "");
  placeholder.disabled = true;
  wsSelect.append(placeholder);
  for (const ws of workspaces) {
    // The part that tells two workspaces apart goes first when the label is long.
    const both = ws.project && ws.project !== ws.name ? [ws.project, ws.name] : [ws.name];
    const label = both.join(" · ");
    wsSelect.append(new Option(label.length > 40 ? [...both].reverse().join(" · ") : label, ws.ws));
  }
  wsSelect.selectedIndex = 0;
  if (keep && workspaces.some((ws) => ws.ws === keep)) wsSelect.value = keep;
  // A lone workspace needs no picker.
  if (!wsSelect.value && workspaces.length === 1) wsSelect.value = workspaces[0]!.ws;
  chosenWs = wsSelect.value || null;
  wsSelect.title = wsSelect.selectedOptions[0]?.text ?? "";
  wsText.textContent = wsSelect.title;
  wsText.title = wsSelect.title;
  wsSelect.hidden = workspaces.length === 1;
  wsText.hidden = workspaces.length !== 1;
  syncActions();
  // The agents are listed again only when the chosen workspace is not the one they were listed for.
  if (wsSelect.value !== agentsFor) void loadAgents();
}
// Shows workspace `ws` in the picker, with its designs first in Recent, and lists its agents.
function choose(ws: string): void {
  wsSelect.value = ws;
  chosenWs = wsSelect.value || null;
  wsSelect.title = wsSelect.selectedOptions[0]?.text ?? "";
  wsText.textContent = wsSelect.title;
  wsText.title = wsSelect.title;
  syncActions();
  if (drawingFor && drawingFor.ws !== wsSelect.value) hideDrawing();
  renderList();
  void loadAgents();
}
// A pick by hand holds against the next change of the focused workspace (see onWorkspaceChanged).
let pickedByHand = false;
wsSelect.addEventListener("change", () => {
  pickedByHand = true;
  choose(wsSelect.value);
});

/** The picker shows the focused workspace, when it is one of the listed workspaces. */
async function followFocus(): Promise<void> {
  let ws: string | null = null;
  try {
    ({ ws } = await request("dc.focused", {}));
  } catch {
    return;
  }
  if (!ws || ws === wsSelect.value || !workspaces.some((row) => row.ws === ws)) return;
  choose(ws);
}

// The active workspace changed: the picker follows it, unless the person picked one by hand since the last change.
async function onWorkspaceChanged(): Promise<void> {
  const held = pickedByHand;
  pickedByHand = false;
  if (!held) await followFocus();
}

// The panel is shown again (Orca hid it, or the window was away): the picker catches up unless the person picked one.
function onBecameVisible(): void {
  if (!pickedByHand) void followFocus();
}

// The slugs a workspace had when a design was started: the hint goes when a new one appears.
let drawingFor: { ws: string; known: Set<string> } | null = null;
let drawingTimer: ReturnType<typeof setTimeout> | null = null;
function showDrawing(text: string, ws: string, known: string[]): void {
  drawingFor = { ws, known: new Set(known) };
  if (drawingTimer) clearTimeout(drawingTimer);
  drawingTimer = setTimeout(hideDrawing, 10 * 60_000);
  // In a browser the timer is a number; under Node (tests) it must not hold the process open for ten minutes.
  (drawingTimer as { unref?: () => void }).unref?.();
  drawing.textContent = "";
  const quote = el("q", "", text);
  quote.title = text;
  drawing.append(t("panelDrawing"), quote);
  drawing.hidden = false;
}
function hideDrawing(): void {
  if (drawingTimer) clearTimeout(drawingTimer);
  drawingTimer = null;
  drawingFor = null;
  drawing.hidden = true;
}

async function startDesign(): Promise<void> {
  const text = brief.value.trim();
  const ws = wsSelect.value;
  if (!text || !ws || starting) return;
  const choice = agentSelect.value;
  starting = true;
  create.textContent = choice === "running" ? t("panelSending") : t("panelStarting", { agent: agentLabel(choice) });
  syncActions();
  message.textContent = "";
  hideDrawing();
  try {
    await orca.storage.set("home:lastWs", ws);
    const known = designs.filter((design) => design.ws === ws).map((design) => design.slug);
    if (choice === "running" && running) {
      await request("dc.init", { ws });
      await request("dc.send", { ws, kind: "new", text: newDesignPrompt(text, promptKind(kind)), terminalId: running.terminalId }, { timeoutMs: 120000 });
    } else {
      await request("dc.start", { ws, brief: text, ...(promptKind(kind) ? { kind: promptKind(kind) } : {}), agent: choice }, { timeoutMs: 120000 });
    }
    // Written only once the agent has the request, so a failed start never leaves a stale "waiting" behind.
    // With "Open the canvas on create" off, the canvas isn't opened, so it has nothing to expect either.
    if ((await readSettings(orca)).openCanvasOnCreate) {
      await orca.storage.set(`expectNew:${ws}`, known);
      await orca.storage.set(`expectBrief:${ws}`, text);
      await request("dc.openCanvas", { ws });
    }
    showDrawing(text, ws, known);
    brief.value = "";
  } catch (error) {
    await orca.storage.delete(`expectNew:${ws}`).catch(() => {});
    await orca.storage.delete(`expectBrief:${ws}`).catch(() => {});
    message.textContent = describeFailure(error);
  } finally {
    starting = false;
    create.textContent = t("create");
    syncActions();
  }
}
create.addEventListener("click", () => void startDesign());
brief.addEventListener("input", syncActions);
brief.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    void startDesign();
  }
});

async function importZip(file: File | null): Promise<void> {
  const ws = wsSelect.value;
  if (!file) return;
  if (!ws) {
    message.textContent = t("chooseWorkspaceFirst");
    return;
  }
  message.textContent = "";
  try {
    await orca.storage.set("home:lastWs", ws);
    const base64 = await fileToBase64(file);
    const { id } = await request("dc.import.begin", { ws });
    for (let at = 0; at < base64.length; at += CHUNK) await request("dc.import.part", { ws, id, part: base64.slice(at, at + CHUNK) });
    const result = await request("dc.import.commit", { ws, id }, { timeoutMs: 120000 });
    await request("dc.open", { ws, slug: result.slug });
    say(result.kept?.length ? t("designImportedKept", { title: result.title, files: result.kept.join(", ") }) : t("designImported", { title: result.title }));
    await refresh();
  } catch (error) {
    message.textContent = describeFailure(error);
  }
}
const picker = el("input");
picker.type = "file";
picker.accept = ".zip,application/zip";
picker.style.display = "none";
picker.addEventListener("change", () => void importZip(picker.files?.[0] ?? null));
importButton.addEventListener("click", () => picker.click());
document.body.addEventListener("dragover", (event) => {
  if (!Array.from(event.dataTransfer?.types ?? []).includes("Files")) return;
  event.preventDefault();
  document.body.classList.add("drop");
});
document.body.addEventListener("dragleave", () => document.body.classList.remove("drop"));
document.body.addEventListener("drop", (event) => {
  event.preventDefault();
  document.body.classList.remove("drop");
  const dropped = Array.from(event.dataTransfer?.files ?? []);
  if (dropped.length === 0) return;
  const file = dropped.find((f) => /\.zip$/i.test(f.name)) ?? null;
  if (file) void importZip(file);
  else message.textContent = t("dropZipOnly");
});

const optionsRow = el("div", "fields");
optionsRow.append(field("ws", t("panelWorkspace"), wsSelect), field("agent", t("panelSendTo"), agentSelect));
// The lone-workspace text sits in the workspace field, in place of the select.
optionsRow.firstElementChild!.append(wsText);
const actionsRow = el("div", "row");
actionsRow.append(el("span", "hint", t("panelCreateHint")), el("span", ""), importButton, create);
actionsRow.children[1]!.setAttribute("style", "flex:1");
startCard.append(kinds.node, brief, optionsRow, wsHint, actionsRow, drawing, message, importNote, picker);

// ---- Recent designs ----
// Recent: the chosen workspace's designs under its name, then the other workspaces' in a disclosure (closed until opened).
const list = el("div", "list");
const wsHeading = el("div", "ws-heading");
const othersList = el("div", "list");
const othersSummary = el("summary");
const othersBox = el("details", "others");
othersBox.append(othersSummary, othersList);
let othersOpen = false;
const loadNote = el("div", "error");
loadNote.hidden = true;
// A message in the list spans the grid's full width, not one card's column, so it does not wrap in a narrow column (R9).
function listMessage(text: string): HTMLElement {
  const node = el("div", "hint", text);
  node.style.gridColumn = "1 / -1";
  return node;
}

// First run: no design in any workspace. A real empty state, with the way in as a button.
const empty = listMessage("");
{
  const openCanvas = el("button", "link", t("panelOpenCanvas"));
  openCanvas.type = "button";
  openCanvas.addEventListener("click", () => {
    if (wsSelect.value) void request("dc.openCanvas", { ws: wsSelect.value }).catch((error) => (message.textContent = describeFailure(error)));
  });
  empty.append(el("div", "empty-title", t("panelEmptyTitle")), el("div", "", t("panelEmptyBody")), openCanvas);
}

// The view: "grid" cards or "list" rows. Remembered in plugin storage; a failed read or write keeps the default.
type View = "grid" | "list";
let view: View = "grid";

async function readView(): Promise<View> {
  try {
    const stored = await orca.storage.get("home:view");
    if (stored === "grid" || stored === "list") return stored;
  } catch {
    // Storage is optional: the panel renders with the Designs list setting.
  }
  return settings.designsList;
}

async function writeView(next: View): Promise<void> {
  try {
    await orca.storage.set("home:view", next);
  } catch {
    // The choice just isn't remembered next time.
  }
  // Settings shows the same choice (and the next change made there wins).
  await writeSetting(orca, "designsList", next as DesignList);
}

// Whether the other workspaces' disclosure is open, remembered in plugin storage. Closed when unknown.
async function readOthersOpen(): Promise<boolean> {
  try {
    return (await orca.storage.get("home:othersOpen")) === true;
  } catch {
    return false;
  }
}

async function writeOthersOpen(open: boolean): Promise<void> {
  try {
    await orca.storage.set("home:othersOpen", open);
  } catch {
    // The choice just isn't remembered next time.
  }
}

othersBox.addEventListener("toggle", () => {
  // A filter opens the disclosure for its matches without changing the remembered choice.
  if (filterText.trim() || othersBox.open === othersOpen) return;
  othersOpen = othersBox.open;
  void writeOthersOpen(othersOpen);
});

const VIEW_ICONS: Record<View, string> = {
  grid: '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/></svg>',
  list: '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2 4h12M2 8h12M2 12h12"/></svg>',
};
const viewButtons: HTMLButtonElement[] = [];
const viewSwitch = el("div", "views");
viewSwitch.setAttribute("role", "group");
viewSwitch.setAttribute("aria-label", "Recent view");
for (const name of ["grid", "list"] as const) {
  const label = name === "grid" ? "Grid view" : "List view";
  const button = el("button");
  button.type = "button";
  button.dataset.view = name;
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = VIEW_ICONS[name];
  button.addEventListener("click", () => setView(name));
  viewButtons.push(button);
  viewSwitch.append(button);
}
const head = el("div", "head");
head.append(el("h2", "", t("recent")), viewSwitch);

function syncViews(): void {
  for (const button of viewButtons) button.setAttribute("aria-pressed", String(button.dataset.view === view));
}

function syncListClass(): void {
  const kind = view === "list" ? "rows" : "grid";
  list.className = `list ${kind}`;
  othersList.className = `list ${kind}`;
}

// The cards are reused: a view switch only changes the lists' class.
function setView(next: View): void {
  if (next === view) return;
  view = next;
  syncViews();
  syncListClass();
  void writeView(next);
}

// A thumbnail loads its frame when it scrolls in and drops it when it scrolls out, so a long list never holds 200 live frames.
const observer = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const thumb = entry.target as HTMLElement;
    thumb.dataset.in = entry.isIntersecting ? "1" : "";
    if (!entry.isIntersecting) {
      thumb.querySelector("iframe")?.remove();
      continue;
    }
    // A hidden thumbnail has no width to scale to: it stays observed and is tried again when it shows.
    if (thumb.clientWidth === 0 || thumb.querySelector("iframe")) continue;
    void loadCover(thumb);
  }
});

type Cover = { text: string; width: number };
// Fetched cover HTML, keyed by design and update time: a view switch never downloads a cover twice. At most COVER_CAP, least recently used first out.
const COVER_CAP = 40;
const covers = new Map<string, Promise<Cover | null>>();
const coverKey = (design: HomeDesign): string => `${design.ws}/${design.slug}/${design.updatedAt}`;

function fetchCover(ws: string, slug: string, key: string): Promise<Cover | null> {
  let cover = covers.get(key);
  if (cover) {
    covers.delete(key);
    covers.set(key, cover);
  } else {
    cover = readChunks((offset) => request("dc.cover", { ws, slug, offset })).then(({ text, last }) => (text && last.width ? { text, width: last.width } : null));
    covers.set(key, cover);
    for (const old of covers.keys()) {
      if (covers.size <= COVER_CAP) break;
      covers.delete(old);
    }
    // A cover that failed or came back empty is forgotten, so the next render asks again.
    cover.then(
      (found) => {
        if (!found) covers.delete(key);
      },
      () => covers.delete(key),
    );
  }
  return cover;
}

/** Sizes a thumbnail's frame to its box: scaled to fit the width, centred, as tall as the box once scaled. */
function placeFrame(frame: HTMLIFrameElement, thumb: HTMLElement): void {
  const width = Number(frame.dataset.width);
  // A hidden thumbnail has no width to scale to; it is placed when the list resizes after it shows.
  if (!width || thumb.clientWidth === 0) return;
  // A narrow artboard is never scaled up; it is centred on the muted thumbnail background.
  const scale = Math.min(1, thumb.clientWidth / width);
  frame.style.width = `${width}px`;
  // The frame is as tall as the thumbnail's box once scaled, so it fits a grid card and a list row alike.
  frame.style.height = `${Math.ceil(thumb.clientHeight / scale)}px`;
  frame.style.left = `${Math.max(0, (thumb.clientWidth - width * scale) / 2)}px`;
  frame.style.transform = `scale(${scale})`;
}

// The grid's columns stretch as the sidebar resizes, so every loaded frame is placed again from its box (one pass per frame).
let placing: number | null = null;
const resizes = new ResizeObserver(() => {
  if (placing !== null) return;
  placing = requestAnimationFrame(() => {
    placing = null;
    for (const frame of document.querySelectorAll<HTMLIFrameElement>(".thumb > iframe")) placeFrame(frame, frame.parentElement as HTMLElement);
  });
});

async function loadCover(thumb: HTMLElement, retried = false): Promise<void> {
  const { ws, slug, key } = thumb.dataset;
  // A design that can't be read has no cover: its thumbnail is the warning mark.
  if (!ws || !slug || !key || thumb.dataset.loading || thumb.dataset.broken) return;
  if (thumb.clientWidth === 0) return;
  thumb.dataset.loading = "1";
  try {
    const cover = await fetchCover(ws, slug, key);
    // Gone, scrolled out, hidden, or replaced by a newer cover while it loaded: the observer asks again when it is in view.
    if (!cover || !thumb.isConnected || thumb.dataset.in !== "1" || thumb.dataset.key !== key || thumb.querySelector("iframe") || thumb.clientWidth === 0) return;
    const frame = el("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("scrolling", "no");
    frame.tabIndex = -1;
    frame.dataset.width = String(cover.width);
    // The frame fades in once the cover has drawn; until then the title placeholder shows.
    frame.addEventListener("load", () => frame.classList.add("on"));
    placeFrame(frame, thumb);
    // A thumbnail never scrolls.
    frame.srcdoc = buildSrcdoc(cover.text).replace(/<\/head>/i, "<style>html,body{overflow:hidden!important}</style></head>");
    thumb.append(frame);
  } catch {
    // A design whose cover can't be read still opens.
  } finally {
    delete thumb.dataset.loading;
    // The cover changed while this one loaded (a design being drawn): the thumbnail would stay blank, so it loads the new one once.
    if (thumb.isConnected && thumb.dataset.in === "1" && thumb.dataset.key !== key && !thumb.querySelector("iframe") && !retried) void loadCover(thumb, true);
  }
}

// Card nodes by design, reused across renders (and view switches).
type CardParts = { card: HTMLButtonElement; thumb: HTMLElement; meta: HTMLElement; note: HTMLElement };
const cards = new Map<string, CardParts>();
const designId = (design: HomeDesign): string => `${design.ws}/${design.slug}`;
let seen: Set<string> | null = null;

function buildCard(design: HomeDesign): CardParts {
  const card = el("button", "design");
  card.type = "button";
  const thumb = el("div", "thumb");
  thumb.append(el("span", "ph"));
  const meta = el("div", "meta");
  const note = el("div", "note");
  note.hidden = true;
  card.append(thumb, meta);
  card.addEventListener("click", () => {
    note.hidden = true;
    const current = (card as unknown as { design: HomeDesign }).design;
    void request("dc.open", { ws: current.ws, slug: current.slug }).catch((error) => {
      note.textContent = t("panelOpenFailed", { title: current.title, reason: describeFailure(error) });
      note.hidden = false;
    });
  });
  observer.observe(thumb);
  return { card, thumb, meta, note };
}

const WARN_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 2.5 14 13H2z"/><path d="M8 6.5v3M8 11.2v.1"/></svg>';
function warnMark(reason: string): HTMLElement {
  const mark = el("span", "warn");
  mark.innerHTML = WARN_ICON;
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", t("designUnreadable"));
  mark.title = reason;
  return mark;
}

/** `showWorkspace`: false where the heading already names the workspace, so a card shows only its age. */
function updateCard(parts: CardParts, design: HomeDesign, showWorkspace: boolean): void {
  const { card, thumb, meta, note } = parts;
  (card as unknown as { design: HomeDesign }).design = design;
  const key = coverKey(design);
  thumb.dataset.broken = design.error ? "1" : "";
  thumb.querySelector(".ph")!.textContent = design.title;
  if (thumb.dataset.key !== key) {
    // The design changed since the frame was built: the next time it is in view it loads the new cover.
    thumb.querySelector("iframe")?.remove();
    thumb.dataset.ws = design.ws;
    thumb.dataset.slug = design.slug;
    thumb.dataset.key = key;
    if (thumb.dataset.in === "1") void loadCover(thumb);
  }
  // A design that can't be read shows a warning mark, with the reason as its tooltip, in place of a blank thumbnail.
  thumb.querySelector(".warn")?.remove();
  if (design.error) {
    thumb.querySelector("iframe")?.remove();
    thumb.append(warnMark(design.error));
  }
  // The workspace and the time each get a line of their own, so two designs with one title can be told apart.
  const where = el("span", "ws", workspaceLabel(design.project, design.workspaceName));
  const when = el("span", "when", ago(design.updatedAt));
  if (design.openComments) {
    when.append(` · ${design.openComments} open`, el("span", "more", ` comment${design.openComments === 1 ? "" : "s"}`));
  }
  const sub = el("div", "hint sub");
  sub.append(...(showWorkspace ? [where] : []), when);
  sub.title = [showWorkspace ? where.textContent : "", when.textContent].filter(Boolean).join(" · ");
  const why = design.error ? el("div", "unread", t("panelUnreadable", { reason: describeDesignError(design.error) })) : null;
  meta.replaceChildren(el("b", "", design.title), ...(why ? [why] : []), sub, note);
  card.title = design.error ?? `${design.workspaceName}/design/${design.slug}`;
  const openText = design.openComments ? `${design.openComments} open comment${design.openComments === 1 ? "" : "s"}` : "";
  card.setAttribute("aria-label", [`Open ${design.title}`, design.error ? t("designUnreadable") : "", openText].filter(Boolean).join(", "));
}

// Recent shows the first SHOWN designs of each group; "Show all N" and, past that, a filter reach the rest.
const SHOWN = 12;
let showAll = false;
let filterText = "";
const filterInput = el("input", "filter");
filterInput.type = "search";
filterInput.placeholder = t("filterDesigns");
filterInput.setAttribute("aria-label", t("filterDesigns"));
filterInput.hidden = true;
filterInput.addEventListener("input", () => {
  filterText = filterInput.value;
  renderList();
});
const moreButton = el("button", "btn more-btn");
moreButton.type = "button";
moreButton.addEventListener("click", () => {
  showAll = true;
  renderList();
});

function renderList(): void {
  syncListClass();
  // Covers of designs that are gone or have changed since are dropped.
  const live = new Set(designs.map(coverKey));
  for (const key of covers.keys()) if (!live.has(key)) covers.delete(key);
  head.hidden = designs.length === 0;
  filterInput.hidden = designs.length <= SHOWN;
  const needle = filterText.trim().toLocaleLowerCase();
  const fits = (d: HomeDesign) => !needle || [d.title, d.workspaceName, d.project ?? ""].some((v) => v.toLocaleLowerCase().includes(needle));
  // With no workspace chosen every design is "current", so the list is flat.
  const isCurrent = (d: HomeDesign) => !chosenWs || d.ws === chosenWs;
  const current = designs.filter(isCurrent);
  const others = designs.filter((d) => !isCurrent(d));
  const matchCurrent = current.filter(fits);
  const matchOthers = others.filter(fits);
  const cap = needle || showAll ? Infinity : SHOWN;
  const ids = new Set(designs.map(designId));
  for (const [id, parts] of cards) {
    if (!ids.has(id)) {
      observer.unobserve(parts.thumb);
      cards.delete(id);
    }
  }
  const first = seen === null;
  const chosen = workspaces.find((row) => row.ws === chosenWs);
  const cardsFor = (group: HomeDesign[], showWorkspace: boolean): HTMLElement[] =>
    group.map((design) => {
      const id = designId(design);
      let parts = cards.get(id);
      if (!parts) {
        parts = buildCard(design);
        cards.set(id, parts);
        // Cards new since the last render fade in; the first render does not.
        if (!first && !seen!.has(id)) parts.card.classList.add("fresh");
      }
      updateCard(parts, design, showWorkspace);
      return parts.card;
    });
  // The chosen workspace's heading names it, so its cards leave it out; the flat list and the other workspaces keep it.
  const currentNodes = cardsFor(matchCurrent.slice(0, cap), !chosen);
  const otherNodes = cardsFor(matchOthers.slice(0, cap), true);
  seen = ids;

  wsHeading.hidden = !chosen || designs.length === 0;
  wsHeading.textContent = chosen ? workspaceLabel(chosen.project, chosen.name) : "";
  wsHeading.title = wsHeading.textContent;
  if (designs.length === 0) list.replaceChildren(empty);
  else if (needle && matchCurrent.length + matchOthers.length === 0) list.replaceChildren(listMessage(t("noMatchingDesigns")));
  else if (!needle && current.length === 0) list.replaceChildren(listMessage(t("noDesignsInWorkspace")));
  else list.replaceChildren(...currentNodes);
  othersList.replaceChildren(...otherNodes);
  othersBox.hidden = others.length === 0 || !settings.showOtherWorkspaces;
  othersSummary.textContent = t("otherWorkspaces", { count: String(others.length) });
  // A filter opens the disclosure so its matches show; the remembered choice is left as it is.
  othersBox.open = othersOpen || Boolean(needle);
  moreButton.textContent = t("showAll", { count: String(designs.length) });
  moreButton.hidden = Boolean(needle) || showAll || (current.length <= SHOWN && others.length <= SHOWN);
}

// A refresh asked for while one runs queues exactly one more, so no change is dropped.
let refreshing = false;
let refreshAgain = false;
async function refresh(): Promise<void> {
  if (refreshing) {
    refreshAgain = true;
    return;
  }
  refreshing = true;
  try {
    do {
      refreshAgain = false;
      await loadHome();
    } while (refreshAgain);
  } finally {
    refreshing = false;
  }
}

const retry = el("button", "btn", t("retry"));
retry.addEventListener("click", () => void refresh());
loadNote.append(el("span"), " ", retry);

// The empty state waits for the first answer: until then the list has nothing to show.
let loaded = false;
async function loadHome(): Promise<void> {
  let home: { workspaces: HomeWorkspace[]; designs: HomeDesign[] };
  try {
    home = await request("dc.home", {});
  } catch (error) {
    loadNote.firstElementChild!.textContent = t("panelLoadFailed", { error: describeFailure(error) });
    loadNote.hidden = false;
    return;
  }
  loadNote.hidden = true;
  workspaces = home.workspaces;
  const changed = JSON.stringify(home.designs.map((d: HomeDesign) => [d.ws, d.slug, d.updatedAt])) !== JSON.stringify(designs.map((d) => [d.ws, d.slug, d.updatedAt]));
  designs = home.designs;
  renderWorkspaces();
  if (changed || !loaded) renderList();
  loaded = true;
  // The design Claude was drawing now exists: the hint has done its job.
  if (drawingFor && designs.some((d) => d.ws === drawingFor!.ws && !drawingFor!.known.has(d.slug))) hideDrawing();
}

/** The focused workspace, else the one the panel last used; null otherwise. */
async function initialWorkspace(): Promise<string | null> {
  try {
    const { ws } = await request("dc.focused", {});
    if (ws) return ws;
  } catch {
    // Fall back to the last workspace used.
  }
  const last = await orca.storage.get("home:lastWs").catch(() => null);
  return typeof last === "string" ? last : null;
}

// The saved view is read before the first render, so the list never flashes the other layout.
view = await readView();
othersOpen = await readOthersOpen();
syncViews();
document.body.append(startCard, head, loadNote, filterInput, wsHeading, list, othersBox, moreButton);
resizes.observe(list);
resizes.observe(othersList);
renderAgents();
syncActions();
chosenWs = await initialWorkspace();
await refresh();
// First run: the brief is the thing to do.
if (designs.length === 0) brief.focus();
orca.plugin.on("dc.changed", () => void refresh());
// A change in Orca Settings applies at once to the list: its layout and whether other workspaces show.
orca.settings?.onDidChange?.(() => {
  void readSettings(orca).then((next) => {
    settings = next;
    // The view follows Settings (our own write arrives here too, and already matches).
    setView(next.designsList);
    renderList();
  });
});
orca.on("workspace.created", () => void refresh());
orca.on("workspace.removed", () => void refresh());
orca.on("workspace.changed", () => void onWorkspaceChanged());
// Orca can show the panel again without a new workspace: a visibility change, or the panel's box coming back on screen.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") onBecameVisible();
});
new IntersectionObserver((entries) => {
  if (entries.some((entry) => entry.isIntersecting)) onBecameVisible();
}).observe(document.body);
