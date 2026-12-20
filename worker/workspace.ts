// Maps an Orca workspace id to its folder on this host, asked of Orca rather than trusted from a frame.
import path from "node:path";
import { DESIGN_DIR, LEGACY_DESIGN_DIRS } from "../shared/design";
import { workspaceLabel } from "../shared/workspace-label";
import { isCanvasFolder } from "./paths";

export interface WorkspaceRow {
  id: string;
  kind: "worktree" | "folder";
  name: string;
  project?: string | null;
  projectId?: string | null;
  path: string;
  branch: string | null;
  hostId: string | null;
}

/** What the panel says about a workspace on another host, and what a refused file operation on it says. */
export const REMOTE_UNSUPPORTED = "Designs on remote workspaces aren't supported yet.";

/**
 * Whether a workspace row is on this machine. `workspace.list` records `local`, `ssh:…` or `runtime:…` as the host, or null for a
 * project-group folder on this machine. A path on another host can name a folder that exists here too, so only these rows are read.
 */
export function isLocalRow(row: Pick<WorkspaceRow, "hostId">): boolean {
  return row.hostId === null || row.hostId === "local";
}

/** The slice of the worker host API this module needs, so tests can pass a fake. */
export interface HostCaller {
  call(method: string, params?: unknown, options?: { signal?: AbortSignal }): Promise<unknown>;
  has?(method: string): boolean;
}

const TTL_MS = 10_000;
let cache: { at: number; rows: WorkspaceRow[] } | null = null;

export class HostCodeError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export async function listWorkspaceRows(host: HostCaller, fresh = false): Promise<WorkspaceRow[]> {
  if (!fresh && cache && Date.now() - cache.at < TTL_MS) return cache.rows;
  const answer = (await host.call("workspace.list", {})) as { workspaces: WorkspaceRow[] };
  cache = { at: Date.now(), rows: answer.workspaces };
  return answer.workspaces;
}

/** The name the fishbone Design panel shows for a workspace ("project · name", or just the name), from the panel's own formatter. */
export function workspaceDisplayName(row: Pick<WorkspaceRow, "name" | "project"> | undefined): string | null {
  if (!row) return null;
  return workspaceLabel(row.project, row.name);
}

/**
 * The folder that holds design/ for a workspace folder. Orca opens a file's own folder as a
 * workspace when no workspace holds it, so a workspace can be design/ itself: then it is the parent.
 */
export function designHome(workspacePath: string): string {
  if ([DESIGN_DIR, ...LEGACY_DESIGN_DIRS].includes(path.basename(workspacePath)) && isCanvasFolder(workspacePath)) {
    return path.dirname(workspacePath);
  }
  return workspacePath;
}

/**
 * The folder holding the workspace's design/ (`root`) and the workspace's own folder, where its
 * agents run (`cwd`); `invalid_params` when Orca does not know the id.
 */
export async function resolveWorkspace(host: HostCaller, workspaceId: string): Promise<{ root: string; cwd: string }> {
  let row = (await listWorkspaceRows(host)).find((candidate) => candidate.id === workspaceId);
  if (!row) row = (await listWorkspaceRows(host, true)).find((candidate) => candidate.id === workspaceId);
  if (!row) throw new HostCodeError("invalid_params", `Unknown workspace ${workspaceId}`);
  if (!isLocalRow(row)) throw new HostCodeError("unsupported", REMOTE_UNSUPPORTED);
  return { root: designHome(row.path), cwd: row.path };
}

/** The folder holding the workspace's design/. */
export async function resolveRoot(host: HostCaller, workspaceId: string): Promise<string> {
  return (await resolveWorkspace(host, workspaceId)).root;
}

/** For tests: forget cached answers. */
export function resetWorkspaceCache(): void {
  cache = null;
}
