// Whether a canvas under an older name (orcanvas/, design/) is in use, so an explicit open leaves it
// where it is instead of renaming it under someone (review N6). What Orca 1.4.287 lets the worker see:
// every workspace's folder (workspace.list) and each workspace's agents with their state (agents.list).
// It does not say a terminal's folder, so an agent in another workspace whose folder doesn't hold the
// canvas is not seen.
import { type AgentRow } from "../shared/protocol";
import { awaitingDesign, listAgents } from "./agents";
import path from "node:path";
import { designRoot, type KeptReason, migrateCanvas, type Migration, within } from "./paths";
import * as store from "./store";
import { type HostCaller, isLocalRow, listWorkspaceRows } from "./workspace";

/** An agent whose turn isn't over may still write to the folder it was given. */
function midTurn(row: AgentRow): boolean {
  return row.agent !== null && row.state !== "done";
}

export async function legacyInUse(host: HostCaller, workspaceId: string, root: string, folder: string): Promise<KeptReason | null> {
  // A workspace on another host has no folder here, so its path is not this folder.
  const rows = (await listWorkspaceRows(host, true)).filter(isLocalRow);
  // Another workspace opened at the folder, or inside it, would lose its folder.
  if (rows.some((row) => row.id !== workspaceId && within(folder, row.path))) return "open-elsewhere";
  // This workspace, and any other whose folder holds this one: their agents can reach the folder.
  const holders = rows.filter((row) => row.id === workspaceId || within(row.path, folder));
  if (!holders.some((row) => row.id === workspaceId)) holders.push({ id: workspaceId } as never);
  for (const row of holders) {
    let agents: AgentRow[];
    try {
      agents = await listAgents(host, row.id);
    } catch {
      return "use-unknown";
    }
    if (agents.some(midTurn)) return "agent-working";
    if (awaitingDesign(row.id)) return "request-outstanding";
  }
  // Comments sent to an agent and not resolved yet: its request names the folder. A comments.json that can't be
  // read may hold such a request, so whether the folder is in use is unknown (RR2-1).
  for (const slug of await store.listSlugs(root)) {
    let comments;
    try {
      comments = await store.readComments(root, slug);
    } catch {
      return "use-unknown";
    }
    if (comments.comments.some((comment) => comment.status === "sent")) return "request-outstanding";
  }
  return null;
}

/** Per workspace, the older folder the last explicit open kept, and why; the panel says so. */
const kept = new Map<string, { folder: string; reason: KeptReason }>();

/** Explicit open (Open canvas, opening its canvas.design.json, New design): renames an older canvas folder when that is safe. */
export async function migrateOnOpen(host: HostCaller, workspaceId: string, root: string, cwd: string): Promise<Migration> {
  const result = await migrateCanvas(root, cwd, (folder) => legacyInUse(host, workspaceId, root, folder));
  // A workspace opened at its canvas folder never moves; that is not news to tell each time.
  if (!result.moved && result.kept && result.reason && result.reason !== "workspace-is-canvas") kept.set(workspaceId, { folder: result.kept, reason: result.reason });
  else kept.delete(workspaceId);
  return result;
}

/** What the panel says about an older folder kept in use: only while the canvas is still there. */
export function keptCanvas(workspaceId: string, root: string): { folder: string; reason: KeptReason } | null {
  const known = kept.get(workspaceId);
  return known && path.basename(designRoot(root)) === known.folder ? known : null;
}
