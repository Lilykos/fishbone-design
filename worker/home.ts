// The home panel's requests: the designs across workspaces, their covers, and opening one.
import type { OrcaWorkerApi } from "orca/worker";
import { z } from "../vendor/zod.js";
import { slugSchema } from "../shared/design";
import type { HomeDesign, HomeWorkspace } from "../shared/protocol";
import type { ArtboardView } from "../shared/views";
import { sliceChunk } from "./chunks";
import { openCanvas } from "./commands";
import { olderCanvas } from "./paths";
import { keptCanvas } from "./migrate";
import type { Inbox } from "./inbox";
import * as store from "./store";
import { designHome, listWorkspaceRows, type HostCaller } from "./workspace";

export async function listHome(host: HostCaller, inbox: Inbox): Promise<{ designs: HomeDesign[]; workspaces: HomeWorkspace[] }> {
  const rows = await listWorkspaceRows(host, true);
  const seen = new Set<string>();
  const designs: HomeDesign[] = [];
  const workspaces = await Promise.all(
    rows.map(async (row): Promise<HomeWorkspace> => {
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
            state,
          });
        }
      }
      return { ws: row.id, name: row.name, project: row.project ?? null, status, olderCanvas: olderCanvas(root), keptCanvas: keptCanvas(row.id, root) };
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

/** One per worker run: a panel that sees it change knows the worker restarted and what it holds is old. */
const WORKER_RUN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function registerHome(orca: OrcaWorkerApi, handle: (name: string, schema: z.ZodType, fn: (input: any, root: string) => Promise<unknown>) => void, inbox: Inbox): void {
  const host = orca.host as unknown as HostCaller;

  orca.panels.handle("dc.home" as never, (async () => ({ ...(await listHome(host, inbox)), worker: WORKER_RUN })) as never);
  orca.panels.handle("dc.ping" as never, (async () => ({ worker: WORKER_RUN })) as never);
  // An open panel was talking to the run before this one: tell it to load again.
  orca.panels.post("dc.ready" as never, { worker: WORKER_RUN } as never);
  orca.panels.handle("dc.focused" as never, (async () => ({ ws: await focusedWorkspace(host) })) as never);

  // Rendered once per load (offset 0) and reused for its later chunks, like dc.artboard.
  const covers = new Map<string, { view: ArtboardView; at: number }>();
  handle("dc.cover", z.object({ ws: z.string(), slug: slugSchema, offset: z.number().int().min(0) }), async ({ slug, offset }, root) => {
    const key = `${root}\0${slug}`;
    const now = Date.now();
    for (const [k, entry] of covers) if (now - entry.at > 60_000) covers.delete(k);
    let cached = covers.get(key);
    if (offset === 0 || !cached) {
      const view = await store.coverView(root, slug);
      if (!view) return { chunk: "", offset: 0, total: 0, done: true, width: 0, height: null, error: "No artboards", version: "none" };
      cached = { view, at: now };
      covers.set(key, cached);
    }
    const { view } = cached;
    const part = sliceChunk(view.html ?? "", offset);
    if (part.done) covers.delete(key);
    return { ...part, width: view.width, height: view.height ?? null, error: view.error, version: view.version };
  });

  // Fix #3: one request does the whole hop, so opening a design can't stop halfway.
  handle("dc.open", z.object({ ws: z.string(), slug: slugSchema }), async ({ ws, slug }) => {
    await host.call("workspace.open", { workspaceId: ws });
    await orca.storage.set(`open:${ws}`, slug);
    await openCanvas(host, ws);
    return {};
  });

  handle("dc.openCanvas", z.object({ ws: z.string() }), async ({ ws }) => {
    await host.call("workspace.open", { workspaceId: ws });
    await openCanvas(host, ws);
    return {};
  });

}
