// The plugin's own agent CLI bundle (assets/dc.mjs). Only the worker loads this file: store.ts is bundled into the
// CLI too, and inside the CLI import.meta.url points into the workspace, so a path worked out there would name a file
// anyone can plant (T02). The worker passes this path down to the store; the CLI never does.
import { fileURLToPath } from "node:url";

/** The bundle's path, or undefined where this code is not a file (then no CLI is installed). */
export const CLI_ASSET: string | undefined = (() => {
  try {
    return fileURLToPath(new URL("../assets/dc.mjs", import.meta.url));
  } catch {
    return undefined;
  }
})();
