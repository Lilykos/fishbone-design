// Bringing a terminal's workspace to the front. On Orca 1.4.287 terminal.sendText only reaches the focused workspace's
// terminals, so Stop and Send both switch to the agent's workspace first (terminal.focus) and go on once Orca reports it focused.
import type { HostCaller } from "./workspace";

/** Whether the focused workspace lists `terminalId` among its terminals; null when Orca will not say. */
export async function isFocused(host: HostCaller, terminalId: string): Promise<boolean | null> {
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
export const FOCUS_WAIT: FocusWait = { stepMs: 100, maxMs: 2000 };

/** Brings the terminal's workspace to the front; false when Orca cannot or does not. */
export async function focusTerminal(host: HostCaller, terminalId: string, wait: FocusWait): Promise<boolean> {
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
