// The inbox: what the agent is doing in each workspace, which design it is drawing, which designs
// need the person, and the one sentence all of that boils down to. Computed from agents.list, the
// design files and what the person last opened; pushed to open panels and editors as `dc.status`,
// shown in the status bar, and used for notifications.
import type { OrcaWorkerApi } from "orca/worker";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { EMPTY_COMMENTS, REQUESTS_DIR } from "../shared/design";
import { t } from "../editor/i18n";
import {
  agentDisplayName,
  bannerFor,
  notificationTitle,
  groupRounds,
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
import { listAgents, parseRecorded } from "./agents";
import { STATUS_ITEM } from "./commands";
import { designDir } from "./paths";
import * as store from "./store";
import { watchRoot } from "./watch";
import { resolveWorkspace, workspaceDisplayName, listWorkspaceRows, type HostCaller } from "./workspace";

/** Pages the agent wrote this long before it began working still count as its work (a request lands just before it starts). */
const START_SLACK_MS = 5_000;
/** When Orca doesn't say when the agent began, look this far back. */
const UNKNOWN_START_MS = 10 * 60_000;
/** The most designs whose pages are read to find the one being drawn. */
const CANDIDATES = 6;

/** The page `dc.mjs create` leaves for each artboard until the agent writes the real one. */
const PLACEHOLDER = 'data-dc-id="placeholder"';

/** What the worker remembers per workspace (plugin storage, key `inbox:<ws>`). */
interface Seen {
  /** When the workspace's designs were first looked at: nothing older needs the person. */
  baseline: number;
  designs: Record<string, { openedAt: number; /** The mtime of each artboard's page after the person's own last edit. */ own?: Record<string, number> }>;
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
const mtimeOf = async (file: string): Promise<number> => stat(file).then((info) => Math.round(info.mtimeMs), () => 0);

export interface Inbox {
  /** Everything about one workspace: its agent, drawing, each design's state, and the banner. */
  snapshot(ws: string, root: string): Promise<WorkspaceSnapshot>;
  /** One design's state; `since` replaces the stored last-opened time as the cut-off. */
  designState(ws: string, root: string, slug: string, since?: number): Promise<DesignState>;
  /** Records that the person opened the design now. Answers the design's state as it was just before. */
  opened(ws: string, root: string, slug: string): Promise<DesignState>;
  /** The page of an artboard was written by the person (a move, a text edit): it isn't the agent's change. */
  ownWrite(ws: string, root: string, slug: string, artboardId: string): Promise<void>;
  rounds(root: string, slug: string): Promise<CommentRounds>;
  /** Recomputes a workspace's status and pushes it when it changed. Files changing while the agent works call it too. */
  refresh(ws: string, cause?: "event"): Promise<void>;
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

  async function changedArtboards(root: string, slug: string, cutoff: number, own: Record<string, number>): Promise<string[]> {
    const read = await store.readManifest(root, slug);
    if (!read.manifest) return [];
    const dir = designDir(root, slug);
    // A stylesheet the pages share changes them all (the tweaks' own file doesn't count).
    const sheets = (await readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith(".css") && name !== "tweaks.css");
    const shared = Math.max(0, ...(await Promise.all(sheets.map((name) => mtimeOf(path.join(dir, name))))));
    const changed: string[] = [];
    for (const artboard of read.manifest.artboards) {
      const at = Math.max(await mtimeOf(path.join(dir, artboard.file)), shared);
      if (at > cutoff && own[artboard.id] !== at) changed.push(artboard.id);
    }
    return changed;
  }

  async function createdAfter(root: string, slug: string, baseline: number): Promise<boolean> {
    const info = await stat(designDir(root, slug)).catch(() => null);
    return info !== null && (info.birthtimeMs > 0 ? info.birthtimeMs : info.mtimeMs) > baseline;
  }

  async function stateFor(root: string, slug: string, seen: Seen, working: boolean, since?: number): Promise<DesignState> {
    const entry = seen.designs[slug];
    const cutoff = since ?? entry?.openedAt ?? seen.baseline;
    const comments = (await store.readComments(root, slug).catch(() => EMPTY_COMMENTS)).comments;
    const changed = await changedArtboards(root, slug, cutoff, entry?.own ?? {});
    const reasons = {
      unsent: comments.filter((comment) => comment.status === "pending").length,
      resolved: comments.filter((comment) => comment.status === "resolved" && (comment.resolvedAt ?? 0) > cutoff).length,
      changedArtboards: changed,
      isNew: !entry && changed.length > 0 && (await createdAfter(root, slug, seen.baseline)),
    };
    return { state: stateOf(reasons, working), reasons, lastOpenedAt: entry?.openedAt ?? null };
  }

  /** The design the agent is drawing: a new one whose pages are still placeholders, else the one it is revising. */
  async function findDrawing(root: string, designs: readonly { slug: string; summary: DesignSummary; updatedAt: number }[], since: number): Promise<DrawingProgress | null> {
    const recent = designs
      .filter((design) => !design.summary.error && design.updatedAt >= since - START_SLACK_MS)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, CANDIDATES);
    let revising: DrawingProgress | null = null;
    for (const design of recent) {
      const read = await store.readManifest(root, design.slug);
      if (!read.manifest) continue;
      const dir = designDir(root, design.slug);
      const boards = await Promise.all(
        read.manifest.artboards.map(async (artboard) => {
          const file = path.join(dir, artboard.file);
          const page = await readFile(file, "utf8").catch(() => null);
          return { id: artboard.id, title: artboard.title, placeholder: page === null || page.includes(PLACEHOLDER), changed: (await mtimeOf(file)) >= since - 1_000 };
        }),
      );
      const progress = progressOf(design.slug, design.summary.title, boards);
      if (progress.mode === "creating") return progress;
      revising ??= progress;
    }
    return revising;
  }

  async function snapshot(ws: string, root: string): Promise<WorkspaceSnapshot> {
    const now = deps.now();
    // A workspace that doesn't use the canvas keeps nothing in storage; one that does is first seen now, so its older designs aren't news.
    const initialized = await store.isInitialized(root).catch(() => false);
    const [slugs, seen, rows] = await Promise.all([store.listSlugs(root), loadSeen(ws, initialized), listAgents(host, ws).catch(() => [])]);
    const agent = summarizeAgents(rows, now);
    const listed = await Promise.all(
      slugs.map(async (slug) => ({ slug, summary: await store.summarize(root, slug), updatedAt: await store.designUpdatedAt(root, slug) })),
    );
    const drawing = agent.state === "working" ? await findDrawing(root, listed, agent.since ?? now - UNKNOWN_START_MS) : null;
    const designs: SnapshotDesign[] = await Promise.all(
      listed.map(async (design) => ({ ...design, state: await stateFor(root, design.slug, seen, drawing?.slug === design.slug) })),
    );
    // With no agent running, "Claude" is whoever drew the newest design the canvas has a record of.
    const recorded = await store.readDesignAgents(root).catch(() => ({}) as Record<string, string>);
    const drew = [...listed].sort((a, b) => b.updatedAt - a.updatedAt).map((design) => parseRecorded(recorded[design.slug] ?? null)).find(Boolean);
    const banner = bannerFor({ agent, fallbackName: agentDisplayName(drew?.agent), drawing, designs: designs.map((design) => ({ slug: design.slug, title: design.summary.title, state: design.state, updatedAt: design.updatedAt })) }, t);
    const status: WorkspaceStatus = {
      ws,
      agent,
      drawing,
      counts: {
        designs: designs.length,
        toSend: designs.reduce((sum, design) => sum + design.state.reasons.unsent, 0),
        needsYou: designs.filter((design) => design.state.state === "needs-you").length,
        working: designs.filter((design) => design.state.state === "working").length,
      },
      banner,
    };
    return { status, designs };
  }

  // ---- Pushing status ----
  const last = new Map<string, WorkspaceStatus>();
  const watchers = new Map<string, () => void>();
  let focusedWs: string | null = null;
  let stopped = false;

  const barTone = (banner: Banner) =>
    banner.kind === "needs-answer" ? "warning" : banner.kind === "review" ? "success" : banner.tone === "live" ? "accent" : "neutral";

  function showInBar(status: WorkspaceStatus): void {
    void host.call("statusBar.update", { id: STATUS_ITEM, text: status.banner.short, tooltip: status.banner.text, tone: barTone(status.banner), visible: true }).catch(() => {});
  }

  async function notify(ws: string, body: string): Promise<void> {
    const rows = await listWorkspaceRows(host).catch(() => []);
    const where = workspaceDisplayName(rows.find((row) => row.id === ws));
    await host.call("notifications.show", { title: where ? `${notificationTitle(t)} · ${where}` : notificationTitle(t), body }).catch(() => {});
  }

  function syncWatch(ws: string, root: string, working: boolean): void {
    const has = watchers.get(ws);
    if (working && !has && !stopped) watchers.set(ws, watchRoot(root, () => void refresh(ws)));
    else if (!working && has) {
      has();
      watchers.delete(ws);
    }
  }

  // A burst of changes while a refresh runs is answered by one more refresh, not one each.
  const queued = new Set<string>();
  async function refresh(ws: string, cause?: "event"): Promise<void> {
    if (stopped) return;
    if (queued.has(ws)) return;
    queued.add(ws);
    return serial(`status:${ws}`, async () => {
      queued.delete(ws);
      let root: string;
      try {
        root = (await resolveWorkspace(host, ws)).root;
      } catch {
        return;
      }
      // Workspaces that don't use the canvas have nothing to say.
      if (!(await store.isInitialized(root).catch(() => false))) return;
      const { status } = await snapshot(ws, root);
      const before = last.get(ws);
      last.set(ws, status);
      syncWatch(ws, root, status.agent.state === "working");
      if (ws === focusedWs) showInBar(status);
      if (before && JSON.stringify(before) === JSON.stringify(status)) return;
      orca.panels.post("dc.status", { ws, status });
      if (cause !== "event" || !before) return;
      const settings = await readSettings(orca as never);
      const was = before.agent.state;
      const now = status.agent.state;
      if (now === "needs-answer" && was !== "needs-answer" && settings.notifyWhenNeedsAnswer) await notify(ws, status.banner.text);
      else if ((was === "working" || was === "needs-answer") && (now === "done" || now === "idle") && status.banner.kind === "review" && settings.notifyWhenFinished) await notify(ws, status.banner.text);
    }).catch((error: unknown) => orca.log(`status ${ws} failed: ${error instanceof Error ? error.message : String(error)}`));
  }

  const subscriptions = [
    orca.events.on("agent.status.changed", async (event) => {
      // `workspaceListId` is the id workspace.list uses; `workspaceId` can be another form of it.
      for (const id of [event.workspaceListId, event.workspaceId]) if (id) await refresh(id, "event");
    }),
    orca.events.on("workspace.changed", async ({ context }) => {
      focusedWs = context?.workspaceId ?? null;
      if (focusedWs) await refresh(focusedWs);
    }),
  ];

  return {
    snapshot,
    designState: async (ws, root, slug, since) => stateFor(root, slug, await loadSeen(ws), false, since),
    async opened(ws, root, slug) {
      const before = await stateFor(root, slug, await loadSeen(ws), false);
      await changeSeen(ws, (seen) => {
        seen.designs[slug] = { ...seen.designs[slug], openedAt: deps.now() };
      });
      const after = await stateFor(root, slug, await loadSeen(ws), false);
      orca.panels.post("dc.state", { ws, slug, state: after });
      void refresh(ws);
      return before;
    },
    async ownWrite(ws, root, slug, artboardId) {
      const read = await store.readManifest(root, slug);
      const artboard = read.manifest?.artboards.find((candidate) => candidate.id === artboardId);
      if (!artboard) return;
      const at = await mtimeOf(path.join(designDir(root, slug), artboard.file));
      await changeSeen(ws, (seen) => {
        const entry = seen.designs[slug] ?? { openedAt: seen.baseline };
        seen.designs[slug] = { ...entry, own: { ...entry.own, [artboardId]: at } };
      });
    },
    async rounds(root, slug) {
      const comments = (await store.readComments(root, slug).catch(() => EMPTY_COMMENTS)).comments;
      const files = await readdir(path.join(designDir(root, slug), REQUESTS_DIR)).catch(() => [] as string[]);
      return groupRounds(comments, files.map(parseRequestName).filter((request): request is RequestRecord => request !== null));
    },
    refresh,
    stop() {
      stopped = true;
      for (const subscription of subscriptions) subscription.dispose();
      for (const stopWatch of watchers.values()) stopWatch();
      watchers.clear();
    },
  };
}
