// The agent terminals this worker started itself (launch, native picker, resume). Orca interrupts only terminals
// a plugin opened, so Stop is offered for these and no others. The list is kept in the plugin's own storage
// (key `owned`), so a worker restart doesn't lose it, and entries whose terminal is gone are dropped.
interface Entry {
  /** The workspace the terminal was opened for ("" when unknown); pruning looks at that workspace's agents. */
  ws: string;
  at: number;
}

/** The slice of the plugin's storage this needs. */
export interface OwnedStorage {
  get(key: string): Promise<unknown>;
  set(key: string, value: never): Promise<unknown>;
}

const KEY = "owned";
const LIMIT = 128;
/** A terminal opened this recently may not be listed as an agent yet, so pruning leaves it alone. */
export const PRUNE_GRACE_MS = 2 * 60_000;

let owned = new Map<string, Entry>();
let store: OwnedStorage | null = null;
let ready: Promise<void> = Promise.resolve();
let writes: Promise<unknown> = Promise.resolve();

function persist(): void {
  const target = store;
  if (!target) return;
  const value = Object.fromEntries(owned);
  writes = writes.then(() => target.set(KEY, value as never)).catch(() => {});
}

/** Reads the remembered list from storage; call once when the worker starts. Without storage it is kept in memory only. */
export function loadOwned(storage: OwnedStorage | null): Promise<void> {
  store = storage;
  owned = new Map();
  writes = Promise.resolve();
  ready = (async () => {
    if (!storage) return;
    const stored = (await storage.get(KEY).catch(() => null)) as Record<string, Partial<Entry>> | null;
    if (!stored || typeof stored !== "object") return;
    for (const [terminalId, entry] of Object.entries(stored)) {
      if (entry && typeof entry === "object") owned.set(terminalId, { ws: typeof entry.ws === "string" ? entry.ws : "", at: typeof entry.at === "number" ? entry.at : 0 });
    }
  })();
  return ready;
}

/** Resolves once the remembered list is read, so a first answer isn't given from an empty list. */
export const ownedReady = (): Promise<void> => ready;

/** Records a terminal this worker opened, or (again) one it sent a request to and already owned. */
export function markOwned(terminalId: string, ws = "", now = Date.now()): void {
  owned.delete(terminalId);
  owned.set(terminalId, { ws, at: now });
  if (owned.size > LIMIT) owned.delete(owned.keys().next().value as string);
  persist();
}

export const isOwned = (terminalId: string | null | undefined): boolean => !!terminalId && owned.has(terminalId);

/**
 * Forgets the workspace's terminals that Orca no longer lists as agents. `listed` must come from a successful
 * listing. Recent entries and ones for other workspaces are kept.
 */
export function pruneOwned(ws: string, listed: readonly string[], now = Date.now()): void {
  let changed = false;
  for (const [terminalId, entry] of owned) {
    if (entry.ws !== ws || listed.includes(terminalId) || now - entry.at < PRUNE_GRACE_MS) continue;
    owned.delete(terminalId);
    changed = true;
  }
  if (changed) persist();
}
