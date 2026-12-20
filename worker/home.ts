// The home panel's requests: the designs across workspaces, their covers, and opening one.
import type { OrcaWorkerApi } from "orca/worker";
import { z } from "../vendor/zod.js";
import { slugSchema } from "../shared/design";
import type { HomeDesign, HomeWorkspace } from "../shared/protocol";
import { summarizeAgents, type WorkspaceStatus } from "../shared/inbox";
import { Transfers } from "./chunks";
import { openCanvas } from "./commands";
import { olderCanvas } from "./paths";
import { keptCanvas } from "./migrate";
import type { Inbox } from "./inbox";
import * as store from "./store";
import { designHome, isLocalRow, listWorkspaceRows, REMOTE_UNSUPPORTED, type HostCaller } from "./workspace";

/** A workspace on another host has no agent, drawing or designs to report here: its status says so, and the panel shows the note. */
function remoteStatus(ws: string): WorkspaceStatus {
  return {
    ws,
    agent: summarizeAgents([], 0),
    drawing: null,
    counts: { designs: 0, toSend: 0, needsYou: 0, working: 0 },
    banner: { kind: "facts", tone: "neutral", text: REMOTE_UNSUPPORTED, short: "fishbone Design", slug: null, round: null },
    designs: [],
  };
}

/**
 * A local workspace whose folder could not be read (a permission, a broken link): its status says so and it lists no designs,
 * so one such folder does not fail the list for every workspace (#88).
 */
function unreadableStatus(ws: string, error: unknown): WorkspaceStatus {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  return {
    ws,
    agent: summarizeAgents([], 0),
    drawing: null,
    counts: { designs: 0, toSend: 0, needsYou: 0, working: 0 },
    banner: { kind: "facts", tone: "neutral", text: `This workspace's designs can't be read${code ? ` (${code})` : ""}.`, short: "fishbone Design", slug: null, round: null },
    designs: [],
  };
}

export async function listHome(host: HostCaller, inbox: Inbox): Promise<{ designs: HomeDesign[]; workspaces: HomeWorkspace[] }> {
  const rows = await listWorkspaceRows(host, true);
  const seen = new Set<string>();
  const designs: HomeDesign[] = [];
  const workspaces = await Promise.all(
    rows.map(async (row): Promise<HomeWorkspace> => {
      if (!isLocalRow(row)) return { ws: row.id, name: row.name, project: row.project ?? null, status: remoteStatus(row.id), remote: true };
      try {
        const root = designHome(row.path);
        const { status, designs: found } = await inbox.snapshot(row.id, root);
        // Dedupe by the folder that holds design/: a workspace opened at design/ maps to its parent, so the two show its designs once.
        if (!seen.has(root)) {
          seen.add(root);
          for (const { slug, summary, updatedAt, state } of found) {
            designs.push({
              ws: row.id,
              workspaceName: row.name,
              project: row.project ?? null,
              slug,
              title: summary.title,
              kind: summary.kind,
              artboards: summary.artboards,
              openComments: summary.openComments,
              updatedAt,
              error: summary.error,
              storageError: summary.storageError ?? null,
              state,
            });
          }
        }
        return { ws: row.id, name: row.name, project: row.project ?? null, status, olderCanvas: olderCanvas(root), keptCanvas: keptCanvas(row.id, root) };
      } catch (error) {
        return { ws: row.id, name: row.name, project: row.project ?? null, status: unreadableStatus(row.id, error) };
      }
    }),
  );
  designs.sort((a, b) => b.updatedAt - a.updatedAt);
  // Every design, newest first: the panel shows the first few with "Show all", and its search, workspace
  // filter and first-run check need all of them. A summary is small and its cover loads only in view.
  return { designs, workspaces };
}

/**
 * The focused workspace, as the id `workspace.list` uses. Folder workspaces can come back from
 * `workspace.readContext` under another id, so match the name and branch too; null when neither
 * names exactly one row, so the panel never guesses an unrelated workspace.
 */
export async function focusedWorkspace(host: HostCaller): Promise<string | null> {
  const context = (await host.call("workspace.readContext", {})) as { workspaceId?: string; displayName: string; branch: string } | null;
  if (!context) return null;
  const rows = await listWorkspaceRows(host, true);
  if (context.workspaceId && rows.some((row) => row.id === context.workspaceId)) return context.workspaceId;
  const matches = rows.filter((row) => row.name === context.displayName && row.branch === context.branch);
  return matches.length === 1 ? matches[0]!.id : null;
}

/** Covers kept between the pieces of their loads, in characters: a few of the biggest pages (S4). */
const COVER_TRANSFER_CHARS = 64 * 1024 * 1024;

/** One per worker run: a panel that sees it change knows the worker restarted and what it holds is old. */
const WORKER_RUN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function registerHome(orca: OrcaWorkerApi, handle: (name: string, schema: z.ZodType, fn: (input: any, root: string) => Promise<unknown>) => void, inbox: Inbox, cli?: string): void {
  const host = orca.host as unknown as HostCaller;

  orca.panels.handle("dc.home" as never, (async () => ({ ...(await listHome(host, inbox)), worker: WORKER_RUN })) as never);
  orca.panels.handle("dc.ping" as never, (async () => ({ worker: WORKER_RUN })) as never);
  // An open panel was talking to the run before this one: tell it to load again.
  orca.panels.post("dc.ready" as never, { worker: WORKER_RUN } as never);
  orca.panels.handle("dc.focused" as never, (async () => ({ ws: await focusedWorkspace(host) })) as never);

  // Each load is one transfer (worker/chunks.ts): its pieces all come from the render it began with.
  const covers = new Transfers<{ width: number; height: number | null; error: string | null; version: string }>(
    { ttlMs: 60_000, maxSize: COVER_TRANSFER_CHARS, now: Date.now },
    { width: 0, height: null, error: null, version: "" },
  );
  handle(
    "dc.cover",
    z.object({ ws: z.string(), slug: slugSchema, offset: z.number().int().min(0), transfer: z.string().max(64).optional() }),
    async ({ slug, offset, transfer }, root) =>
      covers.piece(transfer, offset, async () => {
        const view = await store.coverView(root, slug);
        if (!view) return { text: "", meta: { width: 0, height: null, error: "No artboards", version: "none" } };
        return { text: view.html ?? "", meta: { width: view.width, height: view.height ?? null, error: view.error, version: view.version } };
      }),
  );

  // Fix #3: one request does the whole hop, so opening a design can't stop halfway.
  handle("dc.open", z.object({ ws: z.string(), slug: slugSchema }), async ({ ws, slug }) => {
    await host.call("workspace.open", { workspaceId: ws });
    await orca.storage.set(`open:${ws}`, slug);
    await openCanvas(host, ws, cli);
    return {};
  });

  handle("dc.openCanvas", z.object({ ws: z.string() }), async ({ ws }) => {
    await host.call("workspace.open", { workspaceId: ws });
    await openCanvas(host, ws, cli);
    return {};
  });

}
