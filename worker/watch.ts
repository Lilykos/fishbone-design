// Watches a workspace's design/ folder and reports changed paths in debounced bursts. Editors
// write through temporary dotfiles and fs.watch reports one save more than once, so dot segments
// are ignored and a burst becomes one call.
import { lstatSync, statSync, watch, type FSWatcher } from "node:fs";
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
  /** Looks again at which folder designRoot names and moves the watch if it changed. */
  follow(): void;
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

function open(root: string, emit: (paths: string[]) => void): { close(): void; follow(): void } {
  let pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let designWatcher: FSWatcher | null = null;
  /** The folder designWatcher is on (its identity), so a rename or a new folder under the name moves the watch. */
  let watched = "";
  let rootWatcher: FSWatcher | null = null;
  /**
   * A watch on an empty fishbone-design/ while an older canvas is in use: the first design made in it flips
   * designRoot, and nothing in the older folder or the workspace root says so. It only calls follow; no change is reported from it.
   */
  let probe: FSWatcher | null = null;
  let probed = "";
  let started = false;

  const flush = () => {
    timer = null;
    const paths = [...pending];
    pending = new Set();
    if (paths.length) emit(paths);
  };
  const note = (rel: string) => {
    if (!rel || hidden(rel)) return;
    pending.add(rel.split(path.sep).join("/"));
    // A watch that has just moved reports what it sees with the catch-up, so the move posts one change, not two.
    if (folding && settle) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, DEBOUNCE_MS);
  };
  let folding = false;
  let settle: ReturnType<typeof setTimeout> | null = null;
  const catchUp = () => {
    if (settle) clearTimeout(settle);
    settle = setTimeout(() => {
      settle = null;
      folding = false;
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
    followProbe(folder);
    if (designWatcher && identity === watched) return;
    designWatcher?.close();
    designWatcher = null;
    const moved = started && identity !== watched;
    watched = identity;
    // The panel hears of a move by itself: the list it shows came from the other folder.
    if (moved) {
      folding = true;
      catchUp();
    }
    if (!identity) return;
    let current: FSWatcher;
    try {
      current = watch(folder, { recursive: true }, (_event, name) => {
        const rel = String(name ?? "");
        note(rel);
        // A design appearing or going (or its design.json) can change which folder is in use.
        if (rel.split(/[\\/]/).length <= 2) follow();
      });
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
  const followProbe = (inUse: string) => {
    const fresh = path.join(root, DESIGN_DIR);
    const want = inUse !== fresh && lstatSync(fresh, { throwIfNoEntry: false })?.isDirectory() ? identityOf(fresh) : "";
    if (want === probed && (probe !== null) === (want !== "")) return;
    probe?.close();
    probe = null;
    probed = want;
    if (!want) return;
    try {
      // Recursive, because the design folder is made before its design.json, and only the second flips the choice.
      const current = watch(fresh, { recursive: true }, (_event, name) => {
        if (String(name ?? "").split(/[\\/]/).length <= 2) follow();
      });
      current.on("error", () => {
        current.close();
        if (probe === current) probe = null;
      });
      probe = current;
    } catch {
      probed = "";
    }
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
  started = true;
  watchRootFolder();
  const close = () => {
    closed = true;
    probe?.close();
    if (timer) clearTimeout(timer);
    if (settle) clearTimeout(settle);
    designWatcher?.close();
    rootWatcher?.close();
  };
  return { follow, close };
}

/** Calls `listener` with design/-relative paths after each burst of changes. Returns an unsubscribe. */
export function watchRoot(root: string, listener: Listener): () => void {
  let entry = roots.get(root);
  if (!entry) {
    const listeners = new Set<Listener>();
    const { close, follow } = open(root, (paths) => listeners.forEach((each) => each(paths)));
    entry = { listeners, close, follow };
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

/** Moves the watch on `root` if designRoot now names another folder; called where a request for the workspace learns the root. */
export function recheckRoot(root: string): void {
  roots.get(root)?.follow();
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
