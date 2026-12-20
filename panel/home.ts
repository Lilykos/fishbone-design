// The fishbone Design panel (Orca's right sidebar), built as an inbox: what needs you now, what the agent is doing,
// then every design. This file is the wiring: the state, the screens (list, the "+ New" composer, first run),
// and the events that keep them current. The pieces live in home-*.ts.
import "../shared/protocol";
import type { HomeDesign, HomeWorkspace, WorkspaceStatus } from "../shared/protocol";
import { describeFailure } from "../editor/errors";
import { t } from "../editor/i18n";
import { pinColor, readSettings, writeSetting, type SettingKey, type Settings } from "../shared/settings";
import { asksAnswer, bannerKey, renderBanner, runnerOf, titleRow, workingMark } from "./home-banner";
import { createComposer, type StartProblem } from "./home-composer";
import { css } from "./home-css";
import { agentLabel, ago, el, icon } from "./home-dom";
import { headlineFor, paintHeadline } from "./home-headline";
import { createList, type ListView } from "./home-list";
import { sentence } from "./home-lines";
import { reveal } from "./home-motion";
import { createSettingsMenu } from "./home-settings";
import { keepCovers } from "./home-thumbs";
import { lockupName, logoMarkup, wordmarkMarkup } from "./home-brand";
import { tokensCss } from "./fishbone-tokens";

const request = (name: string, input: unknown, options?: { timeoutMs: number }) => orca.plugin.request(name as never, input as never, options) as Promise<any>;
/** Plugin storage is optional: a failed read or write just means the choice isn't remembered. */
const stored = (key: string): Promise<unknown> => Promise.resolve(orca.storage.get(key)).catch(() => undefined);
const store = (key: string, value: unknown): void => void Promise.resolve(orca.storage.set(key, value as never)).catch(() => undefined);

// ---- State ----
let workspaces: HomeWorkspace[] = [];
let designs: HomeDesign[] = [];
const statuses = new Map<string, WorkspaceStatus>();
// fishbone Design's settings (Orca Settings › Plugins), read as the panel opens; a change made there or here updates the panel.
let settings: Settings = await readSettings(orca);
let chosenWs: string | null = null;
// A pick by hand holds against the next change of the focused workspace (see onWorkspaceChanged).
let pickedByHand = false;
let screen: "list" | "compose" = "list";
let loaded = false;
// When the designs on screen were last read; null until the first read works.
let loadedAt: number | null = null;
let filterText = "";
let showAll = false;
// Whether the other workspaces' designs are open, and the banners put off with Later (one per workspace), kept in plugin storage.
let othersOpen = (await stored("home:othersOpen")) === true;
const savedLater = await stored("home:later");
let later: Record<string, string> = savedLater && typeof savedLater === "object" ? (savedLater as Record<string, string>) : {};
// What Create just sent, until the agent's first artboard exists: the banner says it is on its way.
let started: { ws: string; known: Set<string>; brief: string; agent: string; at: number; sawWorking: boolean; problem?: StartProblem } | null = null;
let startedTimer: ReturnType<typeof setTimeout> | null = null;

const style = el("style");
style.textContent = `${tokensCss}\n${css}`;
document.head.append(style);

// ---- Header ----
// The lockup and the gear on one row, then the context line (the workspace as the picker), then the headline: one pill that says
// what is going on, and the facts that follow it (UI guide §5.1). + New is not here: it is the Designs card's one control.
const top = el("header", "top");
const lockup = el("div", "lockup");
const logo = el("span", "logo");
logo.innerHTML = logoMarkup();
// With no design open the wordmark is the panel's heading for screen readers.
const heading = el("h1", "wm");
const wordmark = el("span");
wordmark.setAttribute("role", "img");
wordmark.setAttribute("aria-label", lockupName());
wordmark.innerHTML = wordmarkMarkup();
heading.append(wordmark);
const wsPick = el("label", "wspick");
const wsLabel = el("span", "label");
const wsSelect = el("select");
wsSelect.id = "f-ws";
wsSelect.setAttribute("aria-label", t("panelWorkspace"));
wsPick.append(wsLabel);
wsPick.insertAdjacentHTML("beforeend", icon("chevronDown", 12));
wsPick.append(wsSelect);
const gear = el("button", "ib");
gear.type = "button";
gear.innerHTML = icon("gear", 16);
gear.title = t("panelSettings");
gear.setAttribute("aria-label", t("panelSettings"));
gear.setAttribute("aria-haspopup", "menu");
gear.setAttribute("aria-expanded", "false");
const newButton = el("button", "btn pri sm new");
newButton.type = "button";
newButton.innerHTML = `${icon("plus", 14)}`;
newButton.append(t("panelNew"));
newButton.title = t("panelNewDesign");
const ctl = el("div", "ctl");
ctl.append(gear);
lockup.append(logo, heading, ctl);
const context = el("div", "context");
context.append(wsPick);
const headline = el("div", "headline");
headline.setAttribute("aria-live", "polite");
headline.hidden = true;
top.append(lockup, context, headline);

// ---- Pieces ----
const bannerHost = el("div", "bannerhost");
const notice = el("div", "error");
notice.setAttribute("role", "alert");
// A refresh that failed (UI guide §5.8, §6): before anything loaded it is an error (danger); after, the designs shown
// are the last ones read, so it is a stale notice (warning) and the panel keeps them.
const loadNote = el("div", "notice tone");
loadNote.hidden = true;
loadNote.setAttribute("role", "alert");
const loadIcon = el("span", "noticeicon");
const loadBody = el("div", "body");
const loadText = el("span", "msg");
const retry = el("button", "btn raised sm");
retry.type = "button";
retry.insertAdjacentHTML("afterbegin", icon("refresh", 14));
retry.append(t("retry"));
retry.addEventListener("click", () => void refresh());
loadBody.append(loadText, retry);
loadNote.append(loadIcon, loadBody);
// "Updated 3m ago": when the designs shown last changed (UI guide §6, Live).
const updated = el("p", "updated foot");
updated.hidden = true;
const updatedText = el("span");
updated.insertAdjacentHTML("afterbegin", icon("clock", 12));
updated.append(updatedText);

const menu = createSettingsMenu({ settings: () => settings, change: changeSetting, anchor: gear });

const composer = createComposer({
  request,
  settings: () => settings,
  workspace: () => chosenWs,
  workspaceCount: () => workspaces.length,
  knownSlugs: (ws) => designs.filter((design) => design.ws === ws).map((design) => design.slug),
  started({ ws, brief, known, agent, problem }) {
    showStarted(ws, brief, known, agent, problem);
    screen = "list";
    render();
    newButton.focus();
  },
  imported: () => refresh(),
});

const list = createList({
  async open(design) {
    await request("dc.open", { ws: design.ws, slug: design.slug });
  },
  async send(design) {
    // The canvas reads this when it opens the design: the send flow comes up for the comments not sent yet.
    await Promise.resolve(orca.storage.set(`openIntent:${design.ws}`, { slug: design.slug, intent: "send", at: Date.now() } as never)).catch(() => undefined);
    try {
      await request("dc.open", { ws: design.ws, slug: design.slug });
    } catch (error) {
      // The canvas never opened: the note must not wait to surprise the next one that does.
      await Promise.resolve(orca.storage.delete(`openIntent:${design.ws}`)).catch(() => undefined);
      throw error;
    }
  },
  toggleOthers() {
    othersOpen = !othersOpen;
    store("home:othersOpen", othersOpen);
    render();
  },
  later() {
    const status = statusOf();
    if (!status) return;
    later = { ...later, [status.ws]: bannerKey(status) };
    store("home:later", later);
    render();
  },
  filterChanged(text) {
    filterText = text;
    render();
  },
  showAll() {
    showAll = true;
    render();
  },
}, { newButton });

// First run: the workspace has no design yet. A short explanation with three steps, then the composer.
const firstRun = el("div", "firstrun");
const hello = el("section", "hello");
const helloHead = el("div", "hi");
helloHead.insertAdjacentHTML("afterbegin", icon("penTool", 24));
const helloTitle = el("h2", "", t("panelHelloTitle"));
helloHead.append(helloTitle);
const helloBody = el("p");
const steps = el("ol", "steps");
const stepTwo = el("b");
for (const [at, title, rest] of [
  [1, t("panelStep1Title"), t("panelStep1Rest")],
  [2, t("panelStep2Title"), t("panelStep2Rest")],
  [3, t("panelStep3Title"), t("panelStep3Rest")],
] as const) {
  const step = el("li");
  step.append(el("i", "", String(at)), at === 2 ? stepTwo : el("b", "", title), ` ${rest}`);
  steps.append(step);
}
hello.append(helloHead, helloBody, steps);

// The composer is a card (UI guide §5.2) with the title "New design"; on its own screen it has Cancel as its one control, on the first run it has none.
const composerCard = el("section", "card composercard");
composerCard.setAttribute("aria-label", t("panelNewDesign"));
const composerHead = el("div", "st");
composerHead.insertAdjacentHTML("afterbegin", icon("filePlus", 14));
const cancel = el("button", "btn ghost sm cancel");
cancel.type = "button";
cancel.textContent = t("panelCancel");
cancel.title = t("panelBackToDesigns");
const cancelSlot = el("span", "push");
cancelSlot.append(cancel);
composerHead.append(el("h2", "", t("panelNewDesign")), cancelSlot);
composerCard.append(composerHead, composer.node);
firstRun.append(hello);

// The "+ New" screen: the composer card.
const composeScreen = el("div", "composescreen");

// The first run comes before the list, so with no design here its explanation and composer lead and the other workspaces sit under them.
// A workspace on another host has no designs this machine can read or change: this line says so in place of them (#72).
const remoteNote = el("p", "remotenote", t("panelRemoteUnsupported"));
remoteNote.hidden = true;
document.body.append(top, menu.node, loadNote, bannerHost, notice, firstRun, list.node, updated, composeScreen, remoteNote);

// ---- Rendering ----
const statusOf = (): WorkspaceStatus | null => (chosenWs ? statuses.get(chosenWs) ?? null : null);
const designsHere = (): HomeDesign[] => designs.filter((design) => !chosenWs || design.ws === chosenWs);

function hideStarted(): void {
  if (startedTimer) clearTimeout(startedTimer);
  startedTimer = null;
  started = null;
}
function showStarted(ws: string, brief: string, known: string[], agent: string, problem?: StartProblem): void {
  hideStarted();
  started = { ws, known: new Set(known), brief, agent, at: Date.now(), sawWorking: false, ...(problem ? { problem } : {}) };
  startedTimer = setTimeout(() => {
    hideStarted();
    render();
  }, 10 * 60_000);
  // In a browser the timer is a number; under Node (tests) it must not hold the process open for ten minutes.
  (startedTimer as { unref?: () => void }).unref?.();
}

/** Open canvas on the Sent to card, after the canvas did not open on Create: the problem goes once it opens, else says why again. */
async function openCanvasAgain(sent: NonNullable<typeof started>): Promise<void> {
  try {
    await request("dc.openCanvas", { ws: sent.ws });
    if (started === sent) delete started.problem;
  } catch (error) {
    if (started === sent) started.problem = { text: t("panelSentOpenFailed", { agent: sent.agent, error: describeFailure(error) }), openCanvas: true };
  }
  paintBanner();
}

/** Stop, per workspace: pressed and waiting for the agent to stop, or failed the last time. Dropped when the agent is no longer working. */
const stopping = new Map<string, { pending: boolean; failed: boolean; elsewhere?: string; timer?: ReturnType<typeof setTimeout> }>();
const STOP_WAIT_MS = 15_000;
function stopAgent(ws: string): void {
  if (stopping.get(ws)?.pending) return;
  const mine: { pending: boolean; failed: boolean; elsewhere?: string; timer?: ReturnType<typeof setTimeout> } = { pending: true, failed: false };
  stopping.set(ws, mine);
  paintBanner();
  const settle = (failed: boolean): void => {
    clearTimeout(mine.timer);
    if (stopping.get(ws) !== mine) return;
    mine.pending = false;
    mine.failed = failed;
    paintBanner();
  };
  // When it worked, the banner changes on its own once the agent reports it stopped; if it never does, the button comes back.
  request("dc.stop", { ws })
    .then((answer: { stopped: boolean; blocked?: boolean; workspace?: string | null }) => {
      if (answer.blocked) mine.elsewhere = answer.workspace ?? "";
      if (!answer.stopped) settle(true);
      else {
        mine.timer = setTimeout(() => settle(false), STOP_WAIT_MS);
        (mine.timer as { unref?: () => void }).unref?.();
      }
    })
    .catch(() => settle(true));
}

/**
 * The "Sent to" card is for the wait before the agent shows anything. It goes once the agent's turn has ended (it was seen
 * working and has stopped, or Orca says it finished after the request) or a design of the workspace changed after the request:
 * a revision of an existing design adds no new design, so that is how it is known to be done.
 */
function settleStarted(status: WorkspaceStatus | null): void {
  if (!started) return;
  // A question from the agent is what the person must see now: it takes the card's place, and the card does not come back once it is answered.
  if (status && asksAnswer(status)) {
    hideStarted();
    return;
  }
  if (status?.agent.state === "working") started.sawWorking = true;
  else if (status && (started.sawWorking || (status.agent.state === "done" && status.agent.since !== null && status.agent.since >= started.at))) hideStarted();
  if (started && designs.some((design) => design.ws === started!.ws && design.updatedAt > started!.at)) hideStarted();
}

function paintBanner(): void {
  const status = statusOf();
  if (started && started.ws === chosenWs) settleStarted(status);
  const working = status !== null && status.drawing !== null && runnerOf(status)?.state === "working";
  if (started && started.ws === chosenWs && !working) {
    // Kept while the same request is waiting, so the card is not made (and does not enter) again on every status.
    const sentKey = `${started.at}|${started.problem?.text ?? ""}`;
    if (bannerHost.firstElementChild instanceof HTMLElement && bannerHost.firstElementChild.dataset.sent === sentKey) return;
    const card = el("section", "card working sent");
    card.dataset.sent = sentKey;
    card.setAttribute("aria-label", t("panelWorking"));
    const body = el("div", "wk");
    const line = el("p", "say");
    line.setAttribute("role", "status");
    line.append(t("panelStarted"));
    const quote = el("q", "", started.brief);
    quote.title = started.brief;
    line.append(quote);
    body.append(line);
    // The request went out; what failed after it (opening the canvas) is said here, with a way to try that again.
    const { problem } = started;
    if (problem) {
      const failed = el("p", "stopfail", problem.text);
      failed.setAttribute("role", "alert");
      body.append(failed);
      if (problem.openCanvas) {
        const acts = el("div", "acts");
        const retry = el("button", "btn raised sm", t("panelOpenCanvas"));
        retry.type = "button";
        retry.addEventListener("click", () => void openCanvasAgain(started!));
        acts.append(retry);
        body.append(acts);
      }
    }
    card.append(titleRow(workingMark(), t("panelSentTo", { agent: status?.agent.name || started.agent })), body);
    bannerHost.replaceChildren(card);
    return;
  }
  if (!status) {
    bannerHost.replaceChildren();
    return;
  }
  renderBanner(
    bannerHost,
    { status, designs: designsHere(), now: Date.now(), stop: stopping.get(status.ws) },
    { open: (slug) => void openFromBanner(slug), stop: () => stopAgent(status.ws) },
  );
}

/** Whether the person put the reviews off (Later) and nothing has changed since. */
const putOff = (): boolean => {
  const status = statusOf();
  return status !== null && later[status.ws] === bannerKey(status);
};
/**
 * A Later ends once its workspace's banner has changed. Kept, it would also hide a later review that reads the same
 * ("Claude revised Pricing page") after the banner went on to something else; the stored one goes here.
 */
function forgetChangedLater(): void {
  const kept = Object.entries(later).filter(([ws, key]) => !statuses.has(ws) || bannerKey(statuses.get(ws)!) === key);
  if (kept.length === Object.keys(later).length) return;
  later = Object.fromEntries(kept);
  store("home:later", later);
}
const fail = (error: unknown): void => void (notice.textContent = describeFailure(error));
async function openFromBanner(slug: string): Promise<void> {
  const design = designsHere().find((candidate) => candidate.slug === slug);
  notice.textContent = "";
  try {
    await request("dc.open", { ws: design?.ws ?? chosenWs, slug });
  } catch (error) {
    notice.textContent = t("panelOpenFailed", { title: design?.title ?? slug, reason: describeFailure(error) });
  }
}

// The worker watches design/ for the workspaces the panel shows, so a design an agent draws appears while the canvas is closed.
const watching = new Set<string>();
/** Whether the chosen workspace is on another host: its folder here is not read, watched or written. */
const remoteChosen = (): boolean => workspaces.some((row) => row.ws === chosenWs && row.remote === true);

function watchChosen(): void {
  const ws = chosenWs;
  if (!ws || watching.has(ws) || remoteChosen()) return;
  watching.add(ws);
  void request("dc.watch", { ws }).catch(() => watching.delete(ws));
}

function paintHeader(): void {
  wsSelect.textContent = "";
  const placeholder = new Option(t("panelChooseWorkspace"), "");
  placeholder.disabled = true;
  wsSelect.append(placeholder);
  for (const ws of workspaces) {
    // The part that tells two workspaces apart goes first when the label is long.
    const both = ws.project && ws.project !== ws.name ? [ws.project, ws.name] : [ws.name];
    const label = both.join(" · ");
    const shown = label.length > 40 ? [...both].reverse().join(" · ") : label;
    wsSelect.append(new Option(ws.remote ? t("panelRemoteOption", { name: shown }) : shown, ws.ws));
  }
  wsSelect.selectedIndex = 0;
  if (chosenWs && workspaces.some((ws) => ws.ws === chosenWs)) wsSelect.value = chosenWs;
  // A lone workspace needs no picker.
  if (!wsSelect.value && workspaces.length === 1) wsSelect.value = workspaces[0]!.ws;
  // Until the workspaces are known, the one asked for stays chosen.
  if (loaded) chosenWs = wsSelect.value || null;
  const text = wsSelect.selectedOptions[0]?.text ?? "";
  wsLabel.textContent = chosenWs ? text : workspaces.length === 0 ? t("panelNoWorkspace") : t("panelChooseWorkspace");
  wsPick.title = text;
  wsPick.classList.toggle("solo", workspaces.length <= 1);
  wsSelect.hidden = workspaces.length <= 1;
}

function listView(): ListView {
  return {
    designs,
    workspaces,
    chosen: chosenWs,
    drawing: statusOf()?.drawing ?? null,
    layout: settings.designsList,
    showOthers: settings.showOtherWorkspaces,
    othersOpen,
    filter: filterText,
    showAll,
    later: putOff(),
  };
}

function render(): void {
  document.documentElement.style.setProperty("--oc-pin", pinColor(settings.pinColor));
  paintHeader();
  if (!loaded) {
    for (const node of [bannerHost, list.node, firstRun, composeScreen]) node.hidden = true;
    paintHeadline(headline, null);
    return;
  }
  forgetChangedLater();
  // On another host there is nothing here to list, start or watch: the note says so, and New design is not offered.
  const remote = remoteChosen();
  remoteNote.hidden = !remote;
  newButton.hidden = remote;
  if (remote) {
    newButton.setAttribute("aria-pressed", "false");
    for (const node of [bannerHost, list.node, firstRun, composeScreen]) node.hidden = true;
    paintHeadline(headline, null);
    return;
  }
  watchChosen();
  const view = listView();
  const empty = list.isEmpty(view);
  const composing = screen === "compose" && !empty;
  const who = settings.defaultAgent === "ask" ? t("panelYourAgent") : agentLabel(settings.defaultAgent);
  helloBody.textContent = t("panelHelloBody", { agent: who });
  stepTwo.textContent = t("panelStep2Title", { agent: who });
  // One composer card, in whichever screen shows it. It moves only when its screen changes: appending it again on every paint takes it out of the page, and a focused brief box loses focus.
  const composerScreen = composing ? composeScreen : firstRun;
  if (composerCard.parentElement !== composerScreen) composerScreen.append(composerCard);
  cancel.hidden = !composing;
  firstRun.hidden = composing || !empty;
  composeScreen.hidden = !composing;
  list.node.hidden = composing;
  if (!composing) {
    paintBanner();
    list.render(view);
  }
  bannerHost.hidden = composing;
  const here = designsHere();
  paintHeadline(headline, headlineFor({ status: statusOf(), designs: here, staleSince: stale() ? loadedAt : null }));
  paintUpdated(composing || empty);
  newButton.setAttribute("aria-pressed", String(composing));
  reveal([loadNote, bannerHost.firstElementChild, hello, composerCard, ...list.node.children, updated]);
}

/** The last read failed, and the designs shown are from before it. */
const stale = (): boolean => !loadNote.hidden && loadedAt !== null;

/** The footer: when the newest of this workspace's designs changed, or, while the list is stale, when it was last read, so it agrees with the headline. Hidden on the first run and the composer. */
function paintUpdated(hide = false): void {
  const here = designsHere();
  const latest = here.length > 0 ? (stale() ? loadedAt : Math.max(...here.map((design) => design.updatedAt))) : null;
  updated.hidden = hide || !loaded || latest === null;
  updated.classList.toggle("warn", stale());
  if (!updated.hidden && latest !== null) updatedText.textContent = t("panelUpdated", { when: ago(latest) });
}

// ---- Settings ----
function changeSetting<K extends SettingKey>(key: K, value: Settings[K]): void {
  settings = { ...settings, [key]: value };
  void writeSetting(orca, key, value);
  applySettings();
}
function applySettings(): void {
  composer.settingsChanged();
  menu.sync();
  render();
}

gear.addEventListener("click", () => menu.toggle());

// ---- Screens ----
newButton.addEventListener("click", () => {
  menu.close();
  if (screen !== "compose") {
    screen = "compose";
    render();
  }
  composer.focus();
  // A fresh look at the running agents: a terminal may have closed since the list was read.
  composer.agentsChanged();
});
cancel.addEventListener("click", () => {
  screen = "list";
  render();
  newButton.focus();
});
composeScreen.addEventListener("keydown", (event) => {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.key !== "Escape") return;
  event.preventDefault();
  screen = "list";
  render();
  newButton.focus();
});

// ---- Workspaces ----
// Shows workspace `ws` in the picker, with its designs and its banner, and lists its agents.
function choose(ws: string): void {
  chosenWs = ws || null;
  if (started && started.ws !== chosenWs) hideStarted();
  showAll = false;
  notice.textContent = "";
  render();
  composer.workspaceChanged();
}
wsSelect.addEventListener("change", () => {
  pickedByHand = true;
  choose(wsSelect.value);
});

/** Set when Orca is on a workspace the panel doesn't list yet (a project just added): the next load of the list follows it. */
let followWhenListed = false;

/** The picker shows the focused workspace; one the panel doesn't list yet is looked for in a fresh list. */
async function followFocus(): Promise<void> {
  let ws: string | null = null;
  try {
    ({ ws } = await request("dc.focused", {}));
  } catch {
    return;
  }
  if (!ws || ws === chosenWs) return;
  if (!workspaces.some((row) => row.ws === ws)) {
    followWhenListed = false;
    await refresh();
    if (!workspaces.some((row) => row.ws === ws)) {
      followWhenListed = true;
      return;
    }
  }
  followWhenListed = false;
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
  // What the panel holds may be old (the worker restarted, or events went by while it was hidden): look again unless it just did.
  if (loaded && Date.now() - (loadedAt ?? 0) > REGAIN_RELOAD_MS) void refresh();
}

// Which worker run the panel's data is from. A new one means the worker restarted: its status pushes, caches and the list the panel
// holds are from the run before, so the panel loads again. Found by `dc.ready` (the new worker says so), by a short question now and
// then (the worker may have started before the panel could hear it), and whenever the panel comes back into view.
let workerRun: string | null = null;
const REGAIN_RELOAD_MS = 1_000;
async function checkWorker(): Promise<void> {
  try {
    const { worker } = await request("dc.ping", {}, { timeoutMs: 8_000 });
    if (workerRun !== null && worker !== workerRun) await refresh();
  } catch {
    // No answer: the next try, or the load's own "last updated" note, says so.
  }
}

// ---- Loading ----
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
  if (followWhenListed && !pickedByHand) await followFocus();
}

async function loadHome(): Promise<void> {
  let home: { workspaces: HomeWorkspace[]; designs: HomeDesign[]; worker?: string };
  try {
    home = await request("dc.home", {});
  } catch (error) {
    const stale = loadedAt !== null;
    loadNote.dataset.tone = stale ? "warning" : "danger";
    loadIcon.innerHTML = icon(stale ? "alert" : "octagon", 14);
    loadText.textContent = loadedAt !== null ? t("panelStale", { time: new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" }).format(loadedAt) }) : t("panelLoadFailed", { error: sentence(describeFailure(error)) });
    loadNote.hidden = false;
    if (loaded) render();
    return;
  }
  loadNote.hidden = true;
  loadedAt = Date.now();
  workerRun = (home as { worker?: string }).worker ?? workerRun;
  workspaces = home.workspaces;
  designs = home.designs;
  for (const row of workspaces) statuses.set(row.ws, row.status);
  keepCovers(designs);
  loaded = true;
  // The design the agent was drawing now exists: the hint has done its job.
  if (started && designs.some((design) => design.ws === started!.ws && !started!.known.has(design.slug))) hideStarted();
  render();
  composer.workspaceChanged();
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

// ---- Importing: a zip dropped anywhere on the panel ----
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
  // The worker refuses an import into a workspace on another host; say so here, where the composer that would show it is hidden.
  if (remoteChosen()) {
    notice.textContent = t("panelRemoteUnsupported");
    return;
  }
  const file = dropped.find((f) => /\.zip$/i.test(f.name)) ?? null;
  if (file) void composer.importZip(file);
  else composer.fail(t("dropZipOnly"));
});

// ---- Go ----
chosenWs = await initialWorkspace();
render();
await refresh();
composer.workspaceChanged();
// First run: the brief is the thing to do.
if (loaded && list.isEmpty(listView())) composer.focus();

// Files under design/ change in bursts while an agent draws: one refresh follows the last change by 300 ms (and none waits longer than 1.5 s).
const CHANGE_DEBOUNCE_MS = 300;
const CHANGE_MAX_WAIT_MS = 1_500;
let changeTimer: ReturnType<typeof setTimeout> | null = null;
let changeSince = 0;
function refreshSoon(): void {
  const now = Date.now();
  if (changeTimer) clearTimeout(changeTimer);
  else changeSince = now;
  const wait = Math.max(0, Math.min(CHANGE_DEBOUNCE_MS, changeSince + CHANGE_MAX_WAIT_MS - now));
  changeTimer = setTimeout(() => {
    changeTimer = null;
    void refresh();
  }, wait);
  (changeTimer as { unref?: () => void }).unref?.();
}
orca.plugin.on("dc.changed", refreshSoon);
orca.plugin.on("dc.ready", () => void refresh());
// Orca's workspaces changed (the worker watches them): list them again, and follow Orca onto one the panel didn't know.
orca.plugin.on("dc.workspaces", () => {
  followWhenListed = true;
  void refresh();
});
// The agent's state, the drawing in progress and the banner: pushed whenever they change.
orca.plugin.on("dc.status", ({ ws, status }) => {
  statuses.set(ws, status);
  if (runnerOf(status)?.state !== "working") {
    clearTimeout(stopping.get(ws)?.timer);
    stopping.delete(ws);
  }
  // Each design's state came with it, so the sections re-sort without asking for the list again.
  const states = new Map(status.designs.map((design) => [design.slug, design.state]));
  designs = designs.map((design) => (design.ws === ws && states.has(design.slug) ? { ...design, state: states.get(design.slug)! } : design));
  render();
});
orca.plugin.on("dc.state", ({ ws, slug, state }) => {
  designs = designs.map((design) => (design.ws === ws && design.slug === slug ? { ...design, state } : design));
  render();
});
// A change in Orca Settings applies at once.
orca.settings?.onDidChange?.(() => {
  void readSettings(orca).then((next) => {
    settings = next;
    applySettings();
  });
});
orca.on("workspace.created", () => void refresh());
orca.on("workspace.removed", () => void refresh());
orca.on("workspace.changed", () => {
  void onWorkspaceChanged();
  composer.agentsChanged();
});
// An agent started, finished or went away: the composer's "Running agent" follows.
orca.on("agent.status.changed", () => composer.agentsChanged());
// Orca can show the panel again without a new workspace: a visibility change, or the panel's box coming back on screen.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") onBecameVisible();
});
window.addEventListener("focus", onBecameVisible);
new IntersectionObserver((entries) => {
  if (entries.some((entry) => entry.isIntersecting)) onBecameVisible();
}).observe(document.body);
// Ages and "1 min" read right as time passes.
let ticks = 0;
const tick = setInterval(() => {
  if (!loaded || screen !== "list") return;
  // The footer ticks every 15 s; the rows and the banner re-read their ages every other tick.
  if (++ticks % 2 === 0) render();
  else paintUpdated();
  void checkWorker();
}, 15_000);
(tick as { unref?: () => void }).unref?.();
