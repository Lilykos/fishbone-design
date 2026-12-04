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

/**
 * Refuses a folder that is not inside design/ once symlinks are followed, so the worker never
 * writes through a link out of the workspace's design/. Call it after the folder exists.
 */
export async function assertInsideDesign(workspaceRoot: string, folder: string): Promise<void> {
  const base = designRoot(workspaceRoot);
  const [realWorkspace, realBase, realFolder] = await Promise.all([realpath(workspaceRoot), realpath(base), realpath(folder)]);
  if (realBase !== path.join(realWorkspace, path.basename(base))) {
    throw new PathError(`${base} links outside its own folder`);
  }
  if (!within(realBase, realFolder)) throw new PathError(`${folder} links outside ${designRoot(workspaceRoot)}`);
}
