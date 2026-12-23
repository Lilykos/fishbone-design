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
  createdMemory.clear();
  briefMemory.clear();
  runMemory.clear();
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

// Designs the agent created in the workspace (seen drawing with placeholder boards), so the banner keeps saying
// "drawing" until the run ends and "drew" after it, and not "revising" once every board exists. A request about the
// design drops it: from then on the agent revises it. Kept in storage (key `created:<ws>`) so a restart doesn't forget.
const CREATED_KEEP_MS = 6 * 3_600_000;
const createdMemory = new Map<string, Record<string, number>>();

async function loadCreated(ws: string, now: number): Promise<Record<string, number>> {
  let known = createdMemory.get(ws);
  if (!known) {
    const stored = (await store?.get(`created:${ws}`).catch(() => null)) as Record<string, unknown> | null | undefined;
    known = {};
    for (const [slug, at] of Object.entries(stored && typeof stored === "object" ? stored : {})) if (typeof at === "number") known[slug] = at;
    createdMemory.set(ws, known);
  }
  for (const [slug, at] of Object.entries(known)) if (now - at > CREATED_KEEP_MS) delete known[slug];
  return known;
}

/** The slugs of the designs the agent created in `ws` and has not been asked about since. */
export async function createdIn(ws: string, now = Date.now()): Promise<string[]> {
  return Object.keys(await loadCreated(ws, now));
}

export async function noteCreated(ws: string, slug: string, now = Date.now()): Promise<void> {
  const known = await loadCreated(ws, now);
  if (known[slug] === undefined) void store?.set(`created:${ws}`, { ...known, [slug]: now } as never).catch(() => {});
  known[slug] = now;
}

/** A request went out about `slug`: it is an existing design now, whoever drew it. */
export async function dropCreated(ws: string, slug: string): Promise<void> {
  await addBriefKnown(ws, slug);
  const known = await loadCreated(ws, Date.now());
  if (known[slug] === undefined) return;
  delete known[slug];
  void store?.set(`created:${ws}`, { ...known } as never).catch(() => {});
}

// A brief for a new design went out to an agent (a fresh launch or one already running): which designs existed then.
// A design that appears afterwards is the agent's own creation, however fast it draws it, so the banner says "drawing"
// until the run ends and "drew" after it, and never "revising". Kept in storage (key `brief:<ws>`).
export interface Brief {
  at: number;
  known: string[];
}
const briefMemory = new Map<string, Brief | null>();

export async function noteBrief(ws: string, known: readonly string[], now = Date.now()): Promise<void> {
  const brief = { at: now, known: [...known] };
  briefMemory.set(ws, brief);
  await store?.set(`brief:${ws}`, brief as never).catch(() => {});
}

/** The latest brief for a new design in `ws`, while it is recent; null when there is none. */
export async function briefed(ws: string, now = Date.now()): Promise<Brief | null> {
  let brief = briefMemory.get(ws);
  if (brief === undefined) {
    const stored = (await store?.get(`brief:${ws}`).catch(() => null)) as Partial<Brief> | null | undefined;
    brief = stored && typeof stored.at === "number" && Array.isArray(stored.known) ? { at: stored.at, known: stored.known.filter((slug): slug is string => typeof slug === "string") } : null;
    briefMemory.set(ws, brief);
  }
  return brief && now - brief.at <= CREATED_KEEP_MS ? brief : null;
}

async function addBriefKnown(ws: string, slug: string): Promise<void> {
  const brief = await briefed(ws);
  if (!brief || brief.known.includes(slug)) return;
  brief.known.push(slug);
  void store?.set(`brief:${ws}`, brief as never).catch(() => {});
}

// The terminal the worker last handed a request to in a workspace, and the design it was about (null for a brief):
// Stop is for that agent while it works, not for whichever agent of the workspace needs the person most. Kept in
// storage (key `run:<ws>`) so a restart doesn't forget it.
export interface Run {
  terminalId: string;
  slug: string | null;
  at: number;
  /** The last look at the turn the request started (stop.ts followRun); absent until it is seen. */
  seen?: { state: string; since: number } | null;
  /** "build" when the request was to build the design in the project: the agent is then building, not drawing. */
  kind?: "build";
}
const runMemory = new Map<string, Run | null>();

export function noteRun(ws: string, terminalId: string, slug: string | null, now = Date.now(), kind?: "build"): void {
  const run: Run = { terminalId, slug, at: now, ...(kind ? { kind } : {}) };
  runMemory.set(ws, run);
  void store?.set(`run:${ws}`, run as never).catch(() => {});
}

/** The run after another look at its turn (stop.ts followRun): kept when unchanged, else stored; null retires it. */
export function updateRun(ws: string, run: Run | null): void {
  if ((runMemory.get(ws) ?? null) === run) return;
  runMemory.set(ws, run);
  void store?.set(`run:${ws}`, run as never).catch(() => {});
}

export async function lastRun(ws: string): Promise<Run | null> {
  let run = runMemory.get(ws);
  if (run === undefined) {
    const stored = (await store?.get(`run:${ws}`).catch(() => null)) as Partial<Run> | null | undefined;
    run = stored && typeof stored.terminalId === "string" && typeof stored.at === "number" && (stored.slug === null || typeof stored.slug === "string")
      ? { terminalId: stored.terminalId, slug: stored.slug, at: stored.at, seen: seenOf(stored.seen), ...(stored.kind === "build" ? { kind: "build" as const } : {}) }
      : null;
    runMemory.set(ws, run);
  }
  return run;
}

const seenOf = (value: unknown): Run["seen"] => {
  const seen = value as Partial<NonNullable<Run["seen"]>> | null | undefined;
  return seen && typeof seen.state === "string" && typeof seen.since === "number" ? { state: seen.state, since: seen.since } : null;
};

/** A workspace that no longer exists keeps nothing. */
export function forgetWorkspace(ws: string): void {
  memory.delete(ws);
  createdMemory.delete(ws);
  briefMemory.delete(ws);
  runMemory.delete(ws);
  void store?.set(`run:${ws}`, null as never).catch(() => {});
  void store?.set(`focus:${ws}`, null as never).catch(() => {});
  void store?.set(`created:${ws}`, null as never).catch(() => {});
  void store?.set(`brief:${ws}`, null as never).catch(() => {});
}
