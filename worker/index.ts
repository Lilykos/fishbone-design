// The fishbone Design worker: owns every file read and write under <workspace>/design/.
import type { OrcaWorkerApi } from "orca/worker";
import "../shared/protocol";
import { CLI_ASSET } from "./cli-asset";
import { registerCommands } from "./commands";
import { registerHandlers } from "./handlers";
import { bindFocus } from "./focus";
import { loadOwned } from "./owned";
import { closeAll } from "./watch";
import { stopTracking } from "./agents";

let stop: (() => void) | null = null;

export default function activate(orca: OrcaWorkerApi): void {
  void loadOwned(orca.storage);
  bindFocus(orca.storage);
  stop = registerHandlers(orca, { now: Date.now, cli: CLI_ASSET });
  registerCommands(orca, CLI_ASSET);
}

export function deactivate(): void {
  stop?.();
  stop = null;
  stopTracking();
  closeAll();
}
