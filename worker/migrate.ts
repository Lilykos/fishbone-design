// Whether a canvas under an older name (orcanvas/, design/) is in use, so an explicit open leaves it
// where it is instead of renaming it under someone (review N6). What Orca 1.4.287 lets the worker see:
// every workspace's folder (workspace.list) and each workspace's agents with their state (agents.list).
// It does not say a terminal's folder, so an agent in another workspace whose folder doesn't hold the
// canvas is not seen.
import { type AgentRow } from "../shared/protocol";
import { awaitingDesign, listAgents } from "./agents";
import { type KeptReason, migrateCanvas, type Migration, within } from "./paths";
import * as store from "./store";
import { type HostCaller, listWorkspaceRows } from "./workspace";

/** An agent whose turn isn't over may still write to the folder it was given. */
function midTurn(row: AgentRow): boolean {
  return row.agent !== null && row.state !== "done";
}

export async function legacyInUse(host: HostCaller, workspaceId: string, root: string, folder: string): Promise<KeptReason | null> {
  const rows = await listWorkspaceRows(host, true);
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
  // Comments sent to an agent and not resolved yet: its request names the folder.
  for (const slug of await store.listSlugs(root)) {
    const comments = await store.readComments(root, slug).catch(() => null);
    if (comments?.comments.some((comment) => comment.status === "sent")) return "request-outstanding";
  }
  return null;
}

/** Explicit open (Open canvas, opening its canvas.design.json, New design): renames an older canvas folder when that is safe. */
export function migrateOnOpen(host: HostCaller, workspaceId: string, root: string, cwd: string): Promise<Migration> {
  return migrateCanvas(root, cwd, (folder) => legacyInUse(host, workspaceId, root, folder));
}
