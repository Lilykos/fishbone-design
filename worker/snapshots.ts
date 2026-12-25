// Snapshots (T13): the design's pages as they were just before a request asked the agent to change them, kept in
// <slug>/.snapshots/<id>/ so the person can look at them and go back. Everything the editor names here (a snapshot id, a
// page) is checked against what is really in the folder, and nothing is read or written through a link.
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, lstat, mkdir, open, readdir, realpath, rename, rm, rmdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { COMMENTS_FILE, MANIFEST_FILE, type Manifest, manifestSchema, SNAPSHOTS_DIR } from "../shared/design";
import { sentComments } from "../shared/prompts";
import { type SnapshotInfo, snapshotMetaSchema, type SnapshotMeta } from "../shared/snapshots";
import { TWEAKS_CSS, TWEAKS_FILE, type TweakValues, tweaksFileSchema, prune } from "../shared/tweaks";
import type { SnapshotView } from "../shared/protocol";
import type { ArtboardView } from "../shared/views";
import { inlineHtml, MAX_ASSET_BYTES, PageBudgetError, readPageSource } from "./inline";
import { assertInsideDesign, designDir, designRoot, PathError, resolveInside, within } from "./paths";
import { fence, manifestOf, mkdirInside, serialize, withFileLock, writeFileAtomic } from "./store";

/** The newest snapshots kept of a design, and the most they may take together; the oldest go first. */
export const SNAPSHOT_KEEP = 20;
export const SNAPSHOT_MAX_BYTES = 50 * 1024 * 1024;
const META_FILE = "meta.json";
/** Where a snapshot keeps the files its pages use (T18), at the paths they have in the design: <id>/files/css/site.css. A snapshot of pages only has no such folder. */
const USED_DIR = "files";
/** A file the pages use that is bigger than this is not kept; its path is named in the snapshot's meta.json. */
export const SNAPSHOT_MAX_FILE_BYTES = 10 * 1024 * 1024;
/** A design whose pages use more files than this is not snapshotted whole. */
const MAX_USED_FILES = 300;
const MAX_FOLDER_DEPTH = 24;
/** A design folder with more pages than this is not copied whole. */
const MAX_FILES = 100;
/** Snapshot ids as the worker makes them: UTC time to the millisecond, with a number when two share it. */
const ID = /^\d{8}-\d{6}-\d{3}(?:-\d+)?$/;
const PAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.html$/;
/** A folder left behind by a snapshot or restore that stopped halfway is removed after this long. */
const LEFTOVER_MS = 10 * 60_000;

/** A snapshot that is not there, or one that cannot be used; its message is for the person. */
export class SnapshotError extends Error {}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function idOf(now: number): string {
  const text = new Date(now).toISOString(); // 2026-01-02T03:04:05.678Z
  return `${text.slice(0, 10).replaceAll("-", "")}-${text.slice(11, 19).replaceAll(":", "")}-${text.slice(20, 23)}`;
}

/** "Before 2 comments": what the request that follows asks. */
export function snapshotLabel(kind: string, text: string): string {
  if (kind === "comments") {
    const count = Object.keys(sentComments(text)).length;
    return count > 1 ? `Before ${count} comments` : count === 1 ? "Before 1 comment" : "Before comments";
  }
  if (kind === "tweaks") return "Before tweaks";
  if (kind === "apply-tweaks") return "Before applying tweaks";
  if (kind === "fix") return "Before a fix";
  if (kind === "variants") return "Before variants";
  return "Before a change";
}

/** A regular file's bytes, never through a link at its own name, and none bigger than `max`. */
async function readRegular(file: string, max = MAX_ASSET_BYTES * 4): Promise<Buffer> {
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new SnapshotError(`${path.basename(file)} is not a regular file`);
    if (info.size > max) throw new SnapshotError(`${path.basename(file)} is too big to keep`);
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

/** The design folder's files that make up a snapshot: design.json, the pages, and the tweak files. Regular files only. */
async function currentFiles(dir: string): Promise<string[]> {
  const names: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue; // a link, a folder or anything else is never copied
    if (entry.name === MANIFEST_FILE || entry.name === TWEAKS_FILE || entry.name === TWEAKS_CSS || PAGE_NAME.test(entry.name)) names.push(entry.name);
  }
  if (names.length > MAX_FILES) throw new SnapshotError("There are too many pages to keep a snapshot.");
  return names.sort();
}

/** <slug>/.snapshots, once it is known to be a real folder inside the design; null when there is none. */
async function snapshotsFolder(root: string, slug: string): Promise<string | null> {
  const folder = path.join(designDir(root, slug), SNAPSHOTS_DIR);
  await assertInsideDesign(root, folder);
  const info = await lstat(folder).catch(() => null);
  if (!info) return null;
  // A link here could lead anywhere inside the canvas, so it is not a snapshot folder at all.
  if (!info.isDirectory()) throw new SnapshotError("The snapshots folder is not a folder.");
  return folder;
}

/** The snapshot ids that really are folders in .snapshots/, oldest first. */
async function realIds(folder: string): Promise<string[]> {
  const ids: string[] = [];
  for (const entry of await readdir(folder, { withFileTypes: true })) if (entry.isDirectory() && ID.test(entry.name)) ids.push(entry.name);
  return ids.sort();
}

/** A snapshot's folder: `id` must be one of the folder's own entries, so no path from the editor reaches anywhere else. */
async function snapshotFolder(root: string, slug: string, id: string): Promise<string> {
  const folder = await snapshotsFolder(root, slug);
  if (!folder || !ID.test(id) || !(await realIds(folder)).includes(id)) throw new SnapshotError("That snapshot is gone. Close this look and open History again.");
  const dir = path.join(folder, id);
  await assertInsideDesign(root, dir);
  return dir;
}

async function readMeta(dir: string, id: string): Promise<SnapshotMeta> {
  try {
    const parsed = snapshotMetaSchema.safeParse(JSON.parse((await readRegular(path.join(dir, META_FILE), 100_000)).toString("utf8")));
    if (parsed.success) return parsed.data;
  } catch {
    // Read as a snapshot with no label.
  }
  const stamp = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{3})/.exec(id)!;
  return { at: Date.UTC(Number(stamp[1]), Number(stamp[2]) - 1, Number(stamp[3]), Number(stamp[4]), Number(stamp[5]), Number(stamp[6]), Number(stamp[7])) };
}

/** The files of a snapshot folder with their sizes; meta.json is not one of them. */
async function filesOf(dir: string): Promise<{ name: string; size: number }[]> {
  const out: { name: string; size: number }[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name === META_FILE) continue;
    out.push({ name: entry.name, size: (await lstat(path.join(dir, entry.name))).size });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** A file kept for the pages that use it: its path inside the design (with "/"), its size, and which disk file it is (hard links share one). */
interface Held {
  rel: string;
  size: number;
  key: string;
}

/** A name that is one real step of a path: the snapshot's folder listing never makes any other, but a restore checks it anyway. */
function plainName(name: string): boolean {
  return name !== "" && name !== "." && name !== ".." && !/[\\/\0]/.test(name);
}

/**
 * The files a snapshot keeps for its pages, found by listing the folders, at any depth. `strict` (a restore) refuses a link, a
 * name that is not plain, or anything that is not a file or folder; otherwise those entries are just not there.
 */
async function heldFiles(dir: string, strict: boolean): Promise<Held[]> {
  const root = path.join(dir, USED_DIR);
  const top = await lstat(root).catch(() => null);
  if (!top) return [];
  if (!top.isDirectory()) {
    if (strict) throw new SnapshotError("That snapshot's files folder is not a folder, so it can't be restored.");
    return [];
  }
  const out: Held[] = [];
  async function walk(folder: string, prefix: string, depth: number): Promise<void> {
    if (depth > MAX_FOLDER_DEPTH) {
      if (strict) throw new SnapshotError("That snapshot's files are nested too deep, so it can't be restored.");
      return;
    }
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const info = plainName(entry.name) ? await lstat(path.join(folder, entry.name)) : null;
      if (info?.isDirectory()) await walk(path.join(folder, entry.name), rel, depth + 1);
      else if (info?.isFile()) {
        // A snapshot never keeps more than MAX_USED_FILES; a folder made to hold millions is not walked whole.
        if (out.length >= MAX_USED_FILES) {
          if (strict) throw new SnapshotError("That snapshot holds too many files, so it can't be restored.");
          return;
        }
        out.push({ rel, size: info.size, key: `${info.dev}:${info.ino}` });
      }
      else if (strict) throw new SnapshotError(`${rel} in that snapshot is not a plain file (a link, or an odd name), so it can't be restored.`);
    }
  }
  await walk(root, "", 0);
  return out.sort((a, b) => (a.rel < b.rel ? -1 : 1));
}

const heldPath = (dir: string, rel: string) => path.join(dir, USED_DIR, ...rel.split("/"));

/** Every file a snapshot takes room for: the top-level ones and the kept ones, each disk file once however many snapshots link to it. */
async function footprint(dir: string): Promise<{ key: string; size: number }[]> {
  const out: { key: string; size: number }[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isFile() || entry.name === META_FILE) continue;
    const info = await lstat(path.join(dir, entry.name));
    out.push({ key: `${info.dev}:${info.ino}`, size: info.size });
  }
  for (const file of await heldFiles(dir, false)) out.push({ key: file.key, size: file.size });
  return out;
}

/** The snapshots of a design, newest first. */
export async function listSnapshots(root: string, slug: string): Promise<SnapshotInfo[]> {
  const folder = await snapshotsFolder(root, slug);
  if (!folder) return [];
  const out: SnapshotInfo[] = [];
  for (const id of (await realIds(folder)).reverse().slice(0, SNAPSHOT_KEEP * 2)) {
    const dir = path.join(folder, id);
    const meta = await readMeta(dir, id);
    const files = await filesOf(dir).catch(() => []);
    // Its artboard ids, so the Restore question can say which artboards added since leave the canvas; none when it can't be read.
    const manifest = await readRegular(path.join(dir, MANIFEST_FILE), 2_000_000)
      .then((bytes) => manifestSchema.safeParse(safeJson(bytes.toString("utf8"))))
      .catch(() => null);
    out.push({
      id,
      at: meta.at,
      kind: meta.kind ?? "",
      label: meta.label ?? "Earlier pages",
      requests: meta.requests ?? [],
      pages: files.filter((file) => PAGE_NAME.test(file.name)).length,
      ...(meta.skipped?.length ? { skipped: meta.skipped } : {}),
      ...(manifest?.success ? { artboards: manifest.data.artboards.map((artboard) => artboard.id) } : {}),
    });
  }
  return out;
}

export type SnapshotOutcome = { status: "kept" | "unchanged"; id: string } | { status: "failed"; reason: string };

/** What a file is called inside the design, with "/", when it is one a snapshot keeps for the pages: not a dot-folder's, not comments.json, not a file kept as itself already. */
function keepableName(rel: string): boolean {
  if (rel === "" || rel === ".." || rel.startsWith("../") || path.isAbsolute(rel) || rel.endsWith(".tmp")) return false;
  const parts = rel.split("/");
  if (parts.some((part) => part.startsWith("."))) return false;
  // Compared without case: on macOS and Windows Comments.json or HOME.HTML is the same file as comments.json or home.html.
  const lower = rel.toLowerCase();
  return !(parts.length === 1 && (lower === MANIFEST_FILE || lower === TWEAKS_FILE || lower === TWEAKS_CSS || lower === COMMENTS_FILE || PAGE_NAME.test(lower)));
}

/**
 * The files inside the design folder that its pages use (stylesheets and what they import, scripts, images, fonts, media), at
 * any depth. What a page uses from outside the design (a shared systems/ folder) is not here: other designs use it too.
 * Those over SNAPSHOT_MAX_FILE_BYTES, or that no longer fit under `room`, are `skipped`.
 */
async function usedFiles(
  dir: string,
  contents: ReadonlyMap<string, Buffer>,
  room: number,
  also: readonly string[] = [],
): Promise<{ plan: { rel: string; abs: string; size: number }[]; skipped: string[] }> {
  const text = contents.get(MANIFEST_FILE);
  const parsed = text ? manifestSchema.safeParse(safeJson(text.toString("utf8"))) : null;
  if (!parsed?.success) return { plan: [], skipped: [] };
  const real = await realpath(dir);
  const found = new Map<string, { abs: string; size: number }>();
  // Files a restore is about to replace, used by the snapshot's pages if no longer by these: kept too, so Undo brings them back.
  for (const rel of also) {
    if (!keepableName(rel)) continue;
    const used = await resolveInside(real, real, rel).catch(() => null);
    if (!used || !within(real, used) || path.relative(real, used).split(path.sep).join("/") !== rel) continue;
    const info = await lstat(used).catch(() => null);
    if (info?.isFile()) found.set(rel, { abs: used, size: info.size });
  }
  for (const artboard of parsed.data.artboards) {
    const source = contents.get(artboard.file);
    if (source === undefined) continue;
    try {
      const file = await resolveInside(real, real, artboard.file);
      // Only the list of files the page uses; the rendering budget is for drawing a page.
      for (const used of (await inlineHtml(source.toString("utf8"), file, real, { collect: true })).files) {
        if (!within(real, used)) continue;
        const rel = path.relative(real, used).split(path.sep).join("/");
        if (found.has(rel) || !keepableName(rel)) continue;
        const info = await lstat(used).catch(() => null);
        if (info?.isFile()) found.set(rel, { abs: used, size: info.size });
      }
    } catch {
      // A page that can't be read or listed is kept as the page it is; its files are simply not found.
    }
  }
  if (found.size > MAX_USED_FILES) throw new SnapshotError("The pages use too many files to keep a snapshot.");
  const plan: { rel: string; abs: string; size: number }[] = [];
  const skipped: string[] = [];
  let left = room;
  for (const rel of [...found.keys()].sort()) {
    const { abs, size } = found.get(rel)!;
    if (size > SNAPSHOT_MAX_FILE_BYTES || size > left) skipped.push(rel);
    else {
      plan.push({ rel, abs, size });
      left -= size;
    }
  }
  return { plan, skipped: skipped.slice(0, 50) };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * Copies the design's design.json, pages and tweak files, and the files inside the design that its pages use, into a new
 * snapshot, unless they equal the newest one's (then that one stands for this moment too). A used file whose bytes equal the
 * newest snapshot's copy is a hard link to it where the disk allows, else a copy. Never throws: a snapshot that can't be taken
 * is reported, and what asked for it goes on.
 */
export function takeSnapshot(
  root: string,
  slug: string,
  kind: string,
  label: string,
  now: number,
  /** Files inside the design (with "/") to keep as well, whether or not the pages use them: what a restore will replace. */
  also: readonly string[] = [],
): Promise<SnapshotOutcome> {
  const dir = designDir(root, slug);
  return serialize(path.join(dir, "#snapshots"), async (): Promise<SnapshotOutcome> => {
    try {
      await assertInsideDesign(root, dir);
      const names = await currentFiles(dir);
      if (!names.includes(MANIFEST_FILE)) throw new SnapshotError("The design has no design.json.");
      let total = 0;
      const contents = new Map<string, Buffer>();
      for (const name of names) {
        const bytes = await readRegular(path.join(dir, name));
        total += bytes.length;
        if (total > SNAPSHOT_MAX_BYTES) throw new SnapshotError("The pages are too big to keep a snapshot.");
        contents.set(name, bytes);
      }
      const { plan, skipped } = await usedFiles(dir, contents, SNAPSHOT_MAX_BYTES - total, also);
      const folder = path.join(dir, SNAPSHOTS_DIR);
      await mkdirInside(root, folder);
      if (!(await lstat(folder)).isDirectory()) throw new SnapshotError("The snapshots folder is not a folder.");
      const ignore = path.join(folder, ".gitignore");
      if (!(await lstat(ignore).catch(() => null))) await writeFileAtomic(ignore, "*\n");
      await sweep(folder, now);

      const ids = await realIds(folder);
      const newest = ids.at(-1);
      if (newest && (await sameAs(path.join(folder, newest), newest, contents, plan, skipped))) return { status: "unchanged", id: newest };

      let id = idOf(now);
      for (let n = 2; ids.includes(id); n++) id = `${idOf(now)}-${n}`;
      const staging = path.join(folder, `.tmp-${randomBytes(4).toString("hex")}`);
      await mkdir(staging);
      try {
        for (const [name, bytes] of contents) await writeFile(path.join(staging, name), bytes, { flag: "wx" });
        for (const { rel, abs, size } of plan) {
          const bytes = await readRegular(abs, SNAPSHOT_MAX_FILE_BYTES);
          if (bytes.length !== size) throw new SnapshotError(`${rel} changed while the snapshot was taken.`);
          const to = heldPath(staging, rel);
          await mkdir(path.dirname(to), { recursive: true });
          // The newest snapshot's copy stands for a file that has not changed: one disk file for both.
          const before = newest ? heldPath(path.join(folder, newest), rel) : null;
          if (before && (await sameBytes(before, bytes)) && (await link(before, to).then(() => true, () => false))) continue;
          await writeFile(to, bytes, { flag: "wx" });
        }
        const meta: SnapshotMeta = { version: 1, at: now, kind, label, ...(skipped.length ? { skipped } : {}) };
        await writeFile(path.join(staging, META_FILE), `${JSON.stringify(meta, null, 2)}\n`, { flag: "wx" });
        await rename(staging, path.join(folder, id));
      } catch (error) {
        await rm(staging, { recursive: true, force: true });
        throw error;
      }
      await pruneSnapshots(folder, id);
      return { status: "kept", id };
    } catch (error) {
      return { status: "failed", reason: describe(error) };
    }
  });
}

/** Whether the file at `file` is a regular file holding exactly `bytes` (not through a link). */
async function sameBytes(file: string, bytes: Buffer): Promise<boolean> {
  try {
    const info = await lstat(file);
    return info.isFile() && info.size === bytes.length && (await readRegular(file, SNAPSHOT_MAX_FILE_BYTES)).equals(bytes);
  } catch {
    return false;
  }
}

/** Whether a snapshot holds exactly these files with these bytes, and left out the same too-large ones. */
async function sameAs(dir: string, id: string, contents: ReadonlyMap<string, Buffer>, plan: { rel: string; abs: string; size: number }[], skipped: string[]): Promise<boolean> {
  try {
    const held = await filesOf(dir);
    if (held.length !== contents.size) return false;
    for (const { name } of held) {
      const now = contents.get(name);
      if (!now || !(await readRegular(path.join(dir, name))).equals(now)) return false;
    }
    if (((await readMeta(dir, id)).skipped ?? []).join("\n") !== skipped.join("\n")) return false;
    const kept = await heldFiles(dir, false);
    if (kept.length !== plan.length || kept.some((file, n) => file.rel !== plan[n]!.rel || file.size !== plan[n]!.size)) return false;
    // One file at a time: a design with large images is never held whole in memory.
    for (const { rel, abs } of plan) if (!(await sameBytes(abs, await readRegular(heldPath(dir, rel), SNAPSHOT_MAX_FILE_BYTES)))) return false;
    return true;
  } catch {
    return false;
  }
}

/** Removes what a snapshot or restore that stopped halfway left in .snapshots/. */
async function sweep(folder: string, now: number): Promise<void> {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\.(?:tmp|restore)-/.test(entry.name)) continue;
    const info = await lstat(path.join(folder, entry.name)).catch(() => null);
    if (info && now - info.mtimeMs > LEFTOVER_MS) await rm(path.join(folder, entry.name), { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Keeps the newest SNAPSHOT_KEEP, and no more than SNAPSHOT_MAX_BYTES together; the oldest go first and `keep` always stays. A
 * file several snapshots share by a hard link takes room once, and goes only with the last snapshot that holds it.
 */
async function pruneSnapshots(folder: string, keep: string): Promise<void> {
  const ids = await realIds(folder);
  const held = new Map<string, { key: string; size: number }[]>();
  const users = new Map<string, number>();
  const sizes = new Map<string, number>();
  for (const id of ids) {
    const files = await footprint(path.join(folder, id)).catch(() => []);
    held.set(id, files);
    for (const file of new Set(files.map((one) => one.key))) users.set(file, (users.get(file) ?? 0) + 1);
    for (const file of files) sizes.set(file.key, file.size);
  }
  let total = [...users.keys()].reduce((sum, key) => sum + (sizes.get(key) ?? 0), 0);
  let count = ids.length;
  for (const id of ids) {
    if (count <= SNAPSHOT_KEEP && total <= SNAPSHOT_MAX_BYTES) return;
    if (id === keep) continue;
    await rm(path.join(folder, id), { recursive: true, force: true });
    for (const key of new Set(held.get(id)!.map((one) => one.key))) {
      const left = (users.get(key) ?? 1) - 1;
      users.set(key, left);
      if (left === 0) total -= sizes.get(key) ?? 0;
    }
    count--;
  }
}

/** Notes that a request is the one a snapshot came before, so History can tie the round to it. Best effort. */
export async function noteRequest(root: string, slug: string, id: string, request: string): Promise<void> {
  const dir = designDir(root, slug);
  await serialize(path.join(dir, "#snapshots"), async () => {
    try {
      const snapshot = await snapshotFolder(root, slug, id);
      const meta = await readMeta(snapshot, id);
      const requests = [...new Set([...(meta.requests ?? []), request])].slice(-50);
      await writeFileAtomic(path.join(snapshot, META_FILE), `${JSON.stringify({ ...meta, version: 1, requests }, null, 2)}\n`);
    } catch {
      // The round then has no snapshot to offer; nothing else depends on it.
    }
  });
}

/** What a snapshot holds, with the tweak files and the design.json read from it. */
async function readSnapshot(dir: string): Promise<{ files: Map<string, Buffer>; manifest: Manifest; used: Held[] }> {
  const files = new Map<string, Buffer>();
  let total = 0;
  for (const { name } of await filesOf(dir)) {
    if (name !== MANIFEST_FILE && name !== TWEAKS_FILE && name !== TWEAKS_CSS && !PAGE_NAME.test(name)) continue;
    const bytes = await readRegular(path.join(dir, name));
    total += bytes.length;
    if (total > SNAPSHOT_MAX_BYTES) throw new SnapshotError("That snapshot is too big to restore.");
    files.set(name, bytes);
  }
  const text = files.get(MANIFEST_FILE);
  if (!text) throw new SnapshotError("That snapshot has no design.json, so it can't be restored.");
  let manifest: Manifest;
  try {
    manifest = manifestSchema.parse(JSON.parse(text.toString("utf8")));
  } catch (error) {
    throw new SnapshotError(`That snapshot's design.json can't be read (${describe(error)}), so it can't be restored.`);
  }
  for (const artboard of manifest.artboards) if (!files.has(artboard.file)) throw new SnapshotError(`That snapshot is missing ${artboard.file}, so it can't be restored.`);
  // The kept files are listed, checked name by name against the folder's real entries, and copied one at a time by the restore.
  const used = await heldFiles(dir, true);
  for (const file of used) {
    if (!keepableName(file.rel) || files.has(file.rel)) throw new SnapshotError(`${file.rel} in that snapshot is not a file a design keeps, so it can't be restored.`);
    total += file.size;
    if (total > SNAPSHOT_MAX_BYTES) throw new SnapshotError("That snapshot is too big to restore.");
  }
  return { files, manifest, used };
}

function hashOf(text: string | Buffer): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

/**
 * The snapshot's copies of the files a page uses, as the inliner reads them: a reference the page makes to a kept file is read
 * from the snapshot, on demand and one file at a time; anything else resolves as it does for the live page.
 */
function keptFiles(root: string, slug: string, dir: string, held: ReadonlySet<string>) {
  const live = designDir(root, slug);
  const relOf = (file: string): string | null => {
    const rel = path.relative(live, file);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel.split(path.sep).join("/") : null;
  };
  return {
    relOf,
    provide: {
      has: (file: string) => {
        const rel = relOf(file);
        return rel !== null && held.has(rel);
      },
      read: (file: string) => readRegular(heldPath(dir, relOf(file)!), SNAPSHOT_MAX_FILE_BYTES),
    },
    /** The kept files among the files a page was found to use, sorted. */
    usedBy: (files: readonly string[]) => [...new Set(files.map(relOf).filter((rel): rel is string => rel !== null && held.has(rel)))].sort(),
  };
}

export async function snapshotView(root: string, slug: string, id: string): Promise<SnapshotView> {
  const dir = await snapshotFolder(root, slug, id);
  const meta = await readMeta(dir, id);
  const read = await manifestOf(slug, async () => (await readRegular(path.join(dir, MANIFEST_FILE), 2_000_000)).toString("utf8"));
  if (!read.manifest) throw new SnapshotError(read.error);
  const css = await readRegular(path.join(dir, TWEAKS_CSS)).catch(() => Buffer.alloc(0));
  const held = new Set((await heldFiles(dir, false)).map((file) => file.rel));
  const kept = keptFiles(root, slug, dir, held);
  // Each kept file is read once for all the pages that use it.
  const hashes = new Map<string, string>();
  const differ = new Map<string, boolean>();
  const hashOfKept = async (rel: string) => {
    if (!hashes.has(rel)) hashes.set(rel, await readRegular(heldPath(dir, rel), SNAPSHOT_MAX_FILE_BYTES).then(hashOf, () => "missing"));
    return hashes.get(rel)!;
  };
  const differsNow = async (rel: string) => {
    if (!differ.has(rel)) {
      // The live file as the page reaches it, never through a folder that leads out of the design.
      const live = await resolveInside(designDir(root, slug), designDir(root, slug), rel).catch(() => null);
      differ.set(rel, !live || !(await sameBytes(live, await readRegular(heldPath(dir, rel), SNAPSHOT_MAX_FILE_BYTES).catch(() => Buffer.alloc(0)))));
    }
    return differ.get(rel)!;
  };
  const filesDiffer: string[] = [];
  const artboards: ArtboardView[] = [];
  for (const artboard of read.manifest.artboards) {
    try {
      const source = await readPageSource(await pageIn(dir, artboard.file));
      let usedHash = "";
      if (held.size) {
        const found = await inlineHtml(source, path.join(designDir(root, slug), artboard.file), designRoot(root), { collect: true, provide: kept.provide }).catch(() => ({ files: [] as string[] }));
        const used = kept.usedBy(found.files);
        if (used.length) usedHash = hashOf((await Promise.all(used.map(async (rel) => `${rel}:${await hashOfKept(rel)}`))).join("|"));
        for (const rel of used) if (await differsNow(rel)) { filesDiffer.push(artboard.id); break; }
      }
      artboards.push({ ...artboard, html: null, error: null, version: hashOf(`${hashOf(source)}${hashOf(css)}${usedHash}`), source: hashOf(source) });
    } catch (error) {
      artboards.push({ ...artboard, html: null, error: (error as NodeJS.ErrnoException).code === "ENOENT" ? `${artboard.file} was not kept in this snapshot` : describe(error), version: "missing", source: "missing" });
    }
  }
  let values: TweakValues = {};
  try {
    const parsed = tweaksFileSchema.safeParse(JSON.parse((await readRegular(path.join(dir, TWEAKS_FILE), 1_000_000)).toString("utf8")));
    if (parsed.success) values = parsed.data.values;
  } catch {
    // No tweak values then.
  }
  return {
    id,
    at: meta.at,
    label: meta.label ?? "Earlier pages",
    manifest: read.manifest,
    artboards,
    tweakValues: prune(read.manifest.tweaks ?? [], values),
    ...(filesDiffer.length ? { filesDiffer } : {}),
  };
}

/** A page inside a snapshot folder, as a real path: a missing one is ENOENT, one that is a link or leads out is refused. */
async function pageIn(dir: string, file: string): Promise<string> {
  const real = await resolveInside(dir, dir, file);
  const info = await lstat(path.join(dir, file));
  if (!info.isFile()) throw new PathError(`${file} is not a regular file`);
  return real;
}

/**
 * One page of a snapshot with its local files inlined, as the canvas shows a page. The page is inlined as if it still sat in the
 * design's folder: the files the snapshot kept (its tweaks.css, stylesheets, scripts, images) are read from the snapshot, and any
 * other file (a design system outside the design, a file too large to keep, an older snapshot's) is the one the page uses now.
 */
export async function snapshotPage(root: string, slug: string, id: string, artboardId: string): Promise<ArtboardView> {
  const dir = await snapshotFolder(root, slug, id);
  const read = await manifestOf(slug, async () => (await readRegular(path.join(dir, MANIFEST_FILE), 2_000_000)).toString("utf8"));
  if (!read.manifest) throw new SnapshotError(read.error);
  const artboard = read.manifest.artboards.find((candidate) => candidate.id === artboardId);
  if (!artboard) throw new SnapshotError(`That snapshot has no artboard ${artboardId}.`);
  try {
    const source = await readPageSource(await pageIn(dir, artboard.file));
    const live = path.join(designDir(root, slug), artboard.file);
    const css = await readRegular(path.join(dir, TWEAKS_CSS)).catch(() => Buffer.alloc(0));
    const held = new Set((await heldFiles(dir, false)).map((file) => file.rel));
    const kept = keptFiles(root, slug, dir, held);
    const { html, files } = await inlineHtml(source, live, designRoot(root), { overrides: new Map([[path.join(path.dirname(live), TWEAKS_CSS), css]]), provide: kept.provide });
    // The same version dc.snapshot.design gives, so a page whose kept files differ is drawn again.
    const used = kept.usedBy(files);
    const usedHash = used.length ? hashOf((await Promise.all(used.map(async (rel) => `${rel}:${await readRegular(heldPath(dir, rel), SNAPSHOT_MAX_FILE_BYTES).then(hashOf, () => "missing")}`))).join("|")) : "";
    return { ...artboard, html, error: null, version: hashOf(`${hashOf(source)}${hashOf(css)}${usedHash}`), source: hashOf(source) };
  } catch (error) {
    if (error instanceof PageBudgetError) throw error;
    const message = (error as NodeJS.ErrnoException).code === "ENOENT" ? `${artboard.file} was not kept in this snapshot` : describe(error);
    return { ...artboard, html: null, error: message, version: "missing", source: "missing" };
  }
}

/**
 * Puts a snapshot's design.json, pages, tweak files and the files its pages use back. A file that exists now and the snapshot did not
 * keep (or left out as too large) stays as it is. The current pages are snapshotted first ("Before restoring"), the
 * whole snapshot is read and checked, and every new file is written beside its place before any is moved in, so a restore that
 * fails leaves the design as it was. Comments, and pages the snapshot never had, are left alone. Returns the ids of the restored
 * artboards.
 */
export function restoreSnapshot(
  root: string,
  slug: string,
  id: string,
  now: number,
  /** Called after each file is put in place; a test makes it throw to see a restore that stops halfway. */
  afterReplace?: (name: string) => void,
): Promise<{ artboards: string[]; before: string }> {
  const dir = designDir(root, slug);
  return withFileLock(root, path.join(dir, MANIFEST_FILE), async () => {
    await assertInsideDesign(root, dir);
    const source = await snapshotFolder(root, slug, id);
    const { files, manifest, used } = await readSnapshot(source);
    const current = await currentFiles(dir).catch(() => [] as string[]);
    // The pages as they are now, so the restore itself can be undone. Without that copy nothing is changed.
    // The kept files it will replace are kept too, even ones the pages no longer use: else Undo could not bring them back.
    const before = await takeSnapshot(
      root,
      slug,
      "restore",
      "Before restoring",
      now,
      used.map((file) => file.rel),
    );
    if (before.status === "failed") throw new SnapshotError(`The current pages could not be saved first (${before.reason}), so nothing was restored.`);
    const notKept = ((await readMeta(path.join(dir, SNAPSHOTS_DIR, before.id), before.id)).skipped ?? []).filter((rel) => used.some((file) => file.rel === rel));
    if (notKept.length) throw new SnapshotError(`${notKept.join(", ")} is too large to save first, so nothing was restored.`);

    const folder = path.join(dir, SNAPSHOTS_DIR);
    const staging = path.join(folder, `.restore-${randomBytes(4).toString("hex")}`);
    await mkdir(path.join(staging, "new"), { recursive: true });
    await mkdir(path.join(staging, "old"));
    const done: { name: string; hadOld: boolean }[] = [];
    const madeDirs: string[] = [];
    try {
      for (const [name, bytes] of files) await writeFile(path.join(staging, "new", name), bytes, { flag: "wx" });
      // The kept files one by one: never all in memory, and each folder they go to is checked to be a real folder in the design.
      for (const { rel } of used) {
        const parts = rel.split("/");
        await mkdir(path.dirname(path.join(staging, "new", ...parts)), { recursive: true });
        await mkdir(path.dirname(path.join(staging, "old", ...parts)), { recursive: true });
        await copyFile(heldPath(source, rel), path.join(staging, "new", ...parts), constants.COPYFILE_EXCL);
        let at = dir;
        for (const part of parts.slice(0, -1)) {
          at = path.join(at, part);
          const info = await lstat(at).catch(() => null);
          if (!info) {
            await mkdir(at);
            madeDirs.push(at);
          } else if (!info.isDirectory()) throw new SnapshotError(`${path.relative(dir, at)} is not a folder in the design now, so ${rel} can't be put back.`);
        }
        const target = await lstat(path.join(dir, ...parts)).catch(() => null);
        if (target?.isDirectory()) throw new SnapshotError(`${rel} is a folder in the design now, so the file can't be put back.`);
      }
      const staged = new Set([...files.keys(), ...used.map((file) => file.rel)]);
      // Tweak files the snapshot did not have are not part of how its pages looked.
      const gone = [TWEAKS_FILE, TWEAKS_CSS].filter((name) => !files.has(name) && current.includes(name));
      await fence();
      // Kept files first, the pages next, design.json last.
      const order = [...used.map((file) => file.rel), ...[...files.keys()].filter((name) => name !== MANIFEST_FILE), ...(files.has(MANIFEST_FILE) ? [MANIFEST_FILE] : [])];
      for (const name of [...order, ...gone]) {
        const target = path.join(dir, ...name.split("/"));
        const old = path.join(staging, "old", ...name.split("/"));
        const info = await lstat(target).catch(() => null);
        const replacing = staged.has(name);
        if (info) {
          // A hard link keeps the original in place until the new file replaces it in one rename; a link or anything else moves aside,
          // as does a file on a disk that has no hard links (FAT, exFAT): put back from there if what follows fails.
          if (replacing && info.isFile()) await link(target, old).catch(() => rename(target, old));
          else await rename(target, old);
        }
        done.push({ name, hadOld: info !== null });
        if (replacing) await rename(path.join(staging, "new", ...name.split("/")), target);
        afterReplace?.(name);
      }
    } catch (error) {
      // Back to what was there: every file already replaced or removed is put back from its original.
      for (const { name, hadOld } of done.reverse()) {
        const target = path.join(dir, ...name.split("/"));
        if (hadOld) await rename(path.join(staging, "old", ...name.split("/")), target).catch(() => {});
        else await rm(target, { force: true }).catch(() => {});
      }
      for (const folder of madeDirs.reverse()) await rmdir(folder).catch(() => {});
      throw new SnapshotError(`The pages could not be restored (${describe(error)}). They are as they were.`);
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => {});
    }
    return { artboards: manifest.artboards.map((artboard) => artboard.id), before: before.id };
  });
}

/** The snapshot to take before a request of this kind about `slug`: its label comes from the request's text. */
export async function snapshotBefore(root: string, slug: string, kind: string, text: string, now: number): Promise<SnapshotOutcome> {
  return takeSnapshot(root, slug, kind, snapshotLabel(kind, text), now);
}
