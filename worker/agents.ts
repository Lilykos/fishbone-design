// Talks to the agents in a workspace. A prompt is written to a request file and the agent gets one
// line pointing at it: multi-line text typed into an agent's terminal is unreliable, and the file
// keeps a record of what was asked.
import { randomBytes } from "node:crypto";
import { link, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { CLI_FILE, DESIGN_DIR, REQUESTS_DIR } from "../shared/design";
import type { AgentRow, LaunchChoice, LaunchResult, RequestKind } from "../shared/protocol";
import { SNAPSHOT_KINDS } from "../shared/snapshots";
import { noteRequest, snapshotBefore } from "./snapshots";
import * as store from "./store";
import { watchRoot } from "./watch";
import { designRoot } from "./paths";
import { migrateOnOpen } from "./migrate";
import type { HostCaller } from "./workspace";
import { markCreate } from "../shared/prompts";
import { clearWork, dropCreated, noteBrief, noteRun, noteWork } from "./focus";
import { FOCUS_WAIT, focusTerminal, isFocused } from "./front";
import { isOwned, markOwned, ownedReady } from "./owned";

export type Target = { kind: "one"; row: AgentRow } | { kind: "choose"; rows: AgentRow[] } | { kind: "none" };

/** The agent kinds Orca's agent.resume takes (its host API). A record that names another kind is not used. */
const AGENT_KINDS: ReadonlySet<string> = new Set([
  "claude", "codebuddy", "codex", "qoder", "qoder-cn", "qwen-code", "gemini", "antigravity", "opencode", "opencode2", "pi", "mimo-code",
  "droid", "grok", "devin", "omp", "prime-agent", "copilot", "cursor", "kimi", "muse", "zcode", "dsh", "jcode", "kiro", "hermes",
]);

/**
 * A session id as the agents write them: letters, digits, dots, dashes and underscores (a UUID or a short name).
 * The record is in a file the person may have edited, so anything else, such as shell text, is refused.
 */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * A recorded agent is `<agent>:<sessionId>`; Paseo recorded bare agent ids, which never match. A record
 * that names an unknown agent or has a session id that isn't plain is treated as no record.
 */
export function parseRecorded(recorded: string | null): { agent: string; sessionId: string } | null {
  if (!recorded) return null;
  const at = recorded.indexOf(":");
  if (at <= 0) return null;
  const agent = recorded.slice(0, at);
  const sessionId = recorded.slice(at + 1);
  if (!AGENT_KINDS.has(agent) || !SESSION_ID.test(sessionId)) return null;
  return { agent, sessionId };
}

export function recordOf(row: AgentRow): string | null {
  return row.agent && row.sessionId ? `${row.agent}:${row.sessionId}` : null;
}

/** Which agent a message goes to. Rows without an agent or a terminal (plain shells) never qualify. */
export function pickTarget(rows: readonly AgentRow[], preferred: string | null): Target {
  const agents = rows.filter((row) => row.agent !== null && row.terminalId !== null);
  const wanted = parseRecorded(preferred);
  const match = wanted && agents.find((row) => row.sessionId === wanted.sessionId);
  if (match) return { kind: "one", row: match };
  if (agents.length === 1) return { kind: "one", row: agents[0]! };
  if (agents.length === 0) return { kind: "none" };
  return { kind: "choose", rows: agents };
}

function stamp(now: number): string {
  return new Date(now).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
}

/** Writes the prompt to design/[<slug>/].requests/<stamp>-<kind>.md; returns the workspace-relative path. */
export async function writeRequest(root: string, slug: string | null, kind: RequestKind, text: string, now = Date.now()): Promise<string> {
  const base = designRoot(root);
  const parent = slug ? path.join(base, slug) : base;
  const folder = path.join(parent, REQUESTS_DIR);
  const dir = path.relative(root, folder);
  // Each folder on the way is checked before it is made, so nothing is made through a link out of the canvas.
  await store.mkdirInside(root, folder);
  // The request history is a record, not something to commit by default. A .gitignore the person edited stays.
  const ignore = path.join(folder, ".gitignore");
  if (!(await exists(ignore))) await store.writeFileAtomic(ignore, "*\n");
  // The name is claimed with an exclusive link, so two requests in the same second never share a file.
  const temporary = path.join(folder, `.${randomBytes(6).toString("hex")}.tmp`);
  await writeFile(temporary, text.endsWith("\n") ? text : `${text}\n`, "utf8");
  try {
    for (let n = 1; ; n++) {
      const rel = path.join(dir, `${stamp(now)}-${kind}${n === 1 ? "" : `-${n}`}.md`);
      try {
        await link(temporary, path.join(root, rel));
        return rel.split(path.sep).join("/");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
  } finally {
    await rm(temporary, { force: true });
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await (await import("node:fs/promises")).stat(file);
    return true;
  } catch {
    return false;
  }
}

export function pointerLine(rel: string): string {
  return `Read ${rel} and do what it asks.`;
}

/**
 * Where the agent runs differs from the folder holding design/ when Orca opened design/ itself as
 * the workspace: then paths an agent is given are made relative to its own folder.
 */
export interface Place {
  root: string;
  cwd: string;
}

function forAgent(place: Place, relFromRoot: string): string {
  if (place.cwd === place.root) return relFromRoot;
  return path.relative(place.cwd, path.join(place.root, relFromRoot)).split(path.sep).join("/");
}

/** The request text with the CLI command made runnable from the agent's folder. */
function localize(place: Place, text: string): string {
  const folder = path.basename(designRoot(place.root));
  const cli = `node ${forAgent(place, `${folder}/${CLI_FILE}`)}`;
  return text.replaceAll(`node ${DESIGN_DIR}/${CLI_FILE}`, cli).replaceAll(`${DESIGN_DIR}/`, `${folder}/`);
}

/** Writes the request (made runnable from the agent's folder) and returns the line that points at it. */
/** A request on disk, and the one line that points an agent at it. `path` is as the agent sees it. */
export interface Pointer {
  request: string;
  path: string;
  line: string;
  /** True when the pages could not be snapshotted before this request: it went out anyway, and the person is told. */
  snapshotFailed?: boolean;
}

async function prepare(place: Place, slug: string | null, kind: RequestKind, text: string, now: number, requestId?: string): Promise<Pointer> {
  const marked = requestId ? markCreate(text, requestId) : text;
  // A request that asks the agent to change a design first keeps the pages as they are. A snapshot that can't be taken never holds the request back.
  const snapshot = slug && SNAPSHOT_KINDS.has(kind) ? await snapshotBefore(place.root, slug, kind, text, now) : null;
  const request = await writeRequest(place.root, slug, kind, localize(place, marked), now);
  if (slug && snapshot && snapshot.status !== "failed") await noteRequest(place.root, slug, snapshot.id, path.basename(request));
  // The comment ids it sends, so the agent's "resolve <slug> 3" resolves the #3 it was sent.
  if (slug && kind === "comments") await store.recordSentIds(place.root, path.join(place.root, request), text);
  const shown = forAgent(place, request);
  return { request, path: shown, line: pointerLine(shown), ...(snapshot?.status === "failed" ? { snapshotFailed: true } : {}) };
}

const RECORD_WAIT_MS = 30_000;

/** Records the agent's session for the design as soon as Orca reports one (it can lag the start). */
function recordWhenKnown(host: HostCaller, workspaceId: string, root: string, slug: string, terminalId: string): void {
  void (async () => {
    const end = Date.now() + RECORD_WAIT_MS;
    while (Date.now() < end) {
      const row = (await listAgents(host, workspaceId)).find((candidate) => candidate.terminalId === terminalId);
      const record = row && recordOf(row);
      if (record) {
        await store.rememberDesignAgent(root, slug, record);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  })().catch(() => {});
}

export async function listAgents(host: HostCaller, workspaceId: string): Promise<AgentRow[]> {
  const answer = (await host.call("agents.list", { workspaceId })) as { agents: (AgentRow & { sessionId?: string | null; stateStartedAt?: number })[] };
  return answer.agents.map((row) => ({
    terminalId: row.terminalId,
    title: row.title,
    agent: row.agent,
    state: row.state,
    sessionId: row.sessionId ?? null,
    stateStartedAt: row.stateStartedAt ?? null,
  }));
}

const POLL_MS = 500;
/** Under plugin.request's 30 s default, so the caller hears back either way. */
const READY_WAIT_MS = 25_000;

/**
 * Waits until Orca lists the terminal as an idle agent, so text typed into it reaches the agent's
 * prompt. Orca's own launch-prompt delivery raced Claude Code's start-up in practice
 * ("agent_launch_terminal_not_running_agent"), so launches and resumes type their prompt this way.
 */
async function waitForAgent(host: HostCaller, workspaceId: string, terminalId: string): Promise<AgentRow | null> {
  const end = Date.now() + READY_WAIT_MS;
  for (;;) {
    const row = (await listAgents(host, workspaceId)).find((candidate) => candidate.terminalId === terminalId) ?? null;
    if (row && row.state !== "working") return row;
    if (Date.now() > end) return row;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/** Resumes a recorded session and waits until Orca lists it, idle, in that terminal. */
async function resume(host: HostCaller, workspaceId: string, recorded: { agent: string; sessionId: string }): Promise<string> {
  const { terminalId, started } = (await host.call("agent.resume", { workspaceId, ...recorded })) as { terminalId: string; started: boolean };
  // Orca did not start this one: a terminal already runs the session (in another worktree, say). It is not ours to
  // stop, and waiting for it to show a prompt here would only time out, so the send fails now.
  if (!started) {
    throw coded("action_failed", `[agent_elsewhere] The ${recorded.agent} session for this design is already running elsewhere in Orca. Send from its terminal there, or stop it there and send again.`);
  }
  markOwned(terminalId, workspaceId);
  // Never type into the terminal unless Orca lists an agent there (plan focus item 5).
  if (!(await waitForAgent(host, workspaceId, terminalId))) {
    throw coded("action_failed", `[agent_not_ready] The ${recorded.agent} agent didn't resume in time. It's still open in its terminal, so send again once it shows a prompt.`);
  }
  return terminalId;
}

/**
 * How long a just-started agent's refusals are retried, and how long a terminal is left alone after a
 * line before the next one is typed into it; tests shorten them.
 */
export const typing = { retryMs: 1_000, waitMs: 20_000, settleMs: 500, focusWait: FOCUS_WAIT };

/** Per terminal, the end of the last line typed (or being typed) into it. */
const typingQueue = new Map<string, Promise<void>>();

/**
 * Runs `type` once every earlier line for this terminal is typed and has had a moment to settle, so two
 * requests sent at once reach the agent as two lines, each with its own Enter. Seen live: typed together,
 * they arrived as one line ("…do what it asks.Read …").
 */
function inTurn<T>(terminalId: string, type: () => Promise<T>): Promise<T> {
  const previous = typingQueue.get(terminalId) ?? Promise.resolve();
  const result = previous.then(type);
  const settled = result.then(
    () => new Promise<void>((resolve) => setTimeout(resolve, typing.settleMs)),
    () => undefined,
  );
  typingQueue.set(terminalId, settled);
  void settled.then(() => {
    if (typingQueue.get(terminalId) === settled) typingQueue.delete(terminalId);
  });
  return result;
}

/** The request is saved even when its pointer can't be typed, so the message names the file to paste. */
function notAccepted(pointer: Pointer): Error {
  return coded(
    "action_failed",
    `[input_not_accepted] The agent isn't taking input yet, but your request is saved in ${pointer.path}. Paste "${pointer.line}" into its terminal, or send again once it shows a prompt.`,
  );
}

/** The agent's workspace is not the one in front and Orca would not switch to it; the request is saved. */
function notInFront(pointer: Pointer): Error {
  return coded(
    "action_failed",
    `[workspace_not_focused] Couldn't reach the agent: its workspace isn't the one in front, and Orca wouldn't switch to it. Open that workspace, then send again. Your request is saved in ${pointer.path}.`,
  );
}

/** Host refusals that will not change by waiting: the text is not tried again. */
const LASTING = new Set(["invalid_request", "invalid_params", "unknown_method", "capability_denied", "not_permitted", "cancelled", "too_large"]);

/**
 * Types the pointer into the agent's terminal. It counts as delivered only when Orca answers
 * { accepted: true }. A just-started agent (launched or resumed) is listed before its terminal takes
 * plugin input, and Orca refuses the text meanwhile (seen live as consent_required, or as
 * { accepted: false }), so those refusals are retried for a while; a running agent gets one try.
 * On a final refusal the request file stays and the error says how to hand it over by hand.
 */
function deliver(host: HostCaller, terminalId: string, pointer: Pointer, starting: boolean): Promise<void> {
  return inTurn(terminalId, () => typeLine(host, terminalId, pointer, starting));
}

async function typeLine(host: HostCaller, terminalId: string, pointer: Pointer, starting: boolean): Promise<void> {
  // On Orca 1.4.287 only the focused workspace's terminals take text, so an agent in another workspace is brought to the front
  // first, as Stop does; when Orca will not, nothing is typed and the send is not reported as delivered.
  if ((await isFocused(host, terminalId)) === false && host.has?.("terminal.focus") === true && !(await focusTerminal(host, terminalId, typing.focusWait))) {
    throw notInFront(pointer);
  }
  const end = Date.now() + (starting ? typing.waitMs : 0);
  for (;;) {
    let lasting = false;
    try {
      const sent = (await host.call("terminal.sendText", { terminalId, text: pointer.line, enter: true })) as { accepted?: unknown } | undefined;
      if (sent?.accepted === true) return;
    } catch (error) {
      lasting = LASTING.has((error as { code?: string } | null)?.code ?? "");
    }
    if (lasting || Date.now() >= end) throw notAccepted(pointer);
    await new Promise((resolve) => setTimeout(resolve, typing.retryMs));
  }
}

export const NATIVE_PICKER_METHOD = "agent.launchWithPicker";

type LaunchInput = LaunchChoice & { workspaceId: string; root: string; cwd?: string; signal?: AbortSignal };

/** In the native flow, approval comes before the request is written. */
async function launchWith(
  host: HostCaller,
  { workspaceId, agent, nativePicker, signal }: LaunchInput,
  prepareRequest: () => Promise<Pointer>,
  beforeDelivery?: (terminalId: string, row: AgentRow) => void,
): Promise<LaunchResult> {
  const params = { workspaceId, ...(agent ? { agent } : {}) };
  const failLaunch = (error: unknown): never => {
    if (signal?.aborted) throw coded("cancelled", "The agent launch was cancelled.");
    const reason = (error instanceof Error ? error.message : "").trim().replace(/\.$/, "");
    throw coded("action_failed", `[agent_launch] Couldn't start the agent: ${reason || "Orca did not say why"}.`);
  };
  let pointer: Pointer;
  let terminalId: string;
  let launchedAgent: string;
  if (nativePicker) {
    const chosen = (await host.call(NATIVE_PICKER_METHOD, params, { signal }).catch(failLaunch)) as
      | { cancelled: true }
      | { cancelled: false; terminalId: string; agent: string };
    if (chosen.cancelled) return chosen;
    ({ terminalId, agent: launchedAgent } = chosen);
    pointer = await prepareRequest();
  } else {
    if (!agent) throw coded("invalid_params", "Choose an agent.");
    pointer = await prepareRequest();
    ({ terminalId } = (await host.call("agent.launch", params, { signal }).catch(failLaunch)) as { terminalId: string });
    launchedAgent = agent;
  }
  markOwned(terminalId, workspaceId);
  const row = await waitForAgent(host, workspaceId, terminalId);
  if (!row) throw coded("action_failed", `[agent_not_ready] The ${launchedAgent} agent didn't start in time. It's still open in its terminal, so send again once it shows a prompt.`);
  beforeDelivery?.(terminalId, row);
  await deliver(host, terminalId, pointer, true);
  return { terminalId, request: pointer.request, agent: launchedAgent, ...(pointer.snapshotFailed ? { snapshotFailed: true as const } : {}) };
}

function coded(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

export interface SendInput {
  workspaceId: string;
  root: string;
  /** The workspace's own folder, where its agents run; defaults to root. */
  cwd?: string;
  /** null for a message about no design yet (a new brief). */
  slug: string | null;
  kind: RequestKind;
  text: string;
  terminalId?: string;
}

/** Writes the request and types its pointer into the chosen, recorded, resumed or only agent. */
export async function send(host: HostCaller, input: SendInput, now = Date.now()): Promise<{ terminalId: string; request: string; snapshotFailed?: true }> {
  const rows = await listAgents(host, input.workspaceId);
  // A record that parseRecorded refuses is no record: it is never resumed, and the next agent that answers replaces it.
  const stored = input.slug ? ((await store.readDesignAgents(input.root))[input.slug] ?? null) : null;
  const recorded = parseRecorded(stored) ? stored : null;
  let terminalId = input.terminalId ?? null;
  let resumed = false;
  if (terminalId && !rows.some((row) => row.terminalId === terminalId && row.agent)) {
    throw coded("invalid_params", "[terminal_not_agent] That terminal isn't running an agent. Pick another agent or terminal.");
  }
  if (!terminalId) {
    const target = pickTarget(rows, recorded);
    const wanted = parseRecorded(recorded);
    if (target.kind === "one" && (!wanted || target.row.sessionId === wanted.sessionId)) terminalId = target.row.terminalId;
    else if (wanted) {
      terminalId = await resume(host, input.workspaceId, wanted);
      resumed = true;
    }
    else if (target.kind === "one") terminalId = target.row.terminalId;
    else
      throw target.kind === "none"
        ? coded("invalid_params", "[no_agent] No agent is running in this workspace. Start an agent in a terminal here, then send again.")
        : coded("invalid_params", "[choose_agent] Several agents are running in this workspace. Choose which one should get this.");
  }
  // An agent this plugin launched earlier stays ours when it gets another request; one the person started is never marked.
  await ownedReady();
  if (isOwned(terminalId)) markOwned(terminalId!, input.workspaceId);
  const chosen = rows.find((row) => row.terminalId === terminalId);
  if (input.slug && !recorded && chosen && recordOf(chosen)) await store.rememberDesignAgent(input.root, input.slug, recordOf(chosen)!);
  // A new design's request carries an id its create command passes on, so the design is recorded as this agent's.
  const requestId = !input.slug && input.kind === "new" ? newRequestId() : undefined;
  const pointer = await prepare({ root: input.root, cwd: input.cwd ?? input.root }, input.slug, input.kind, input.text, now, requestId);
  let cancelTracking: (() => void) | undefined;
  if (input.slug) {
    noteWork(input.workspaceId, input.slug, now);
    await dropCreated(input.workspaceId, input.slug);
  } else {
    clearWork(input.workspaceId);
    const known = await store.listSlugs(input.root);
    await noteBrief(input.workspaceId, known, now);
    if (requestId) {
      cancelTracking = trackCreation(host, { workspaceId: input.workspaceId, root: input.root, terminalId: terminalId!, requestId, known, record: chosen ? recordOf(chosen) : null });
    }
  }
  try {
    await deliver(host, terminalId!, pointer, resumed);
  } catch (error) {
    // Not delivered: no agent works on this request, so no design is waited for or claimed for it (RR2-6).
    cancelTracking?.();
    throw error;
  }
  noteRun(input.workspaceId, terminalId!, input.slug, now, input.kind === "build" ? "build" : undefined);
  return { terminalId: terminalId!, request: pointer.request, ...(pointer.snapshotFailed ? { snapshotFailed: true as const } : {}) };
}

const TRACK_MS = 30 * 60_000;

/**
 * Starts an agent on a request about an existing design (Orca: the send sheet's Start), and records
 * its session for that design.
 */
export async function launch(
  host: HostCaller,
  input: LaunchInput & { slug: string; kind: RequestKind; text: string },
  now = Date.now(),
): Promise<LaunchResult> {
  const result = await launchWith(host, input, () =>
    prepare({ root: input.root, cwd: input.cwd ?? input.root }, input.slug, input.kind, input.text, now),
  );
  if (!result.cancelled) {
    noteRun(input.workspaceId, result.terminalId, input.slug, now, input.kind === "build" ? "build" : undefined);
    noteWork(input.workspaceId, input.slug, now);
    await dropCreated(input.workspaceId, input.slug);
  }
  if (!result.cancelled) recordWhenKnown(host, input.workspaceId, input.root, input.slug, result.terminalId);
  return result;
}

/**
 * Starts an agent on a brief. The design it creates is recorded as that agent's (see trackCreation), so
 * the canvas sends its comments back to the same session.
 */
export async function start(
  host: HostCaller,
  input: LaunchInput & { text: string; cli?: string },
  now = Date.now(),
): Promise<LaunchResult> {
  clearWork(input.workspaceId);
  const known = await store.listSlugs(input.root);
  await noteBrief(input.workspaceId, known, now);
  const requestId = newRequestId();
  let cancelTracking: (() => void) | undefined;
  const result = await launchWith(
    host,
    input,
    async () => {
      // New design: a canvas under an older name moves first, when that is safe (see migrateOnOpen).
      await migrateOnOpen(host, input.workspaceId, input.root, input.cwd ?? input.root);
      await store.initCanvas(input.root, input.cli);
      return prepare({ root: input.root, cwd: input.cwd ?? input.root }, null, "new", input.text, now, requestId);
    },
    // Before the agent gets its request, so nothing it creates can be missed.
    (terminalId, row) => {
      cancelTracking = trackCreation(host, { workspaceId: input.workspaceId, root: input.root, terminalId, requestId, known, record: recordOf(row) });
    },
  ).catch((error: unknown) => {
    // The brief never reached the agent: no design is waited for or claimed for it (RR2-6).
    cancelTracking?.();
    throw error;
  });
  if (result.cancelled) return result;
  noteRun(input.workspaceId, result.terminalId, null, now);
  return result;
}

// ---- Which agent created a design (review C8) ----------------------------------------------------

function newRequestId(): string {
  return `r-${randomBytes(6).toString("hex")}`;
}

/** Per workspace, the new-design requests whose design is still awaited. */
const creating = new Map<string, Set<string>>();
const trackers = new Set<() => void>();
const TRACK_POLL_MS = 2_000;

interface Creation {
  workspaceId: string;
  root: string;
  terminalId: string;
  requestId: string;
  /** The designs there were before the request. */
  known: readonly string[];
  /** The agent's session, when Orca has reported it already. */
  record: string | null;
}

/**
 * Waits for the design a new-design request creates and records it as made by that request's agent. A
 * design names its request in .requests/created.json (written by the CLI's create --request), so two
 * agents started at once each get their own. A design without that mark is taken only when it is the one
 * new unmarked design and this is the workspace's one request waiting for a design; otherwise it is left
 * unrecorded (RR2-6): an unknown author offers no Stop, a wrong one could stop an unrelated turn. The
 * agent's session is taken from Orca as soon as it reports one, so an agent that ends quickly is still
 * known. Returns what stops the wait, for a request that was not delivered.
 */
function trackCreation(host: HostCaller, creation: Creation): () => void {
  const waiting = creating.get(creation.workspaceId) ?? new Set<string>();
  waiting.add(creation.requestId);
  creating.set(creation.workspaceId, waiting);
  const seen = new Set(creation.known);
  let record = creation.record;
  let running: Promise<void> | null = null;
  let again = false;
  let done = false;

  const scan = async () => {
    if (!record) {
      const row = (await listAgents(host, creation.workspaceId)).find((candidate) => candidate.terminalId === creation.terminalId);
      record = row ? recordOf(row) : null;
    }
    let ours: string | null = null;
    const unmarked: string[] = [];
    for (const slug of await store.listSlugs(creation.root)) {
      if (done || seen.has(slug)) continue;
      const by = await store.readCreatedBy(creation.root, slug);
      if (by === null) unmarked.push(slug);
      else if (by === creation.requestId) ours ??= slug;
      else seen.add(slug);
    }
    if (done) return;
    if (ours === null && unmarked.length > 0) {
      // Whose an unmarked design is, is a guess: made only when nothing else could have made it.
      if (unmarked.length === 1 && creating.get(creation.workspaceId)?.size === 1) ours = unmarked[0]!;
      else for (const slug of unmarked) seen.add(slug);
    }
    // Recorded once Orca reports the session; until then the next look tries again.
    if (ours === null || !record) return;
    await store.rememberDesignAgent(creation.root, ours, record);
    finish();
  };
  const check = () => {
    if (done) return;
    if (running) {
      again = true;
      return;
    }
    running = (async () => {
      do {
        again = false;
        await scan().catch(() => {});
      } while (again && !done);
    })().finally(() => {
      running = null;
    });
  };
  const unwatch = watchRoot(creation.root, check);
  const poll = setInterval(check, TRACK_POLL_MS);
  poll.unref?.();
  const timer = setTimeout(finish, TRACK_MS);
  timer.unref?.();
  function finish() {
    if (done) return;
    done = true;
    unwatch();
    clearInterval(poll);
    clearTimeout(timer);
    trackers.delete(finish);
    waiting.delete(creation.requestId);
    if (waiting.size === 0 && creating.get(creation.workspaceId) === waiting) creating.delete(creation.workspaceId);
  }
  trackers.add(finish);
  return finish;
}

/** Whether a new-design request in the workspace still waits for its design. */
export function awaitingDesign(workspaceId: string): boolean {
  return (creating.get(workspaceId)?.size ?? 0) > 0;
}

/** Stops waiting for new designs (the worker is stopping). */
export function stopTracking(): void {
  for (const finish of [...trackers]) finish();
}
