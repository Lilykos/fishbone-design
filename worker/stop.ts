// Stop: ends the turn of the agent that is drawing; its session and terminal stay, so the person can tell it to carry on.
// Orca's agent.interrupt (host API 1.11) is used when the host has it. Otherwise one Escape is typed into the agent's
// terminal with terminal.sendText, which is how Claude Code and Codex stop a running turn. Never Ctrl+C: in Claude Code it
// clears the input and a second one quits. Only terminals this worker started (owned.ts) and agents whose key is known.
import { summarizeAgents } from "../shared/inbox";
import type { AgentRow } from "../shared/protocol";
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

/** Interrupts the working agent among `rows`; throws when there is none this worker may stop. */
export async function stopAgent(host: HostCaller, rows: readonly AgentRow[], now: number, fail: (message: string) => Error): Promise<{ stopped: boolean }> {
  const { terminalId, state, agent } = summarizeAgents(rows, now);
  await ownedReady();
  if (state !== "working" || !terminalId || !canStop(host, terminalId, agent)) throw fail("[agent_stop] There is no agent here that fishbone Design can stop.");
  if (host.has?.(INTERRUPT_METHOD) === true) {
    const { interrupted } = (await host.call(INTERRUPT_METHOD, { terminalId })) as { interrupted: boolean };
    return { stopped: interrupted === true };
  }
  const sent = (await host.call("terminal.sendText", { terminalId, text: ESCAPE, enter: false })) as { accepted?: boolean } | undefined;
  return { stopped: sent?.accepted !== false };
}
