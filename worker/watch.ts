// Watches a workspace's design/ folder and reports changed paths in debounced bursts. Editors
// write through temporary dotfiles and fs.watch reports one save more than once, so dot segments
// are ignored and a burst becomes one call.
import { statSync, watch, type FSWatcher } from "node:fs";
import path from "node:path";
import { DESIGN_DIR, LEGACY_DESIGN_DIRS } from "../shared/design";
import { designRoot } from "./paths";

/** The names the canvas folder has had: a rename to or from one of them moves the watch. */
const CANVAS_NAMES: ReadonlySet<string> = new Set([DESIGN_DIR, ...LEGACY_DESIGN_DIRS]);

export const DEBOUNCE_MS = 150;
/**
 * On macOS, libuv starts the FSEvents stream asynchronously after fs.watch() returns, so writes in
 * the first moments can be missed (seen 20–40% of the time under load). Once armed, one catch-up
 * change is reported after this delay so readers re-check everything.
 */
export const ARM_SETTLE_MS = 500;

type Listener = (paths: string[]) => void;

interface Entry {
  listeners: Set<Listener>;
  close(): void;
}

const roots = new Map<string, Entry>();

function hidden(rel: string): boolean {
  return rel.split(/[\\/]/).some((segment) => segment.startsWith("."));
}

/** The folder's path and identity, so a folder made again under the same name is noticed; "" when there is none. */
function identityOf(folder: string): string {
  try {
    return `${folder}\0${statSync(folder).ino}`;
  } catch {
    return "";
  }
}

function open(root: string, emit: (paths: string[]) => void): () => void {
  let pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let designWatcher: FSWatcher | null = null;
  /** The folder designWatcher is on (its identity), so a rename or a new folder under the name moves the watch. */
  let watched = "";
  let rootWatcher: FSWatcher | null = null;

  const flush = () => {
    timer = null;
    const paths = [...pending];
    pending = new Set();
    if (paths.length) emit(paths);
  };
  const note = (rel: string) => {
    if (!rel || hidden(rel)) return;
    pending.add(rel.split(path.sep).join("/"));
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, DEBOUNCE_MS);
  };
  let settle: ReturnType<typeof setTimeout> | null = null;
  const catchUp = () => {
    if (settle) clearTimeout(settle);
    settle = setTimeout(() => {
      settle = null;
      pending.add("");
      if (timer) clearTimeout(timer);
      flush();
    }, ARM_SETTLE_MS);
  };
  // Every fs.watch call and error is contained: a workspace folder can disappear (a deleted
  // worktree), and an exception thrown from a watcher callback would take the whole worker down.
  let closed = false;
  /**
   * Watches the canvas folder designRoot names now, if there is one. Open canvas renames an older design/ or
   * orcanvas/ to fishbone-design/, and a watch left on the old path goes silent without an error, so this is
   * run whenever the workspace root shows a canvas name changing.
   */
  const follow = () => {
    if (closed) return;
    const folder = designRoot(root);
    const identity = identityOf(folder);
    if (designWatcher && identity === watched) return;
    designWatcher?.close();
    designWatcher = null;
    watched = identity;
    if (!identity) return;
    let current: FSWatcher;
    try {
      current = watch(folder, { recursive: true }, (_event, name) => note(String(name ?? "")));
    } catch {
      watched = "";
      return;
    }
    designWatcher = current;
    current.on("error", () => {
      current.close();
      if (designWatcher === current) {
        designWatcher = null;
        watched = "";
      }
    });
    catchUp();
  };
  // The workspace root is watched for the canvas folder's names, so a rename, or a folder made or removed, moves the watch.
  const watchRootFolder = () => {
    try {
      rootWatcher = watch(root, (_event, name) => {
        if (!name || CANVAS_NAMES.has(String(name))) follow();
      });
    } catch {
      // The workspace folder is gone: nothing left to watch.
      rootWatcher = null;
      return;
    }
    rootWatcher.on("error", () => {
      rootWatcher?.close();
      rootWatcher = null;
    });
  };
  follow();
  watchRootFolder();
  return () => {
    closed = true;
    if (timer) clearTimeout(timer);
    if (settle) clearTimeout(settle);
    designWatcher?.close();
    rootWatcher?.close();
  };
}

/** Calls `listener` with design/-relative paths after each burst of changes. Returns an unsubscribe. */
export function watchRoot(root: string, listener: Listener): () => void {
  let entry = roots.get(root);
  if (!entry) {
    const listeners = new Set<Listener>();
    const close = open(root, (paths) => listeners.forEach((each) => each(paths)));
    entry = { listeners, close };
    roots.set(root, entry);
  }
  entry.listeners.add(listener);
  return () => {
    const current = roots.get(root);
    if (!current) return;
    current.listeners.delete(listener);
    if (current.listeners.size === 0) {
      current.close();
      roots.delete(root);
    }
  };
}

/** Stops every watcher (worker shutdown). */
export function closeAll(): void {
  for (const entry of roots.values()) entry.close();
  roots.clear();
}

/** Which designs a burst touched, and whether the design list may have changed. */
export function summarizePaths(paths: readonly string[]): { slugs: string[]; list: boolean } {
  const slugs = new Set<string>();
  let list = false;
  for (const rel of paths) {
    const segments = rel.split("/").filter(Boolean);
    if (segments.length === 0) list = true;
    else if (segments.length === 1) list = true; // a design folder or a top-level file (canvas entry)
    else {
      slugs.add(segments[0]!);
      if (segments.length === 2 && segments[1] === "design.json") list = true;
    }
  }
  return { slugs: [...slugs].sort(), list };
}
