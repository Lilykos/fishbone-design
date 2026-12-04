// The agent terminals this worker started itself (launch, native picker, resume). Orca interrupts only terminals
// a plugin opened, and remembers that only until it restarts; so Stop is offered for these and no others.
const owned = new Set<string>();
const LIMIT = 128;

export function markOwned(terminalId: string): void {
  owned.delete(terminalId);
  owned.add(terminalId);
  if (owned.size > LIMIT) owned.delete(owned.values().next().value as string);
}

export const isOwned = (terminalId: string | null | undefined): boolean => !!terminalId && owned.has(terminalId);
