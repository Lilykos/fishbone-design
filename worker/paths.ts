// Ported from paseo-design-canvas 0.4.1 (MIT, © 2026 961853266hyt).
import { lstatSync, opendirSync, readdirSync, type Dir } from "node:fs";
import { readdir, readFile, realpath, rename } from "node:fs/promises";
import path from "node:path";
import { BRIEFS_DIR, CANVAS_ENTRY, CANVAS_FILE, DESIGN_DIR, LEGACY_DESIGN_DIRS, MANIFEST_FILE, README_FILE, REQUESTS_DIR, TRASH_DIR } from "../shared/design";
import { GUIDE_START, LEGACY_GUIDE_STARTS } from "./guide";
import type { KeptReason } from "../shared/protocol";

export class PathError extends Error {}

export function isCanvasFolder(folder: string): boolean {
  return [CANVAS_ENTRY, CANVAS_FILE].some((marker) =>
    lstatSync(path.join(folder, marker), { throwIfNoEntry: false })?.isFile(),
  );
}

/** Whether a child folder of the canvas folder holds a design.json, which makes it a design folder. */
function isDesignFolder(folder: string, entry: { name: string; isDirectory(): boolean }): boolean {
  return entry.isDirectory() && lstatSync(path.join(folder, entry.name, MANIFEST_FILE), { throwIfNoEntry: false })?.isFile() === true;
}

/** How many design folders (a child folder with a design.json) a canvas folder holds. */
function countDesigns(folder: string): number {
  let entries;
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return 0;
  }
  return entries.filter((entry) => isDesignFolder(folder, entry)).length;
}

/**
 * Whether a canvas folder holds any design folder. It stops at the first one: designRoot asks this on every lookup, and counting
 * all of a 300-design canvas on each of them made a listing quadratic (#88).
 */
function hasDesign(folder: string): boolean {
  let dir: Dir;
  try {
    dir = opendirSync(folder);
  } catch {
    return false;
  }
  try {
    // Entries are read one at a time, so the folder is not read whole when its first entries are designs.
    let entry = dir.readSync();
    while (entry && !isDesignFolder(folder, entry)) entry = dir.readSync();
    return entry !== null;
  } finally {
    dir.closeSync();
  }
}

/** The workspace's canvases still under an older name (orcanvas/, design/), newest name first. */
function legacyCanvases(workspaceRoot: string): string[] {
  return LEGACY_DESIGN_DIRS.map((name) => path.join(workspaceRoot, name)).filter(
    (legacy) => lstatSync(legacy, { throwIfNoEntry: false })?.isDirectory() && isCanvasFolder(legacy),
  );
}

/**
 * The workspace's canvas folder. Only looks: nothing is moved here (lists, watchers and scans of other
 * workspaces call it). fishbone-design/ when it is a canvas, unless it has no designs and a canvas under
 * an older name (orcanvas/, design/) has some; else that older canvas, used where it is until
 * migrateCanvas moves it on an explicit open; else fishbone-design/, to be made.
 */
export function designRoot(workspaceRoot: string): string {
  const current = path.join(workspaceRoot, DESIGN_DIR);
  if (isCanvasFolder(current)) {
    if (hasDesign(current)) return current;
    return legacyCanvases(workspaceRoot).find((folder) => hasDesign(folder)) ?? current;
  }
  return legacyCanvases(workspaceRoot)[0] ?? current;
}

/**
 * A canvas under an older name whose designs are not listed because fishbone-design/ is in use: the
 * panel says how many are still there. null when there is none.
 */
export function olderCanvas(workspaceRoot: string): { folder: string; designs: number } | null {
  const used = designRoot(workspaceRoot);
  for (const folder of legacyCanvases(workspaceRoot)) {
    const designs = folder === used ? 0 : countDesigns(folder);
    if (designs > 0) return { folder: path.basename(folder), designs };
  }
  return null;
}

export type { KeptReason };

/** What migrateCanvas did with a canvas under an older name: moved it, or why it left it where it is. */
export type Migration = { moved: true; from: string } | { moved: false; kept?: string; reason?: KeptReason };

/** Whether an older canvas folder holds nothing but what the canvas put there, so it can move whole. */
async function onlyCanvasMaterial(folder: string): Promise<boolean> {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const full = path.join(folder, entry.name);
    if (entry.isFile() && [CANVAS_ENTRY, CANVAS_FILE, ".DS_Store"].includes(entry.name)) continue;
    if (entry.isDirectory() && [".canvas", TRASH_DIR, REQUESTS_DIR, BRIEFS_DIR].includes(entry.name)) continue;
    if (entry.isFile() && entry.name === README_FILE) {
      const text = await readFile(full, "utf8").catch(() => "");
      if ([GUIDE_START, ...LEGACY_GUIDE_STARTS].some((start) => text.startsWith(start))) continue;
      return false;
    }
    if (entry.isDirectory() && lstatSync(path.join(full, MANIFEST_FILE), { throwIfNoEntry: false })?.isFile()) continue;
    return false;
  }
  return true;
}

/**
 * Renames a canvas still under an older name to fishbone-design/. Only for an explicit open or create
 * (Open canvas, opening its canvas.design.json, New design), never from a lookup, and only when that is
 * safe for both names (review N6): the folder holds nothing but canvas material, the workspace is not
 * the canvas folder itself (`cwd`, the workspace's own folder, is not `workspaceRoot`), fishbone-design/
 * doesn't exist, and `inUse` (worker/migrate.ts: agents, requests, other workspaces) finds nothing using
 * it. Otherwise the canvas is used where it is.
 */
export async function migrateCanvas(
  workspaceRoot: string,
  cwd: string,
  inUse: (folder: string) => Promise<KeptReason | null> = async () => null,
): Promise<Migration> {
  const found = designRoot(workspaceRoot);
  const name = path.basename(found);
  const current = path.join(workspaceRoot, DESIGN_DIR);
  if (found === current || !(LEGACY_DESIGN_DIRS as readonly string[]).includes(name)) return { moved: false };
  if (path.resolve(cwd) !== path.resolve(workspaceRoot)) return { moved: false, kept: name, reason: "workspace-is-canvas" };
  if (lstatSync(current, { throwIfNoEntry: false })) return { moved: false, kept: name, reason: "name-taken" };
  if (!(await onlyCanvasMaterial(found).catch(() => false))) return { moved: false, kept: name, reason: "not-only-canvas" };
  const busy = await inUse(found).catch((): KeptReason => "use-unknown");
  if (busy) return { moved: false, kept: name, reason: busy };
  try {
    await rename(found, current);
    return { moved: true, from: name };
  } catch {
    return { moved: false, kept: name, reason: "rename-failed" };
  }
}

export function designDir(workspaceRoot: string, slug: string): string {
  return path.join(designRoot(workspaceRoot), slug);
}

export function within(base: string, target: string): boolean {
  const relative = path.relative(base, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/**
 * Resolves `reference` against `fromDir` and accepts it only inside `allowedRoot`, also after
 * following symlinks. Rejects absolute paths, `..` that leaves the root and links pointing out.
 */
export async function resolveInside(allowedRoot: string, fromDir: string, reference: string): Promise<string> {
  if (path.isAbsolute(reference)) throw new PathError(`Absolute paths are not allowed: ${reference}`);
  const target = path.resolve(fromDir, reference);
  if (!within(allowedRoot, target)) throw new PathError(`${reference} is outside ${allowedRoot}`);
  const [realRoot, realTarget] = await Promise.all([realpath(allowedRoot), realpath(target)]);
  if (!within(realRoot, realTarget)) throw new PathError(`${reference} links outside ${allowedRoot}`);
  return realTarget;
}

async function realOrNull(target: string): Promise<string | null> {
  try {
    return await realpath(target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") return null;
    throw error;
  }
}

/**
 * The filesystem boundary every store operation goes through. Refuses `target` (a design folder,
 * a file in one, or a folder about to be made) unless, once links are followed, it is inside the
 * canvas folder, and the canvas folder itself is inside the workspace. A target that does not exist
 * yet is judged by the nearest folder above it that does. Call it before reading or writing.
 */
export async function assertInsideDesign(workspaceRoot: string, target: string): Promise<void> {
  return insideChecker(workspaceRoot)(target);
}

/**
 * assertInsideDesign for many targets of one workspace: the canvas folder is looked up and resolved once, so a listing of
 * hundreds of designs does not repeat that for every file it reads. The folder is judged as it is when the checker is made.
 */
export function insideChecker(workspaceRoot: string): (target: string) => Promise<void> {
  const base = designRoot(workspaceRoot);
  let resolvedBase: Promise<{ realBase: string | null; realRoot: string | null }> | null = null;
  const bases = () =>
    (resolvedBase ??= (async () => {
      const realBase = await realOrNull(base);
      if (realBase === null) return { realBase, realRoot: null };
      return { realBase, realRoot: await realpath(workspaceRoot) };
    })());
  return async (target) => {
    const resolved = path.resolve(target);
    if (!within(base, resolved)) throw new PathError(`${target} is outside ${base}`);
    const { realBase, realRoot } = await bases();
    if (realBase === null || realRoot === null) {
      // Nothing is there yet, so nothing can lead out; a link to nowhere is refused.
      if (lstatSync(base, { throwIfNoEntry: false })) throw new PathError(`${base} links to a folder that does not exist`);
      return;
    }
    if (!within(realRoot, realBase)) throw new PathError(`${base} links outside its workspace`);
    for (let at = resolved; ; at = path.dirname(at)) {
      const real = await realOrNull(at);
      if (real !== null) {
        if (!within(realBase, real)) throw new PathError(`${target} links outside ${base}`);
        return;
      }
      if (at === base) return;
    }
  };
}
