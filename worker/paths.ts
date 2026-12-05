// Ported from paseo-design-canvas 0.4.1 (MIT, © 2026 961853266hyt).
import { lstatSync, renameSync } from "node:fs";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { CANVAS_ENTRY, CANVAS_FILE, DESIGN_DIR, LEGACY_DESIGN_DIRS } from "../shared/design";

export class PathError extends Error {}

export function isCanvasFolder(folder: string): boolean {
  return [CANVAS_ENTRY, CANVAS_FILE].some((marker) =>
    lstatSync(path.join(folder, marker), { throwIfNoEntry: false })?.isFile(),
  );
}

/**
 * The workspace's canvas folder. A canvas still under an older name (orcanvas/, design/) is renamed
 * to DESIGN_DIR the first time it is looked up; if the rename fails, it is used where it is.
 */
export function designRoot(workspaceRoot: string): string {
  const current = path.join(workspaceRoot, DESIGN_DIR);
  if (lstatSync(current, { throwIfNoEntry: false })) return current;
  for (const name of LEGACY_DESIGN_DIRS) {
    const legacy = path.join(workspaceRoot, name);
    if (!lstatSync(legacy, { throwIfNoEntry: false })?.isDirectory() || !isCanvasFolder(legacy)) continue;
    try {
      renameSync(legacy, current);
      return current;
    } catch {
      return legacy;
    }
  }
  return current;
}

export function designDir(workspaceRoot: string, slug: string): string {
  return path.join(designRoot(workspaceRoot), slug);
}

function within(base: string, target: string): boolean {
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
  const base = designRoot(workspaceRoot);
  const resolved = path.resolve(target);
  if (!within(base, resolved)) throw new PathError(`${target} is outside ${base}`);
  const realBase = await realOrNull(base);
  if (realBase === null) {
    // Nothing is there yet, so nothing can lead out; a link to nowhere is refused.
    if (lstatSync(base, { throwIfNoEntry: false })) throw new PathError(`${base} links to a folder that does not exist`);
    return;
  }
  if (!within(await realpath(workspaceRoot), realBase)) throw new PathError(`${base} links outside its workspace`);
  for (let at = resolved; ; at = path.dirname(at)) {
    const real = await realOrNull(at);
    if (real !== null) {
      if (!within(realBase, real)) throw new PathError(`${target} links outside ${base}`);
      return;
    }
    if (at === base) return;
  }
}
