// Snapshots (T13): the design's pages as they were just before a request asked the agent to change them, kept in
// <slug>/.snapshots/<id>/ so the person can look at them and go back. Everything the editor names here (a snapshot id, a
// page) is checked against what is really in the folder, and nothing is read or written through a link.
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { link, lstat, mkdir, open, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { MANIFEST_FILE, type Manifest, manifestSchema, SNAPSHOTS_DIR } from "../shared/design";
import { sentComments } from "../shared/prompts";
import { type SnapshotInfo, snapshotMetaSchema, type SnapshotMeta } from "../shared/snapshots";
import { TWEAKS_CSS, TWEAKS_FILE, type TweakValues, tweaksFileSchema, prune } from "../shared/tweaks";
import type { SnapshotView } from "../shared/protocol";
import type { ArtboardView } from "../shared/views";
import { inlineHtml, MAX_ASSET_BYTES, PageBudgetError, readPageSource } from "./inline";
import { assertInsideDesign, designDir, designRoot, PathError, resolveInside } from "./paths";
import { fence, manifestOf, mkdirInside, serialize, withFileLock, writeFileAtomic } from "./store";

/** The newest snapshots kept of a design, and the most they may take together; the oldest go first. */
export const SNAPSHOT_KEEP = 20;
export const SNAPSHOT_MAX_BYTES = 50 * 1024 * 1024;
const META_FILE = "meta.json";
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

/** The snapshots of a design, newest first. */
export async function listSnapshots(root: string, slug: string): Promise<SnapshotInfo[]> {
  const folder = await snapshotsFolder(root, slug);
  if (!folder) return [];
  const out: SnapshotInfo[] = [];
  for (const id of (await realIds(folder)).reverse().slice(0, SNAPSHOT_KEEP * 2)) {
    const dir = path.join(folder, id);
    const meta = await readMeta(dir, id);
    const files = await filesOf(dir).catch(() => []);
    out.push({ id, at: meta.at, kind: meta.kind ?? "", label: meta.label ?? "Earlier pages", requests: meta.requests ?? [], pages: files.filter((file) => PAGE_NAME.test(file.name)).length });
  }
  return out;
}

export type SnapshotOutcome = { status: "kept" | "unchanged"; id: string } | { status: "failed"; reason: string };

/**
 * Copies the design's design.json, pages and tweak files into a new snapshot, unless they equal the newest one's (then that
 * one stands for this moment too). Never throws: a snapshot that can't be taken is reported, and what asked for it goes on.
 */
export function takeSnapshot(root: string, slug: string, kind: string, label: string, now: number): Promise<SnapshotOutcome> {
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
      const folder = path.join(dir, SNAPSHOTS_DIR);
      await mkdirInside(root, folder);
      if (!(await lstat(folder)).isDirectory()) throw new SnapshotError("The snapshots folder is not a folder.");
      const ignore = path.join(folder, ".gitignore");
      if (!(await lstat(ignore).catch(() => null))) await writeFileAtomic(ignore, "*\n");
      await sweep(folder, now);

      const ids = await realIds(folder);
      const newest = ids.at(-1);
      if (newest && (await sameAs(path.join(folder, newest), contents))) return { status: "unchanged", id: newest };

      let id = idOf(now);
      for (let n = 2; ids.includes(id); n++) id = `${idOf(now)}-${n}`;
      const staging = path.join(folder, `.tmp-${randomBytes(4).toString("hex")}`);
      await mkdir(staging);
      try {
        for (const [name, bytes] of contents) await writeFile(path.join(staging, name), bytes, { flag: "wx" });
        const meta: SnapshotMeta = { version: 1, at: now, kind, label };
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

/** Whether a snapshot holds exactly these files with these bytes. */
async function sameAs(dir: string, contents: ReadonlyMap<string, Buffer>): Promise<boolean> {
  try {
    const held = await filesOf(dir);
    if (held.length !== contents.size) return false;
    for (const { name } of held) {
      const now = contents.get(name);
      if (!now || !(await readRegular(path.join(dir, name))).equals(now)) return false;
    }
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

/** Keeps the newest SNAPSHOT_KEEP, and no more than SNAPSHOT_MAX_BYTES together; the oldest go first and `keep` always stays. */
async function pruneSnapshots(folder: string, keep: string): Promise<void> {
  const ids = await realIds(folder);
  const sizes = new Map<string, number>();
  for (const id of ids) sizes.set(id, (await filesOf(path.join(folder, id)).catch(() => [])).reduce((sum, file) => sum + file.size, 0));
  let total = [...sizes.values()].reduce((sum, size) => sum + size, 0);
  let count = ids.length;
  for (const id of ids) {
    if (count <= SNAPSHOT_KEEP && total <= SNAPSHOT_MAX_BYTES) return;
    if (id === keep) continue;
    await rm(path.join(folder, id), { recursive: true, force: true });
    total -= sizes.get(id) ?? 0;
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
async function readSnapshot(dir: string): Promise<{ files: Map<string, Buffer>; manifest: Manifest }> {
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
  return { files, manifest };
}

function hashOf(text: string | Buffer): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

export async function snapshotView(root: string, slug: string, id: string): Promise<SnapshotView> {
  const dir = await snapshotFolder(root, slug, id);
  const meta = await readMeta(dir, id);
  const read = await manifestOf(slug, async () => (await readRegular(path.join(dir, MANIFEST_FILE), 2_000_000)).toString("utf8"));
  if (!read.manifest) throw new SnapshotError(read.error);
  const css = await readRegular(path.join(dir, TWEAKS_CSS)).catch(() => Buffer.alloc(0));
  const artboards: ArtboardView[] = [];
  for (const artboard of read.manifest.artboards) {
    try {
      const source = await readPageSource(await pageIn(dir, artboard.file));
      artboards.push({ ...artboard, html: null, error: null, version: hashOf(`${hashOf(source)}${hashOf(css)}`), source: hashOf(source) });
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
  return { id, at: meta.at, label: meta.label ?? "Earlier pages", manifest: read.manifest, artboards, tweakValues: prune(read.manifest.tweaks ?? [], values) };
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
 * design's folder, so the files it shares (a stylesheet, an image, a design system) are the ones it uses now; its own tweaks.css is the
 * snapshot's.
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
    const { html } = await inlineHtml(source, live, designRoot(root), { overrides: new Map([[path.join(path.dirname(live), TWEAKS_CSS), css]]) });
    return { ...artboard, html, error: null, version: hashOf(`${hashOf(source)}${hashOf(css)}`), source: hashOf(source) };
  } catch (error) {
    if (error instanceof PageBudgetError) throw error;
    const message = (error as NodeJS.ErrnoException).code === "ENOENT" ? `${artboard.file} was not kept in this snapshot` : describe(error);
    return { ...artboard, html: null, error: message, version: "missing", source: "missing" };
  }
}

/**
 * Puts a snapshot's design.json, pages and tweak files back. The current pages are snapshotted first ("Before restoring"), the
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
    const { files, manifest } = await readSnapshot(source);
    const current = await currentFiles(dir).catch(() => [] as string[]);
    // The pages as they are now, so the restore itself can be undone. Without that copy nothing is changed.
    const before = await takeSnapshot(root, slug, "restore", "Before restoring", now);
    if (before.status === "failed") throw new SnapshotError(`The current pages could not be saved first (${before.reason}), so nothing was restored.`);

    const folder = path.join(dir, SNAPSHOTS_DIR);
    const staging = path.join(folder, `.restore-${randomBytes(4).toString("hex")}`);
    await mkdir(path.join(staging, "new"), { recursive: true });
    await mkdir(path.join(staging, "old"));
    const done: { name: string; hadOld: boolean }[] = [];
    try {
      for (const [name, bytes] of files) await writeFile(path.join(staging, "new", name), bytes, { flag: "wx" });
      // Tweak files the snapshot did not have are not part of how its pages looked.
      const gone = [TWEAKS_FILE, TWEAKS_CSS].filter((name) => !files.has(name) && current.includes(name));
      await fence();
      const order = [...[...files.keys()].filter((name) => name !== MANIFEST_FILE), ...(files.has(MANIFEST_FILE) ? [MANIFEST_FILE] : [])];
      for (const name of [...order, ...gone]) {
        const target = path.join(dir, name);
        const old = path.join(staging, "old", name);
        const info = await lstat(target).catch(() => null);
        const replacing = files.has(name);
        if (info) {
          // A hard link keeps the original in place until the new file replaces it in one rename; a link or anything else moves aside,
          // as does a file on a disk that has no hard links (FAT, exFAT): put back from there if what follows fails.
          if (replacing && info.isFile()) await link(target, old).catch(() => rename(target, old));
          else await rename(target, old);
        }
        done.push({ name, hadOld: info !== null });
        if (replacing) await rename(path.join(staging, "new", name), target);
        afterReplace?.(name);
      }
    } catch (error) {
      // Back to what was there: every file already replaced or removed is put back from its original.
      for (const { name, hadOld } of done.reverse()) {
        const target = path.join(dir, name);
        if (hadOld) await rename(path.join(staging, "old", name), target).catch(() => {});
        else await rm(target, { force: true }).catch(() => {});
      }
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
