// Stop: ends the turn of the agent that is drawing; its session and terminal stay, so the person can tell it to carry on.
// Orca's agent.interrupt (host API 1.11) is used when the host has it. Otherwise one Escape is typed into the agent's
// terminal with terminal.sendText, which is how Claude Code and Codex stop a running turn. On Orca 1.4.287 sendText only
// reaches the focused workspace's terminals, so when the agent is in another workspace that one is focused first
// (terminal.focus) and the Escape goes once Orca reports it focused. Never Ctrl+C: in Claude Code it
// clears the input and a second one quits. Only terminals this worker started (owned.ts) and agents whose key is known.
import { agentStateOf, summarizeAgents } from "../shared/inbox";
import type { AgentRow } from "../shared/protocol";
import { parseRecorded } from "./agents";
import type { Run } from "./focus";
import { isOwned, ownedReady } from "./owned";
import type { HostCaller } from "./workspace";

export const INTERRUPT_METHOD = "agent.interrupt";
export const ESCAPE = "\u001b";
/** Agents whose way of stopping a turn is known to be Escape. */
const ESCAPE_AGENTS = new Set(["claude", "codex"]);

/** Whether Stop can work for the agent of this kind in this terminal. */
export function canStop(host: HostCaller, terminalId: string | null, agent: string | null): boolean {
  if (!isOwned(terminalId)) return false;
  return host.has?.(INTERRUPT_METHOD) === true || (!!agent && ESCAPE_AGENTS.has(agent));
}

/** How soon after a request is typed the agent's turn on it has to have begun to count as that turn. */
export const TURN_START_MS = 60_000;

/** One look at a terminal's agent: Orca's state for it and since when (null when Orca did not say). */
export interface TurnSeen {
  terminalId: string | null;
  state: string;
  since: number | null;
}

const LIVE = new Set(["working", "blocked", "waiting"]);

/**
 * The run after one look at its terminal. The turn the request started is the first working spell that began within
 * TURN_START_MS of it (or was already going when it was typed); it is recorded in `seen` and followed through questions
 * (blocked, waiting). The run is retired (null) when that turn ends, when a turn begins long after the request without
 * one seen before, or when a new working spell shows up with nothing seen in between, since that may be another turn.
 */
export function followRun(run: Run, look: TurnSeen, now: number): Run | null {
  if (look.terminalId !== run.terminalId) return run;
  const since = look.since ?? now;
  const live = LIVE.has(look.state);
  const prev = run.seen ?? null;
  if (!prev) {
    if (!live) return since >= run.at ? null : run;
    if (since > run.at + TURN_START_MS) return null;
    // A question from before the request is not the turn on it; the working spell after it is.
    if (look.state !== "working" && since < run.at) return run;
    return { ...run, seen: { state: look.state, since } };
  }
  if (prev.state === look.state && prev.since === since) return run;
  if (!live) return since >= prev.since ? null : run;
  if (since < prev.since) return run;
  if (look.state === "working" && prev.state === "working") return null;
  return { ...run, seen: { state: look.state, since } };
}

/** The run after a look at every row: what its terminal says now. */
export function followRows(run: Run | null, rows: readonly AgentRow[], now: number): Run | null {
  if (!run) return null;
  const row = rows.find((candidate) => candidate.terminalId === run.terminalId);
  return row ? followRun(run, { terminalId: row.terminalId, state: row.state, since: row.stateStartedAt ?? null }, now) : run;
}

/**
 * The agent Stop is for: the one on the design being drawn, or on the last request when nothing is drawn yet.
 * Known from the turn the last request started in its terminal (`run`, while that turn lasts), else from the session
 * recorded as the design's author. null when neither names an agent that is working now, so Stop is not offered.
 */
export function stopTarget(
  rows: readonly AgentRow[],
  now: number,
  drawing: { slug: string; mode: "creating" | "revising" } | null,
  run: Run | null,
  recorded: Readonly<Record<string, string>>,
): AgentRow | null {
  const working = (match: (row: AgentRow) => boolean) =>
    rows.find((row) => row.agent !== null && row.terminalId !== null && match(row) && agentStateOf(row, now) === "working") ?? null;
  const live = followRows(run, rows, now);
  const byRun = live?.seen?.state === "working" ? working((row) => row.terminalId === live.terminalId && (row.stateStartedAt ?? now) === live.seen!.since) : null;
  if (!drawing) return byRun;
  // A brief's agent is the one making a new design.
  if (byRun && (live!.slug === drawing.slug || (live!.slug === null && drawing.mode === "creating"))) return byRun;
  const author = parseRecorded(recorded[drawing.slug] ?? null);
  return author ? working((row) => row.sessionId === author.sessionId) : null;
}

/** Whether the focused workspace lists `terminalId` among its terminals; null when Orca will not say. */
async function isFocused(host: HostCaller, terminalId: string): Promise<boolean | null> {
  try {
    const context = (await host.call("workspace.readContext", {})) as { terminals?: { id: string }[] } | null;
    if (context === null) return false;
    return Array.isArray(context?.terminals) ? context.terminals.some((terminal) => terminal.id === terminalId) : null;
  } catch {
    return null;
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** How long to wait for Orca to report the switched-to workspace as focused. */
export interface FocusWait {
  stepMs: number;
  maxMs: number;
}
const FOCUS_WAIT: FocusWait = { stepMs: 100, maxMs: 2000 };

/** Brings the terminal's workspace to the front; false when Orca cannot or does not. */
async function focusTerminal(host: HostCaller, terminalId: string, wait: FocusWait): Promise<boolean> {
  if (host.has?.("terminal.focus") !== true) return false;
  try {
    const { focused } = (await host.call("terminal.focus", { terminalId })) as { focused: boolean };
    if (focused !== true) return false;
  } catch {
    return false;
  }
  // Done when Orca reports it focused (or will not say); when the wait runs out first, it is not.
  for (let waited = 0; ; waited += wait.stepMs) {
    if ((await isFocused(host, terminalId)) !== false) return true;
    if (waited >= wait.maxMs) return false;
    await pause(wait.stepMs);
  }
}

/**
 * Interrupts the working agent among `rows`; throws when there is none this worker may stop. `blocked` means the agent's
 * workspace is not the focused one and Orca would not switch to it: the person has to open it and press Stop again.
 */
export async function stopAgent(
  host: HostCaller,
  rows: readonly AgentRow[],
  now: number,
  fail: (message: string) => Error,
  wait: FocusWait = FOCUS_WAIT,
): Promise<{ stopped: boolean; blocked?: true }> {
  const { terminalId, state, agent } = summarizeAgents(rows, now);
  await ownedReady();
  if (state !== "working" || !terminalId || !canStop(host, terminalId, agent)) throw fail("[agent_stop] There is no agent here that fishbone Design can stop.");
  if (host.has?.(INTERRUPT_METHOD) === true) {
    const { interrupted } = (await host.call(INTERRUPT_METHOD, { terminalId })) as { interrupted: boolean };
    return { stopped: interrupted === true };
  }
  const switched = (await isFocused(host, terminalId)) === false;
  if (switched && !(await focusTerminal(host, terminalId, wait))) return { stopped: false, blocked: true };
  try {
    const sent = (await host.call("terminal.sendText", { terminalId, text: ESCAPE, enter: false })) as { accepted?: boolean } | undefined;
    return { stopped: sent?.accepted !== false };
  } catch (error) {
    if (switched) return { stopped: false, blocked: true };
    throw error;
  }
}
