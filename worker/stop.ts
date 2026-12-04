// Stop: asks Orca to interrupt (Ctrl+C) the agent that is drawing. The agent's turn ends; its session and terminal stay.
// Orca allows it only for a terminal this plugin opened, and forgets those on restart, so this worker keeps its own list
// (owned.ts) and offers Stop only for agents on it, and only when this Orca has the call (host API 1.11).
import { summarizeAgents } from "../shared/inbox";
import type { AgentRow } from "../shared/protocol";
import { isOwned } from "./owned";
import type { HostCaller } from "./workspace";

export const INTERRUPT_METHOD = "agent.interrupt";

/** Whether Stop can work for the agent in this terminal. */
export const canStop = (host: HostCaller, terminalId: string | null): boolean => host.has?.(INTERRUPT_METHOD) === true && isOwned(terminalId);

/** Interrupts the working agent among `rows`; throws when there is none this worker may stop. */
export async function stopAgent(host: HostCaller, rows: readonly AgentRow[], now: number, fail: (message: string) => Error): Promise<{ stopped: boolean }> {
  const { terminalId, state } = summarizeAgents(rows, now);
  if (state !== "working" || !terminalId || !canStop(host, terminalId)) throw fail("[agent_stop] There is no agent here that fishbone Design can stop.");
  const { interrupted } = (await host.call(INTERRUPT_METHOD, { terminalId })) as { interrupted: boolean };
  return { stopped: interrupted === true };
}
