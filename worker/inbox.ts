// The inbox: what the agent is doing in each workspace, which design it is drawing, which designs
// need the person, and the one sentence all of that boils down to. Computed from agents.list, the
// design files and what the person last opened; pushed to open panels and editors as `dc.status`,
// shown in the status bar, and used for notifications.
import type { OrcaWorkerApi } from "orca/worker";
import { createHash } from "node:crypto";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { MANIFEST_FILE, REQUESTS_DIR } from "../shared/design";
import { t } from "../editor/i18n";
import {
  agentDisplayName,
  bannerFor,
  idleBar,
  notificationTitle,
  groupRounds,
  agentStateOf,
  parseRequestName,
  progressOf,
  stateOf,
  summarizeAgents,
  type Banner,
  type CommentRounds,
  type DesignState,
  type DrawingProgress,
  type RequestRecord,
  type WorkspaceStatus,
} from "../shared/inbox";
import { readSettings } from "../shared/settings";
import type { DesignSummary } from "../shared/views";
import type { AgentRow } from "../shared/protocol";
import { listAgents, parseRecorded } from "./agents";
import type { Run } from "./focus";
import { briefed, createdIn, forgetWorkspace, lastRun as lastRequestRun, noteCreated, noteWork, updateRun, workedOn } from "./focus";
import { pruneOwned, ownedReady } from "./owned";
import { canStop, followRows, followRun, stopTarget } from "./stop";
import { STATUS_ITEM } from "./commands";
import { focusedWorkspace } from "./home";
import { TWEAKS_FILE } from "../shared/tweaks";
import { designDir, PathError } from "./paths";
import { type DesignFacts, listFacts } from "./facts";
import * as store from "./store";
import { summarizePaths, watchRoot } from "./watch";
import { resolveWorkspace, workspaceDisplayName, listWorkspaceRows, type HostCaller } from "./workspace";

/** Pages the agent wrote this long before it began working still count as its work (a request lands just before it starts). */
const START_SLACK_MS = 5_000;
/** When Orca doesn't say when the agent began, look this far back. */
const UNKNOWN_START_MS = 10 * 60_000;
/** The most designs whose pages are read to find the one being drawn. */
const CANDIDATES = 6;

/** When Orca announces a workspace change but its list is the same as before, look again after each of these (ms). */
const LOOKS = [800, 2_500];

/** Between two refreshes driven by file changes while the agent works. State changes of the agent itself are never held back. */
export const MIN_REFRESH_MS = 750;

/** How long to wait before a refresh caused by files, given when the last one ran (0 means go now). */
export function nextRefreshDelay(lastRunAt: number | undefined, now: number, min = MIN_REFRESH_MS): number {
  return lastRunAt === undefined ? 0 : Math.max(0, lastRunAt + min - now);
}

/** The page `dc.mjs create` leaves for each artboard until the agent writes the real one. */
const PLACEHOLDER = 'data-dc-id="placeholder"';

/** The placeholder `dc.mjs create` leaves is small: a bigger page is not one, and is never read here. */
const PLACEHOLDER_MAX_BYTES = 4096;

/**
 * Whether the artboard's page is still the placeholder `dc.mjs create` leaves; a missing page counts too. Read only up to
 * PLACEHOLDER_MAX_BYTES and only inside the design folder (RR2-2): a page too big for the canvas, or one that links out, is
 * the agent's page, not a placeholder.
 */
async function isPlaceholder(root: string, slug: string, file: string): Promise<boolean> {
  try {
    return (await store.readSmallPage(root, slug, file, PLACEHOLDER_MAX_BYTES))?.includes(PLACEHOLDER) ?? false;
  } catch (error) {
    return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
  }
}

/** One design's facts, read now (or kept from the last look when its files have not changed). */
async function factsOf(root: string, slug: string): Promise<DesignFacts> {
  return (await listFacts(root, [slug], false))[0]!;
}

/** Whether each page of a design is still the placeholder, kept with the facts of the files it was read from. */
const placeholders = new WeakMap<DesignFacts, Promise<boolean[]>>();

/** What the worker remembers per workspace (plugin storage, key `inbox:<ws>`). */
interface Seen {
  /** When the workspace's designs were first looked at: nothing older needs the person. */
  baseline: number;
  designs: Record<
    string,
    {
      openedAt: number;
      /**
       * The mtime of a file after the person's own last write to it: each artboard's page by artboard id, and
       * `design.json` and `tweaks` (tweaks.json). A write whose mtime is the recorded one is theirs, not the agent's.
       */
      own?: Record<string, number>;
      /** Comments the person resolved themselves, which aren't the agent's resolutions. */
      ownResolved?: string[];
    }
  >;
}

export interface SnapshotDesign {
  slug: string;
  summary: DesignSummary;
  updatedAt: number;
  state: DesignState;
}

export interface WorkspaceSnapshot {
  status: WorkspaceStatus;
  designs: SnapshotDesign[];
}

const seenKey = (ws: string) => `inbox:${ws}`;
/** A file's size and time as one stamp; "" when it can't be read. */
const stampOf = async (file: string): Promise<string> => stat(file).then((info) => `${info.size}:${info.mtimeMs}`, () => "");
/**
 * The stamps of the stylesheets in a design folder. The preview inlines the ones a page links (tweaks.css too), so writing one
 * changes how every page that links it looks, and its version with them.
 */
async function sheetsStampOf(dir: string): Promise<string> {
  const sheets = (await readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith(".css")).sort();
  return (await Promise.all(sheets.map(async (name) => `${name}:${await stampOf(path.join(dir, name))}`))).join("|");
}
/** A cheap version of a page from its file's size and time and its design's stylesheets; changes when the page or a stylesheet is written. */
export const pageVersionOf = async (file: string, sheets = ""): Promise<string> =>
  createHash("sha1").update(`${await stampOf(file)}|${sheets}`).digest("hex").slice(0, 12);
const mtimeOf = async (file: string): Promise<number> => stat(file).then((info) => Math.round(info.mtimeMs), () => 0);

export interface Inbox {
  /** Everything about one workspace: its agent, drawing, each design's state, and the banner. */
  snapshot(ws: string, root: string, touched?: ReadonlySet<string>): Promise<WorkspaceSnapshot>;
  /** One design's state; `since` replaces the stored last-opened time as the cut-off. */
  designState(ws: string, root: string, slug: string, since?: number): Promise<DesignState>;
  /** Records that the person opened the design now. Answers the design's state as it was just before. */
  opened(ws: string, root: string, slug: string): Promise<DesignState>;
  /**
   * The person wrote a file of the design (a move or text edit on an artboard's page, an artboard moved or the
   * design renamed in design.json, tweaks saved): it isn't the agent's change. `target` is an artboard id,
   * `"design.json"` or `"tweaks"`.
   */
  ownWrite(ws: string, root: string, slug: string, target: string): Promise<void>;
  /** The person resolved this comment themselves: it doesn't count as the agent resolving it. */
  ownResolved(ws: string, slug: string, commentId: string): Promise<void>;
  rounds(root: string, slug: string): Promise<CommentRounds>;
  /** Whether an agent is in the middle of a turn on this design now (it is being drawn, or the turn of its last request is still going). */
  busyOn(ws: string, root: string, slug: string): Promise<boolean>;
  /** The agent Stop is for in the workspace right now (see stop.ts stopTarget), or null. */
  stopTarget(ws: string, root: string): Promise<AgentRow | null>;
  /** Recomputes a workspace's status and pushes it when it changed. Files changing while the agent works call it too. */
  refresh(ws: string, cause?: "event", touched?: ReadonlySet<string>): Promise<void>;
  /**
   * Files of the workspace changed (`touched`: its designs, or null for all): the status is refreshed, but no more often than
   * MIN_REFRESH_MS, so a burst of writes costs a few snapshots rather than one each (#88).
   */
  filesChanged(ws: string, touched: ReadonlySet<string> | null): void;
  stop(): void;
}

export function createInbox(orca: OrcaWorkerApi, host: HostCaller, deps: { now(): number }): Inbox {
  const chains = new Map<string, Promise<unknown>>();
  /** Runs `task` after the ones before it for the same key. */
  function serial<T>(key: string, task: () => Promise<T>): Promise<T> {
    const run = (chains.get(key) ?? Promise.resolve()).then(task, task);
    chains.set(key, run.catch(() => {}));
    return run;
  }

  async function loadSeen(ws: string, persist = true): Promise<Seen> {
    try {
      const stored = (await orca.storage.get(seenKey(ws))) as Seen | null;
      if (stored && typeof stored.baseline === "number" && stored.designs && typeof stored.designs === "object") return stored;
    } catch {
      // Storage is optional: nothing is remembered, so nothing is reported as new.
      return { baseline: deps.now(), designs: {} };
    }
    // First sight of the workspace: what is there now has been seen.
    const fresh: Seen = { baseline: deps.now(), designs: {} };
    if (persist) await orca.storage.set(seenKey(ws), fresh as never).catch(() => {});
    return fresh;
  }

  function changeSeen(ws: string, change: (seen: Seen) => void): Promise<void> {
    return serial(`seen:${ws}`, async () => {
      const seen = await loadSeen(ws);
      change(seen);
      await orca.storage.set(seenKey(ws), seen as never).catch(() => {});
    });
  }

  /** The artboards written since `cutoff` other than by the person. A stylesheet the pages share changes them all (the tweaks' own file doesn't count). */
  function changedArtboards(facts: DesignFacts, cutoff: number, own: Record<string, number>): string[] {
    const changed: string[] = [];
    for (const artboard of facts.manifest?.artboards ?? []) {
      const at = Math.max(facts.pageTimes.get(artboard.file) ?? 0, facts.sharedTime);
      if (at > cutoff && own[artboard.id] !== at) changed.push(artboard.id);
    }
    return changed;
  }

  async function createdAfter(root: string, slug: string, baseline: number): Promise<boolean> {
    const info = await stat(designDir(root, slug)).catch(() => null);
    return info !== null && (info.birthtimeMs > 0 ? info.birthtimeMs : info.mtimeMs) > baseline;
  }

  /**
   * A design that appeared after a brief for a new design went out is the agent's own creation, whichever way the brief
   * reached it and however quickly the boards were drawn: it counts as created in this run, so it is drawn, then "drew".
   * Decided by the request, never by counting boards.
   */
  async function adoptBriefed(ws: string, root: string, slugs: readonly string[], now: number): Promise<void> {
    const brief = await briefed(ws, now);
    if (!brief) return;
    const already = new Set(await createdIn(ws, now));
    for (const slug of slugs) {
      if (brief.known.includes(slug) || already.has(slug)) continue;
      if (await createdAfter(root, slug, brief.at - 1_000)) await noteCreated(ws, slug, now);
    }
  }

  /** A design whose pages are still placeholders while no agent is drawing it was left half drawn (stopped, or the agent gave up). */
  async function unfinishedOf(root: string, slug: string, facts: DesignFacts): Promise<{ unfinished?: { done: number; total: number } }> {
    if (!facts.manifest || facts.manifest.artboards.length === 0) return {};
    let looked = placeholders.get(facts);
    if (!looked) {
      // Kept with the facts, so a design whose files are unchanged is not read for its placeholders again.
      looked = Promise.all(facts.manifest.artboards.map((artboard) => isPlaceholder(root, slug, artboard.file)));
      placeholders.set(facts, looked);
    }
    const flags = await looked;
    const left = flags.filter(Boolean).length;
    return left > 0 ? { unfinished: { done: flags.length - left, total: flags.length } } : {};
  }

  async function stateFor(ws: string, root: string, slug: string, facts: DesignFacts, seen: Seen, working: boolean, since?: number): Promise<DesignState> {
    const entry = seen.designs[slug];
    const cutoff = since ?? entry?.openedAt ?? seen.baseline;
    const comments = facts.comments;
    const changed = changedArtboards(facts, cutoff, entry?.own ?? {});
    const reasons = {
      unsent: comments.filter((comment) => comment.status === "pending").length,
      resolved: comments.filter((comment) => comment.status === "resolved" && (comment.resolvedAt ?? 0) > cutoff && !entry?.ownResolved?.includes(comment.id)).length,
      changedArtboards: changed,
      // New: the agent drew it and the person has not looked at it finished. The canvas opening on it while it was drawn doesn't count (see `opened`).
      isNew: changed.length > 0 && (await createdAfter(root, slug, seen.baseline)) && (!entry || (await createdIn(ws)).includes(slug)),
      ...(!working ? await unfinishedOf(root, slug, facts) : {}),
    };
    return { state: stateOf(reasons, working), reasons, lastOpenedAt: entry?.openedAt ?? null };
  }

  /** When the agent last wrote a page or design.json of the design: the person's own writes and other files (comments, tweaks, requests) don't count. */
  async function agentTouchedAt(root: string, slug: string, own: Record<string, number>): Promise<number> {
    const read = await store.readManifest(root, slug);
    if (!read.manifest) return 0;
    const dir = designDir(root, slug);
    const files: [string, string][] = [["design.json", path.join(dir, MANIFEST_FILE)], ...read.manifest.artboards.map((artboard): [string, string] => [artboard.id, path.join(dir, artboard.file)])];
    const times = await Promise.all(files.map(async ([key, file]) => ((at) => (own[key] === at ? 0 : at))(await mtimeOf(file))));
    return Math.max(0, ...times);
  }

  /** The design the agent is drawing: a new one whose pages are still placeholders, else the one it is revising. Only the agent's own writes make a design "being worked on". */
  async function findDrawing(root: string, designs: readonly { slug: string; summary: DesignSummary; updatedAt: number }[], seen: Seen, since: number): Promise<DrawingProgress | null> {
    const recent = designs
      .filter((design) => !design.summary.error)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, CANDIDATES);
    let revising: DrawingProgress | null = null;
    for (const design of recent) {
      const own = seen.designs[design.slug]?.own ?? {};
      if ((await agentTouchedAt(root, design.slug, own)) < since - START_SLACK_MS) continue;
      const read = await store.readManifest(root, design.slug);
      if (!read.manifest) continue;
      const dir = designDir(root, design.slug);
      const sheets = await sheetsStampOf(dir);
      const boards = await Promise.all(
        read.manifest.artboards.map(async (artboard) => {
          const at = await mtimeOf(path.join(dir, artboard.file));
          const placeholder = await isPlaceholder(root, design.slug, artboard.file);
          const version = await pageVersionOf(path.join(dir, artboard.file), sheets);
          return { id: artboard.id, title: artboard.title, width: artboard.width, height: artboard.height ?? null, placeholder, changed: at >= since - 1_000 && own[artboard.id] !== at, version };
        }),
      );
      const progress = progressOf(design.slug, design.summary.title, boards);
      if (progress.mode === "creating") return progress;
      revising ??= progress;
    }
    if (revising) {
      const round = (await rounds(root, revising.slug).catch(() => null))?.rounds.at(-1);
      if (round) revising = { ...revising, comments: { done: round.comments.filter((comment) => comment.status === "resolved").length, total: round.comments.length } };
    }
    return revising;
  }

  /** A comments.json that can't be read fails, so History says so rather than "nothing sent yet" (C9). */
  async function rounds(root: string, slug: string): Promise<CommentRounds> {
    const comments = (await store.readComments(root, slug)).comments;
    const files = await readdir(path.join(designDir(root, slug), REQUESTS_DIR)).catch(() => [] as string[]);
    return groupRounds(comments, files.map(parseRequestName).filter((request): request is RequestRecord => request !== null));
  }

  type Listed = { slug: string; summary: DesignSummary; updatedAt: number };
  /** The workspace's designs as last computed, so a change to one design doesn't recompute the others. */
  const cache = new Map<string, Map<string, SnapshotDesign>>();

  /** The agent, and the design it is drawing (null unless it is working); `listed` is every design with its summary. */
  /** Any working agent counts, even when another agent of the workspace waits for an answer and leads the summary. */
  async function drawingOf(ws: string, root: string, listed: readonly Listed[], seen: Seen, rows: readonly AgentRow[], now: number): Promise<DrawingProgress | null> {
    // A build request changes nothing under the design folder: while its turn lasts, no design is being drawn, whatever an older file's time says.
    const run = followRows(await lastRequestRun(ws), rows, now);
    if (run?.kind === "build" && rows.some((row) => row.terminalId === run.terminalId && agentStateOf(row, now) === "working")) return null;
    const busy = summarizeAgents(rows.filter((row) => agentStateOf(row, now) === "working"), now);
    return busy.state === "working" ? findDrawing(root, listed, seen, busy.since ?? now - UNKNOWN_START_MS) : null;
  }

  /** A canvas folder that links out of its workspace lists nothing here, so one such workspace doesn't empty the home panel for the rest. */
  async function listedSlugs(root: string): Promise<string[]> {
    return store.listSlugs(root).catch((error: unknown) => {
      if (error instanceof PathError) return [];
      throw error;
    });
  }

  /** The design the workspace's agent is drawing right now, or null. A new one is noted as created in this run. */
  async function drawingNow(ws: string, root: string, seen: Seen): Promise<DrawingProgress | null> {
    const now = deps.now();
    const rows = await listAgents(host, ws).catch(() => [] as AgentRow[]);
    if (!rows.some((row) => row.agent && agentStateOf(row, now) === "working")) return null;
    const slugs = await listedSlugs(root);
    await adoptBriefed(ws, root, slugs, now);
    const listed = (await listFacts(root, slugs)).map((facts, at) => ({ slug: slugs[at]!, summary: facts.summary, updatedAt: facts.updatedAt }));
    const found = await drawingOf(ws, root, listed, seen, rows, now);
    if (found?.mode === "creating") await noteCreated(ws, found.slug, now);
    return found;
  }

  /** The last request's run after a look at the workspace's agents: its turn followed, or retired once it ended. */
  async function followedRun(ws: string, rows: readonly AgentRow[], now: number): Promise<Run | null> {
    const run = followRows(await lastRequestRun(ws), rows, now);
    updateRun(ws, run);
    return run;
  }

  /** `touched`: the only designs whose files changed since the last snapshot, so the others are taken from it. */
  async function snapshot(ws: string, root: string, touched?: ReadonlySet<string>): Promise<WorkspaceSnapshot> {
    const now = deps.now();
    // A workspace that doesn't use the canvas keeps nothing in storage, and has no agent to ask about; one that does is first seen now, so its older designs aren't news.
    const initialized = await store.isInitialized(root).catch(() => false);
    let listedOk = false;
    const [slugs, seen, rows] = await Promise.all([
      listedSlugs(root),
      loadSeen(ws, initialized),
      initialized ? listAgents(host, ws).then((list) => ((listedOk = true), list), () => []) : Promise.resolve([]),
      ownedReady(),
    ]);
    if (listedOk) pruneOwned(ws, rows.filter((row) => row.agent).map((row) => row.terminalId).filter((id): id is string => !!id), now);
    const agent = summarizeAgents(rows, now);
    const before = touched ? cache.get(ws) : undefined;
    // A refresh after a change to some designs reads those; the others are taken from the last snapshot.
    const reuse = (slug: string) => before?.get(slug) !== undefined && !touched!.has(slug);
    const need = slugs.filter((slug) => !reuse(slug));
    const read = await listFacts(root, need, need.length === slugs.length);
    const facts = new Map(need.map((slug, at) => [slug, read[at]!]));
    const listed: Listed[] = slugs.map((slug) => {
      const known = before?.get(slug);
      if (known && reuse(slug)) return { slug, summary: known.summary, updatedAt: known.updatedAt };
      const mine = facts.get(slug)!;
      return { slug, summary: mine.summary, updatedAt: mine.updatedAt };
    });
    await adoptBriefed(ws, root, slugs, now);
    const found = await drawingOf(ws, root, listed, seen, rows, now);
    // A design the agent made in this run is drawn until the run ends, even when every board exists already.
    if (found?.mode === "creating") await noteCreated(ws, found.slug, now);
    const drawing = found && found.mode === "revising" && (await createdIn(ws, now)).includes(found.slug) ? { ...found, mode: "creating" as const, position: found.total } : found;
    const designs: SnapshotDesign[] = await Promise.all(
      listed.map(async (design) => {
        const working = drawing?.slug === design.slug;
        const known = before?.get(design.slug);
        if (known && !touched!.has(design.slug) && (known.state.state === "working") === working) return known;
        return { ...design, state: await stateFor(ws, root, design.slug, facts.get(design.slug) ?? (await factsOf(root, design.slug)), seen, working) };
      }),
    );
    cache.set(ws, new Map(designs.map((design) => [design.slug, design])));
    // With no agent running, "Claude" is whoever drew the newest design the canvas has a record of.
    const recorded = await store.readDesignAgents(root).catch(() => ({}) as Record<string, string>);
    const drew = [...listed].sort((a, b) => b.updatedAt - a.updatedAt).map((design) => parseRecorded(recorded[design.slug] ?? null)).find(Boolean);
    // The design the agent is on right now, else the one its last request or last drawing was about.
    if (drawing) noteWork(ws, drawing.slug, now);
    const focus = drawing?.slug ?? (await workedOn(ws))?.slug ?? null;
    // Stop is for the agent on this design, never the workspace's most urgent agent.
    const followed = await followedRun(ws, rows, now);
    const target = stopTarget(rows, now, drawing, followed, recorded);
    const run = target ? summarizeAgents([target], now) : drawing ? summarizeAgents(rows.filter((row) => agentStateOf(row, now) === "working"), now) : null;
    const banner = bannerFor({ agent, run, fallbackName: agentDisplayName(drew?.agent), drawing, focus, building: target && followed?.kind === "build" ? { slug: followed.slug } : null, created: await createdIn(ws, now), designs: designs.map((design) => ({ slug: design.slug, title: design.summary.title, state: design.state, updatedAt: design.updatedAt })) }, t);
    // The round is incidental here: a comments.json that can't be read leaves it unknown, and the design shows its own
    // storage error, rather than failing the status and the home list of every workspace with it (RR2-1).
    if (banner.slug) banner.round = (await rounds(root, banner.slug).catch(() => null))?.rounds.length || null;
    const status: WorkspaceStatus = {
      ws,
      agent,
      run,
      drawing,
      counts: {
        designs: designs.length,
        toSend: designs.reduce((sum, design) => sum + design.state.reasons.unsent, 0),
        needsYou: designs.filter((design) => design.state.state === "needs-you").length,
        working: designs.filter((design) => design.state.state === "working").length,
      },
      banner,
      canStop: target !== null && canStop(host, target.terminalId, target.agent),
      drewBy: agentDisplayName(drew?.agent),
      designs: designs.map((design) => ({ slug: design.slug, state: design.state })),
    };
    return { status, designs };
  }

  // ---- Pushing status ----
  const last = new Map<string, WorkspaceStatus>();
  const watchers = new Map<string, () => void>();
  /** The focused workspace, as the id `workspace.list` uses. */
  let focusedWs: string | null = null;
  let stopped = false;

  // Colour only for attention (UI guide §10): something to review or an answer to give.
  const barTone = (banner: Banner) => (banner.kind === "needs-answer" || banner.kind === "review" ? "warning" : "neutral");

  /**
   * The item says what the focused workspace's agent is doing; a focused workspace that doesn't use the canvas (or has no
   * workspace at all) gets the plain item, so it never keeps what the one before said. Called after anything that could change it.
   */
  function paintBar(): void {
    const status = focusedWs ? last.get(focusedWs) : undefined;
    const update = status
      ? { text: status.banner.short, tooltip: status.banner.text, tone: barTone(status.banner), visible: true }
      : { ...idleBar(t), tone: "neutral" as const };
    void host.call("statusBar.update", { id: STATUS_ITEM, ...update }).catch(() => {});
  }

  /** A workspace is gone (or can't be read): nothing about it is kept or counted. */
  function forget(ws: string): void {
    last.delete(ws);
    cache.delete(ws);
    watchers.get(ws)?.();
    watchers.delete(ws);
    forgetWorkspace(ws);
  }

  async function notify(ws: string, body: string): Promise<void> {
    const rows = await listWorkspaceRows(host).catch(() => []);
    const where = workspaceDisplayName(rows.find((row) => row.id === ws));
    await host.call("notifications.show", { title: where ? `${notificationTitle(t)} · ${where}` : notificationTitle(t), body }).catch(() => {});
  }

  /** Files changed while the agent works: refresh, but no more often than MIN_REFRESH_MS, and only for the designs that changed. */
  const lastRun = new Map<string, number>();
  const held = new Map<string, { timer: ReturnType<typeof setTimeout>; touched: Set<string> | null }>();
  function filesChanged(ws: string, touched: Set<string> | null): void {
    const waiting = held.get(ws);
    if (waiting) {
      waiting.touched = waiting.touched && touched ? new Set([...waiting.touched, ...touched]) : null;
      return;
    }
    const delay = nextRefreshDelay(lastRun.get(ws), deps.now());
    if (delay === 0) {
      void refresh(ws, undefined, touched ?? undefined);
      return;
    }
    const timer = setTimeout(() => {
      const entry = held.get(ws);
      held.delete(ws);
      void refresh(ws, undefined, entry?.touched ?? undefined);
    }, delay);
    timer.unref?.();
    held.set(ws, { timer, touched });
  }

  function syncWatch(ws: string, root: string, working: boolean): void {
    const has = watchers.get(ws);
    if (working && !has && !stopped) {
      watchers.set(
        ws,
        watchRoot(root, (paths) => {
          const { slugs, list } = summarizePaths(paths);
          // A change to the list of designs, or to nothing in particular, looks at them all.
          filesChanged(ws, list || slugs.length === 0 ? null : new Set(slugs));
        }),
      );
    } else if (!working && has) {
      has();
      watchers.delete(ws);
    }
  }

  // Changes asked for while a refresh is waiting its turn are answered by that one refresh (looking at the union of what they touched).
  const pending = new Map<string, { cause: "event" | undefined; touched: Set<string> | null; done: Promise<void> }>();
  function refresh(ws: string, cause?: "event", touched?: ReadonlySet<string>): Promise<void> {
    if (stopped) return Promise.resolve();
    const waiting = pending.get(ws);
    if (waiting) {
      waiting.cause ??= cause;
      waiting.touched = waiting.touched && touched ? new Set([...waiting.touched, ...touched]) : null;
      return waiting.done;
    }
    const entry = { cause, touched: touched ? new Set(touched) : null, done: Promise.resolve() };
    pending.set(ws, entry);
    entry.done = serial(`status:${ws}`, async () => {
      pending.delete(ws);
      lastRun.set(ws, deps.now());
      let root: string;
      try {
        root = (await resolveWorkspace(host, ws)).root;
      } catch {
        if (last.has(ws)) {
          forget(ws);
          paintBar();
        }
        return;
      }
      // Workspaces that don't use the canvas have nothing to say.
      if (!(await store.isInitialized(root).catch(() => false))) {
        if (last.delete(ws) && ws === focusedWs) paintBar();
        return;
      }
      const { status } = await snapshot(ws, root, entry.touched ?? undefined);
      const before = last.get(ws);
      last.set(ws, status);
      syncWatch(ws, root, status.agent.state === "working");
      if (ws === focusedWs) paintBar();
      if (before && JSON.stringify(before) === JSON.stringify(status)) return;
      orca.panels.post("dc.status", { ws, status });
      if (entry.cause !== "event" || !before) return;
      const settings = await readSettings(orca as never);
      const was = before.agent.state;
      const now = status.agent.state;
      if (now === "needs-answer" && was !== "needs-answer" && settings.notifyWhenNeedsAnswer) await notify(ws, status.banner.text);
      else if ((was === "working" || was === "needs-answer") && (now === "done" || now === "idle") && status.banner.kind === "review" && settings.notifyWhenFinished) await notify(ws, status.banner.text);
    }).catch((error: unknown) => orca.log(`status ${ws} failed: ${error instanceof Error ? error.message : String(error)}`));
    return entry.done;
  }

  // Orca's workspaces as of the last look: a change to the list (a project added, a workspace opened or removed) is pushed to the panel,
  // which lists them again. Orca may announce a workspace a moment before `workspace.list` has it, so an unchanged list is looked at again shortly.
  let listedIds: string | null = null;
  void listWorkspaceRows(host, true).then((rows) => (listedIds ??= rows.map((row) => row.id).sort().join("\n")), () => {});
  const lookTimers = new Set<ReturnType<typeof setTimeout>>();
  async function workspacesMoved(tries = 0): Promise<void> {
    if (stopped) return;
    const ids = (await listWorkspaceRows(host, true).catch(() => null))?.map((row) => row.id).sort().join("\n");
    if (ids === undefined) return;
    if (ids !== listedIds) {
      listedIds = ids;
      orca.panels.post("dc.workspaces", {});
      return;
    }
    if (tries >= LOOKS.length) return;
    const timer = setTimeout(() => {
      lookTimers.delete(timer);
      void workspacesMoved(tries + 1);
    }, LOOKS[tries]);
    timer.unref?.();
    lookTimers.add(timer);
  }

  let focusChange = 0;
  const subscriptions = [
    orca.events.on("agent.status.changed", async (event) => {
      // `workspaceListId` is the id workspace.list uses; `workspaceId` is another form of it that is only used when that one is absent.
      const id = event.workspaceListId ?? event.workspaceId;
      // A turn that ended retires the request's run at once, even if the next look at the agents comes after a new turn began.
      if (id && event.terminalId && event.state === "done") {
        const run = await lastRequestRun(id);
        if (run) updateRun(id, followRun(run, { terminalId: event.terminalId, state: event.state, since: event.mainAgent?.stateStartedAt ?? event.receivedAt }, deps.now()));
      }
      if (id) await refresh(id, "event");
    }),
    orca.events.on("workspace.changed", async ({ context }) => {
      void workspacesMoved(LOOKS.length);
      const mine = ++focusChange;
      // Looked at at once, under the id the event gives; the id `workspace.list` uses (the same one for worktrees) is worked out meanwhile.
      const looked = context?.workspaceId ? refresh(context.workspaceId) : Promise.resolve();
      const now = await focusedWorkspace(host).catch(() => null);
      if (mine !== focusChange) return;
      focusedWs = now;
      paintBar();
      await looked;
      if (now && now !== context?.workspaceId) await refresh(now);
      if (mine === focusChange) paintBar();
    }),
    // A workspace that no longer exists keeps no status; the item follows whatever is focused now.
    orca.events.on("workspace.removed", async (event) => {
      forget(event.workspaceListId ?? event.workspaceId);
      forget(event.workspaceId);
      paintBar();
      void workspacesMoved();
    }),
    orca.events.on("workspace.created", async () => {
      paintBar();
      void workspacesMoved();
    }),
  ];

  return {
    snapshot,
    async stopTarget(ws, root) {
      const now = deps.now();
      const seen = await loadSeen(ws);
      const rows = await listAgents(host, ws);
      const drawing = await drawingNow(ws, root, seen);
      const recorded = await store.readDesignAgents(root).catch(() => ({}) as Record<string, string>);
      return stopTarget(rows, now, drawing, await followedRun(ws, rows, now), recorded);
    },
    async designState(ws, root, slug, since) {
      const seen = await loadSeen(ws);
      return stateFor(ws, root, slug, (await factsOf(root, slug)), seen, (await drawingNow(ws, root, seen))?.slug === slug, since);
    },
    async opened(ws, root, slug) {
      const seen = await loadSeen(ws);
      const working = (await drawingNow(ws, root, seen))?.slug === slug;
      const before = await stateFor(ws, root, slug, await factsOf(root, slug), seen, working);
      // The canvas open on a design while the agent draws it, for the first time, is watching it, not looking at it finished: that
      // stays new (no Changed tags, "Claude drew" in the panel) until the person opens it after the run.
      const watching = working && (await createdIn(ws, deps.now())).includes(slug);
      if (!watching) {
        await changeSeen(ws, (stored) => {
          stored.designs[slug] = { ...stored.designs[slug], openedAt: deps.now() };
        });
      }
      const after = await stateFor(ws, root, slug, await factsOf(root, slug), await loadSeen(ws), working);
      orca.panels.post("dc.state", { ws, slug, state: after });
      void refresh(ws);
      return before;
    },
    async ownWrite(ws, root, slug, target) {
      const dir = designDir(root, slug);
      let file: string | undefined;
      if (target === "design.json") file = path.join(dir, MANIFEST_FILE);
      else if (target === "tweaks") file = path.join(dir, TWEAKS_FILE);
      else file = (await store.readManifest(root, slug)).manifest?.artboards.find((candidate) => candidate.id === target)?.file;
      if (!file) return;
      const at = await mtimeOf(path.isAbsolute(file) ? file : path.join(dir, file));
      await changeSeen(ws, (seen) => {
        const entry = seen.designs[slug] ?? { openedAt: seen.baseline };
        seen.designs[slug] = { ...entry, own: { ...entry.own, [target]: at } };
      });
    },
    ownResolved: (ws, slug, commentId) =>
      changeSeen(ws, (seen) => {
        const entry = seen.designs[slug] ?? { openedAt: seen.baseline };
        seen.designs[slug] = { ...entry, ownResolved: [...new Set([...(entry.ownResolved ?? []), commentId])] };
      }),
    rounds: (root, slug) => rounds(root, slug),
    async busyOn(ws, root, slug) {
      if ((await snapshot(ws, root)).designs.find((design) => design.slug === slug)?.state.state === "working") return true;
      // The turn the design's last request started, even before the agent has written anything.
      const now = deps.now();
      const rows = await listAgents(host, ws).catch(() => [] as AgentRow[]);
      const run = followRows(await lastRequestRun(ws), rows, now);
      return run?.slug === slug && rows.some((row) => row.terminalId === run.terminalId && agentStateOf(row, now) === "working");
    },
    refresh,
    filesChanged,
    stop() {
      stopped = true;
      for (const subscription of subscriptions) subscription.dispose();
      for (const stopWatch of watchers.values()) stopWatch();
      watchers.clear();
      for (const { timer } of held.values()) clearTimeout(timer);
      held.clear();
      for (const timer of lookTimers) clearTimeout(timer);
      lookTimers.clear();
    },
  };
}
