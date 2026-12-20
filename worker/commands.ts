// Palette commands and the status bar item: the Orca stand-ins for Paseo's Command Center entry,
// /canvas and the Design pill.
import path from "node:path";
import type { OrcaWorkerApi } from "orca/worker";
import { CANVAS_ENTRY } from "../shared/design";
import { designRoot } from "./paths";
import { migrateOnOpen } from "./migrate";
import { openPanel, pluginRoot } from "./open-panel";
import * as store from "./store";
import { resolveWorkspace, type HostCaller } from "./workspace";

export const STATUS_ITEM = "design";

async function focused(host: HostCaller): Promise<string> {
  const context = (await host.call("workspace.readContext", {})) as { workspaceId?: string } | null;
  if (!context?.workspaceId) throw new Error("Open a workspace first");
  return context.workspaceId;
}

/** Sets the workspace up for the canvas and opens its canvas entry in an editor tab. */
export async function openCanvas(host: HostCaller, workspaceId: string, cli?: string): Promise<void> {
  const { root, cwd } = await resolveWorkspace(host, workspaceId);
  // An explicit open: the one place (with New design and opening the entry) a canvas under an older name moves.
  await migrateOnOpen(host, workspaceId, root, cwd);
  await store.initCanvas(root, cli);
  const entry = path.relative(cwd, path.join(designRoot(root), CANVAS_ENTRY)).split(path.sep).join("/");
  await host.call("editor.open", { workspaceId, path: entry });
}

export function registerCommands(orca: OrcaWorkerApi, cli?: string): void {
  const host = orca.host as unknown as HostCaller;
  orca.commands.register("fishbone-design.openCanvas", async () => {
    await openCanvas(host, await focused(host), cli);
  });
  orca.commands.register("fishbone-design.openPanel", () => openPanel(pluginRoot()));
  orca.commands.register("fishbone-design.newDesign", async () => {
    const workspaceId = await focused(host);
    // The canvas reads this when it opens (or is already open) and shows its new-design card.
    await orca.storage.set(`pendingNew:${workspaceId}`, true);
    await openCanvas(host, workspaceId, cli);
  });
  // Handlers run concurrently and can finish out of order: only the latest event's answer is shown.
  // The item is the plugin's only discoverability outside the sidebar: shown whenever a workspace is focused.
  let latest = 0;
  orca.events.on("workspace.changed", async ({ context }) => {
    const mine = ++latest;
    const visible = Boolean(context?.workspaceId);
    if (mine !== latest) return;
    await host.call("statusBar.update", { id: STATUS_ITEM, visible }).catch(() => {});
  });
}
