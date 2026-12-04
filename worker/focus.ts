// The design the workspace's agent last worked on: set when a request goes out about a design, and when the
// worker sees the agent drawing or revising one. The banner names it after the agent is done, so it says
// "Claude resolved 2 comments on Ember" and not whichever design changed last. Kept in plugin storage
// (key `focus:<ws>`) so a restart doesn't forget it.
import type { OwnedStorage } from "./owned";

export interface Focus {
  slug: string;
  at: number;
}

let store: OwnedStorage | null = null;
const memory = new Map<string, Focus>();

export function bindFocus(storage: OwnedStorage | null): void {
  store = storage;
  memory.clear();
}

export function noteWork(ws: string, slug: string, now = Date.now()): void {
  const known = memory.get(ws);
  if (known?.slug === slug) {
    memory.set(ws, { slug, at: now });
    return;
  }
  const focus = { slug, at: now };
  memory.set(ws, focus);
  void store?.set(`focus:${ws}`, focus as never).catch(() => {});
}

/** A brief for a design that doesn't exist yet: whatever was worked on before no longer is. */
export function clearWork(ws: string): void {
  memory.delete(ws);
  void store?.set(`focus:${ws}`, null as never).catch(() => {});
}

export async function workedOn(ws: string): Promise<Focus | null> {
  const known = memory.get(ws);
  if (known) return known;
  const stored = (await store?.get(`focus:${ws}`).catch(() => null)) as Partial<Focus> | null | undefined;
  if (!stored || typeof stored.slug !== "string" || typeof stored.at !== "number") return null;
  const focus = { slug: stored.slug, at: stored.at };
  memory.set(ws, focus);
  return focus;
}
