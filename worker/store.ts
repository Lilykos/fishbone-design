// Ported from paseo-design-canvas 0.4.1 (MIT, © 2026 961853266hyt).
import { randomBytes, createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { link, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, rmdir, stat, utimes, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { z } from "../vendor/zod.js";
import {
  CANVAS_ENTRY,
  CANVAS_FILE,
  CLI_FILE,
  canvasFileSchema,
  caseClash,
  COMMENTS_FILE,
  type Anchor,
  type Artboard,
  type Comment,
  type CommentsFile,
  type CommentStatus,
  commentsFileSchema,
  EMPTY_COMMENTS,
  isOpen,
  MANIFEST_FILE,
  type Manifest,
  artboardSchema,
  manifestSchema,
  type MoveStyle,
  README_FILE,
  BRIEFS_DIR,
  COMMENTS_DIR,
  MAX_ARTBOARDS,
  COMMENT_IMAGE_LIMIT,
  COMMENT_IMAGE_MAX_BYTES,
  COMMENT_IMAGE_NAME,
  REQUESTS_DIR,
  slugSchema,
  SNAPSHOTS_DIR,
  type TextTarget,
  THREAD_LIMIT,
  TRASH_DIR,
} from "../shared/design";
import {
  prune,
  renderTweaksCss,
  type Tweak,
  TWEAKS_CSS,
  TWEAKS_FILE,
  type TweakValues,
  tweaksFileSchema,
  usesVariable,
} from "../shared/tweaks";
import type { ArtboardView, DesignSummary, DesignView, StorageError } from "../shared/views";
import { DESIGN_GUIDE, GUIDE_START, LEGACY_GUIDE_STARTS } from "./guide";
import { sentComments } from "../shared/prompts";
import { findByDcId, replaceText, setInlineStyle } from "./html-patch";
import { inlineHtml, PageBudgetError, readPageSource } from "./inline";
import { buildExportHtml, type ExportBoard } from "./export-html";
import { safeFileName } from "../shared/file-names";
import { assertInsideDesign, designDir, designRoot, PathError, resolveInside, within } from "./paths";
import { checkImageBytes, ImageProblem, sniffImage, type ImageType } from "./sniff";
import { readZip, writeZip, type ZipEntry } from "./zip";

/** A design folder holds a few dozen files; this bounds a runaway one. */
export const MAX_VERSIONED_FILES = 2000;

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

/** JSON.parse, with the file named in its error ("<slug>/comments.json is not valid JSON: …"). */
function parseJson(text: string, name: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${name} is not valid JSON: ${describe(error)}`);
  }
}

function formatZodError(error: { issues: ReadonlyArray<{ path: PropertyKey[]; message: string }> }): string {
  return error.issues
    .map((issue) => (issue.path.length ? `${issue.path.map(String).join(".")}: ${issue.message}` : issue.message))
    .join("; ");
}

/** Writes through a temporary file, so a reader never sees half a file. */
export async function writeFileAtomic(file: string, text: string): Promise<void> {
  const temporary = `${file}.${process.pid}-${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, text, "utf8");
  try {
    // Inside a locked change, only while the lock is still this change's own (see fence).
    await fence();
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** <canvas>/<slug>[/<name>], once assertInsideDesign has found it inside the canvas folder. */
async function inDesign(root: string, slug: string, name?: string): Promise<string> {
  const target = name ? path.join(designDir(root, slug), name) : designDir(root, slug);
  await assertInsideDesign(root, target);
  return target;
}

/** A file directly in the canvas folder, once it is known not to lead out. */
async function inCanvas(root: string, name: string): Promise<string> {
  const target = path.join(designRoot(root), name);
  await assertInsideDesign(root, target);
  return target;
}

/** The workspace root must be a folder before the canvas folder is made in it (#71). A link to a folder is fine. */
async function assertWorkspaceFolder(root: string): Promise<void> {
  const info = await stat(root).catch(() => null);
  if (!info?.isDirectory()) throw new PathError(`${root} is not a folder`);
}

/**
 * Makes `dir` and any missing folder above it, but only inside the canvas folder: each folder is checked
 * before anything is made in it, so nothing is ever created through a link that leads out (review N5).
 */
export async function mkdirInside(root: string, dir: string): Promise<void> {
  await assertInsideDesign(root, dir);
  const missing: string[] = [];
  for (let at = path.resolve(dir); !(await exists(at)); at = path.dirname(at)) {
    missing.unshift(at);
    if (path.dirname(at) === at) break;
  }
  for (const folder of missing) {
    // The canvas folder itself sits in the workspace root, which is outside it, so there only the root has to be a folder.
    if (path.dirname(folder) === path.resolve(root)) await assertWorkspaceFolder(root);
    else await assertInsideDesign(root, path.dirname(folder));
    await mkdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    await assertInsideDesign(root, folder);
  }
  await assertInsideDesign(root, dir);
}

const locks = new Map<string, Promise<unknown>>();

/** Runs `task` after every earlier task on the same key, in this process. */
export function serialize<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) ?? Promise.resolve();
  const next = previous.then(task, task);
  locks.set(key, next);
  const release = () => {
    if (locks.get(key) === next) locks.delete(key);
  };
  next.then(release, release);
  return next;
}

// ---- Locks shared with the agents' CLI ---------------------------------------------------------
// The worker and every run of the CLI (.canvas/dc.mjs, built from this file) change the same
// comments.json, design.json and canvas.design.json. Each change takes a lock file in
// <canvas>/.canvas/locks/ first, so two read-modify-writes never interleave and lose each other.
//
// A lock is a lease (review N3). Its holder renews it (the lock file's time) while it works, so a live
// holder, however slow, is never taken over. It is taken over only when its process is gone, or when
// it has not been renewed for leaseMs: its holder is stopped (a machine asleep, a process paused) or the
// process number now belongs to someone else. A holder that lost its lock that way can't commit: every
// write made while holding one checks, just before it replaces the file, that the lock is still its
// own, and the change is then run again under a new lock, on the file as it is now.

/** How long an unrenewed lock lasts, how often a holder renews it, and how long a change waits for one. Tests shorten them. */
export const lockTiming = { leaseMs: 30_000, renewMs: 1_000, waitMs: 120_000 };
const LOCK_RETRY_MS = 10;
const LOCK_ATTEMPTS = 3;

function lockPathFor(root: string, file: string): string {
  const base = designRoot(root);
  return path.join(base, ".canvas", "locks", `${path.relative(base, file).split(path.sep).join("__")}.lock`);
}

function alive(pid: unknown): boolean {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Whether the lock may be taken over: its process is gone, or it went unrenewed for a whole lease. `text` is what it said. */
async function stale(lock: string, text: string): Promise<boolean> {
  const info = await stat(lock).catch(() => null);
  if (info === null) return false;
  if (Date.now() - info.mtimeMs > lockTiming.leaseMs) return true;
  try {
    const { pid, host } = JSON.parse(text) as { pid?: unknown; host?: unknown };
    // A process number only says something on the machine that wrote it.
    return (host === undefined || host === hostname()) && !alive(pid);
  } catch {
    // Being written right now, or garbage: only its age counts.
    return false;
  }
}

/** Thrown inside a change whose lock was taken over; the change runs again under a new lock. */
class LostLock extends Error {}

interface Lease {
  lock: string;
  mine: string;
}

const held = new AsyncLocalStorage<Lease>();

/**
 * Refuses to go on when the lock this change runs under is no longer its own. writeFileAtomic calls it
 * just before replacing a file; other commits (a folder moved to the trash) call it themselves.
 */
export async function fence(): Promise<void> {
  const lease = held.getStore();
  if (lease && (await readFile(lease.lock, "utf8").catch(() => null)) !== lease.mine) throw new LostLock("The lock was taken over.");
}

async function acquire(root: string, lock: string): Promise<string> {
  await mkdirInside(root, path.dirname(lock));
  const mine = JSON.stringify({ pid: process.pid, host: hostname(), at: Date.now(), id: randomBytes(4).toString("hex") });
  const end = Date.now() + lockTiming.waitMs;
  for (;;) {
    try {
      await writeFile(lock, mine, { flag: "wx" });
      return mine;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const text = await readFile(lock, "utf8").catch(() => null);
    if (text !== null && (await stale(lock, text))) {
      // Moved aside rather than deleted, so a lock someone else just took over is put back. Should two
      // take over at once anyway, the fence keeps the one that lost from writing.
      const aside = `${lock}.${randomBytes(4).toString("hex")}.stale`;
      if (await rename(lock, aside).then(() => true, () => false)) {
        const moved = await readFile(aside, "utf8").catch(() => text);
        if (moved !== text) await link(aside, lock).catch(() => {});
        await rm(aside, { force: true });
      }
      continue;
    }
    if (Date.now() > end) throw new Error("The design's files are busy: another change has held them for a long time. Try again in a moment.");
    await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS + Math.random() * LOCK_RETRY_MS));
  }
}

/**
 * Runs `task` holding the lock on `file` that the worker and the CLI share, after earlier tasks on it in
 * this process. The lease is renewed while `task` runs; a task whose lock was taken over runs again.
 */
export function withFileLock<T>(root: string, file: string, task: () => Promise<T>): Promise<T> {
  return serialize(file, async () => {
    const lock = lockPathFor(root, file);
    for (let attempt = 1; ; attempt++) {
      const mine = await acquire(root, lock);
      const renew = setInterval(() => {
        const now = new Date();
        void utimes(lock, now, now).catch(() => {});
      }, lockTiming.renewMs);
      renew.unref?.();
      try {
        return await held.run({ lock, mine }, task);
      } catch (error) {
        if (!(error instanceof LostLock) || attempt >= LOCK_ATTEMPTS) throw error;
      } finally {
        clearInterval(renew);
        if ((await readFile(lock, "utf8").catch(() => null)) === mine) await rm(lock, { force: true });
      }
    }
  });
}

/** A workspace uses the canvas when design/ has the Orca entry or Paseo's marker. */
export async function isInitialized(root: string): Promise<boolean> {
  for (const name of [CANVAS_ENTRY, CANVAS_FILE]) {
    try {
      if ((await stat(await inCanvas(root, name))).isFile()) return true;
    } catch {
      // Try the next one.
    }
  }
  return false;
}

/**
 * Creates design/canvas.design.json (the file that opens the canvas) and the agents' guide when
 * missing, and installs the CLI from `cli` (see refreshGuide). Returns whether it created the entry.
 * Paseo's canvas.json is never written.
 */
export async function initCanvas(root: string, cli?: string): Promise<boolean> {
  const dir = designRoot(root);
  await mkdirInside(root, dir);
  await refreshGuide(root, cli);
  const marker = path.join(dir, CANVAS_ENTRY);
  try {
    await stat(marker);
    return false;
  } catch (error) {
    if (!isMissing(error)) throw error;
    await writeFileAtomic(marker, `${JSON.stringify({ version: 1, id: randomBytes(8).toString("hex") }, null, 2)}\n`);
    return true;
  }
}

/** The canvas entry's text, or null when the workspace has none. */
export async function readCanvasEntry(root: string): Promise<string | null> {
  try {
    return await readFile(await inCanvas(root, CANVAS_ENTRY), "utf8");
  } catch {
    return null;
  }
}

async function readOrNull(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if (!isMissing(error)) throw error;
    return null;
  }
}

export async function writeIfChanged(file: string, text: string): Promise<void> {
  if ((await readOrNull(file)) === text) return;
  await writeFileAtomic(file, text);
}

/**
 * Keeps design/.canvas/ current (the agents' guide, and the CLI when `cli` is given) and writes design/README.md
 * when it is missing or an older copy of this guide. Orca: a README the user wrote, or Paseo's guide, stays,
 * because agents are pointed at .canvas/GUIDE.md.
 *
 * `cli` is the path of the plugin's own bundle, passed in by the worker (worker/cli-asset.ts). The CLI never
 * passes one: this file is bundled into the CLI too, and a path worked out there would point into the workspace,
 * where anyone can plant a file that the next run copied over the CLI (T02).
 */
export async function refreshGuide(root: string, cli?: string): Promise<void> {
  const base = designRoot(root);
  await mkdirInside(root, base);
  const canvas = path.join(base, ".canvas");
  await mkdirInside(root, canvas);
  const guide = DESIGN_GUIDE(path.basename(base));
  await writeIfChanged(path.join(canvas, "GUIDE.md"), guide);
  // Generated files stay out of git status: the CLI bundle is rewritten on every plugin update. A .gitignore
  // the person edited is left as it is; only a missing one is written.
  const ignore = path.join(canvas, ".gitignore");
  if ((await readOrNull(ignore)) === null) await writeFileAtomic(ignore, "*\n");
  const bundle = cli ? await readOrNull(cli) : null;
  if (bundle) await writeIfChanged(path.join(base, CLI_FILE), bundle);
  const readme = path.join(base, README_FILE);
  const current = await readOrNull(readme);
  const isOrcaGuide = current !== null && [GUIDE_START, ...LEGACY_GUIDE_STARTS].some((start) => current.startsWith(start));
  if (current === guide || (current !== null && !isOrcaGuide)) return;
  await writeFileAtomic(readme, guide);
}

export type ManifestRead = { manifest: Manifest; error: null } | { manifest: null; error: string };

export function readManifest(root: string, slug: string): Promise<ManifestRead> {
  return manifestOf(slug, async () => readFile(await inDesign(root, slug, MANIFEST_FILE), "utf8"));
}

/** design.json as `load` gives it: its manifest, or what is wrong with it. */
export async function manifestOf(slug: string, load: () => Promise<string>): Promise<ManifestRead> {
  let text: string;
  try {
    text = await load();
  } catch (error) {
    return { manifest: null, error: isMissing(error) ? `${slug}/${MANIFEST_FILE} is missing` : describe(error) };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    return { manifest: null, error: `${slug}/${MANIFEST_FILE} is not valid JSON: ${describe(error)}` };
  }
  const parsed = manifestSchema.safeParse(json);
  if (!parsed.success) return { manifest: null, error: `${slug}/${MANIFEST_FILE}: ${formatZodError(parsed.error)}` };
  return { manifest: parsed.data, error: null };
}

export async function writeManifest(root: string, slug: string, manifest: Manifest): Promise<void> {
  const checked = manifestSchema.parse(manifest);
  await writeFileAtomic(await inDesign(root, slug, MANIFEST_FILE), `${JSON.stringify(checked, null, 2)}\n`);
}

/** The design folders: every direct child of design/ that has a design.json. */
export async function listSlugs(root: string): Promise<string[]> {
  // The canvas folder is looked up once: a lookup reads the folder, and one per design made a listing quadratic (#88).
  const folder = designRoot(root);
  let entries;
  try {
    await assertInsideDesign(root, folder);
    entries = await readdir(folder, { withFileTypes: true });
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  const slugs: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !slugSchema.safeParse(entry.name).success) continue;
    try {
      await stat(path.join(folder, entry.name, MANIFEST_FILE));
      slugs.push(entry.name);
    } catch {
      // A folder without design.json is not a design, e.g. systems/.
    }
  }
  return slugs.sort();
}

export function readComments(root: string, slug: string): Promise<CommentsFile> {
  return commentsOf(slug, async () => readFile(await inDesign(root, slug, COMMENTS_FILE), "utf8"));
}

export async function commentsOf(slug: string, load: () => Promise<string>): Promise<CommentsFile> {
  let text: string;
  try {
    text = await load();
  } catch (error) {
    if (isMissing(error)) return EMPTY_COMMENTS;
    throw error;
  }
  const parsed = commentsFileSchema.safeParse(parseJson(text, `${slug}/${COMMENTS_FILE}`));
  if (!parsed.success) throw new Error(`${slug}/${COMMENTS_FILE}: ${formatZodError(parsed.error)}`);
  return parsed.data;
}

/**
 * What a change to comments.json gives back. `undo` runs when the file could not be written (files the change already put
 * in place are taken out again); `after` runs once it was (files the change no longer needs are removed).
 */
interface CommentsChange<T> {
  file: CommentsFile;
  result: T;
  undo?: () => Promise<void>;
  after?: () => Promise<void>;
}

/** Reads, changes and writes comments.json, one change at a time per design. */
export function updateComments<T>(
  root: string,
  slug: string,
  change: (file: CommentsFile) => CommentsChange<T> | Promise<CommentsChange<T>>,
): Promise<T> {
  const dir = designDir(root, slug);
  return withFileLock(root, path.join(dir, COMMENTS_FILE), async () => {
    try {
      await stat(path.join(dir, MANIFEST_FILE));
    } catch (error) {
      throw isMissing(error) ? new Error("That design no longer exists.") : error;
    }
    const { file, result, undo, after } = await change(await readComments(root, slug));
    try {
      await writeFileAtomic(await inDesign(root, slug, COMMENTS_FILE), `${JSON.stringify(commentsFileSchema.parse(file), null, 2)}\n`);
    } catch (error) {
      await undo?.().catch(() => {});
      throw error;
    }
    await after?.().catch(() => {});
    return result;
  });
}

function newCommentId(): string {
  return `c-${randomBytes(6).toString("hex")}`;
}

/** An image that passed the worker's checks, ready to be written (worker/sniff.ts checkImage). */
export interface NewImage {
  bytes: Buffer;
  type: ImageType;
}

/**
 * The change that gives a comment its images: `add` are written under .comments/ with names chosen here
 * (<comment id>-<n>.<ext>), `remove` must be images the comment has. At most COMMENT_IMAGE_LIMIT stay. The files of `remove`
 * go once comments.json is written; the new ones go again if it cannot be.
 */
async function changeImages(
  root: string,
  slug: string,
  comment: Comment,
  add: readonly NewImage[],
  remove: readonly string[],
): Promise<{ images: string[]; undo: () => Promise<void>; after: () => Promise<void> }> {
  const have = comment.images ?? [];
  const gone = new Set(remove);
  const unknown = [...gone].find((name) => !have.includes(name));
  if (unknown !== undefined) throw new Error("That image is not on this comment.");
  const kept = have.filter((name) => !gone.has(name));
  if (kept.length + add.length > COMMENT_IMAGE_LIMIT) throw new Error(`A comment can have ${COMMENT_IMAGE_LIMIT} images at most.`);
  for (const image of add) checkImageBytes(image.bytes, COMMENT_IMAGE_MAX_BYTES);
  const folder = await inDesign(root, slug, COMMENTS_DIR);
  const written: string[] = [];
  const undo = async () => {
    for (const file of written) await rm(file, { force: true });
  };
  if (add.length) {
    await mkdirInside(root, folder);
    const present = await readdir(folder).catch(() => [] as string[]);
    const taken = (n: number) => [...present, ...kept, ...written.map((file) => path.basename(file))].some((name) => name.startsWith(`${comment.id}-${n}.`));
    try {
      for (const image of add) {
        let n = 1;
        while (taken(n)) n++;
        const file = await inDesign(root, slug, path.join(COMMENTS_DIR, `${comment.id}-${n}.${image.type}`));
        await writeFile(file, image.bytes, { flag: "wx" });
        written.push(file);
      }
    } catch (error) {
      await undo();
      throw error;
    }
  }
  const images = [...kept, ...written.map((file) => path.basename(file))];
  const after = () => removeImages(root, slug, comment.id, gone);
  return { images, undo, after };
}

/**
 * Removes a comment's picture files. Only names of the comment's own (<comment id>-<n>.<ext>) are touched: a comments.json
 * edited by hand that lists another comment's picture does not take that picture away when this comment goes.
 */
async function removeImages(root: string, slug: string, id: string, names: Iterable<string>): Promise<void> {
  for (const name of names) {
    if (COMMENT_IMAGE_NAME.exec(name)?.[1] !== id) continue;
    await rm(await inDesign(root, slug, path.join(COMMENTS_DIR, name)), { force: true });
  }
}

export function addComment(root: string, slug: string, body: string, anchor: Anchor, now: number, images: readonly NewImage[] = []): Promise<Comment> {
  return updateComments(root, slug, async (file) => {
    // Numbers only go up, also past deleted comments, so a request's pin number never names a later comment (review N4).
    const number = Math.max(file.nextNumber, ...file.comments.map((existing) => existing.number + 1));
    const comment: Comment = { id: newCommentId(), number, body, anchor, status: "pending", createdAt: now };
    const attached = images.length ? await changeImages(root, slug, comment, images, []) : null;
    if (attached) comment.images = attached.images;
    return {
      file: { ...file, nextNumber: number + 1, comments: [...file.comments, comment] },
      result: comment,
      ...(attached ? { undo: attached.undo } : {}),
    };
  });
}

function replaceComment(
  file: CommentsFile,
  id: string,
  change: (comment: Comment) => Comment,
): { file: CommentsFile; result: Comment } {
  const index = file.comments.findIndex((comment) => comment.id === id);
  const current = file.comments[index];
  if (!current) throw new Error("That comment no longer exists.");
  const updated = change(current);
  const comments = [...file.comments];
  comments[index] = updated;
  return { file: { ...file, comments }, result: updated };
}

export function editComment(
  root: string,
  slug: string,
  id: string,
  edit: { body?: string; status?: CommentStatus; addImages?: readonly NewImage[]; removeImages?: readonly string[] },
  now: number,
): Promise<Comment> {
  return updateComments(root, slug, async (file) => {
    const current = file.comments.find((comment) => comment.id === id);
    if (!current) throw new Error("That comment no longer exists.");
    const changeOfImages = edit.addImages?.length || edit.removeImages?.length;
    // A resolved comment is the agent's record: its pictures are not changed (reopen it first).
    if (changeOfImages && current.status === "resolved") throw new Error("A resolved comment's images can't be changed. Reopen it first.");
    const attached = changeOfImages ? await changeImages(root, slug, current, edit.addImages ?? [], edit.removeImages ?? []) : null;
    const changed = replaceComment(file, id, (comment) => {
      const next: Comment = { ...comment };
      if (attached) {
        if (attached.images.length) next.images = attached.images;
        else delete next.images;
      }
      if (edit.body !== undefined) next.body = edit.body;
      if (edit.status !== undefined && edit.status !== comment.status) {
        next.status = edit.status;
        if (edit.status === "resolved") next.resolvedAt = now;
        else {
          delete next.resolvedAt;
          delete next.resolution;
        }
        if (edit.status === "pending") delete next.sentAt;
      }
      return next;
    });
    return { ...changed, ...(attached ? { undo: attached.undo, after: attached.after } : {}) };
  });
}

/**
 * Sends a resolved comment back to the agent: it is not sent again, keeps its number, pin and anchor, and what was said
 * so far moves into `thread` (the agent's note, then the person's reply). Only the newest THREAD_LIMIT entries are kept.
 */
export function reopenComment(root: string, slug: string, id: string, reply: string | undefined, now: number): Promise<Comment> {
  return updateComments(root, slug, (file) =>
    replaceComment(file, id, (comment) => {
      if (comment.status !== "resolved") throw new Error("Only a resolved comment can be reopened.");
      const thread = [
        ...(comment.thread ?? []),
        ...(comment.resolution ? [{ by: "agent" as const, text: comment.resolution, at: comment.resolvedAt ?? now }] : []),
        ...(reply ? [{ by: "you" as const, text: reply, at: now }] : []),
      ].slice(-THREAD_LIMIT);
      const { resolution: _resolution, resolvedAt: _resolvedAt, sentAt: _sentAt, ...rest } = comment;
      return { ...rest, status: "pending", ...(thread.length ? { thread } : {}) };
    }),
  );
}

const MIME: Record<ImageType, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

/** A comment's image as stored, for showing. The name is checked, the path stays inside the design, and the bytes must still be an image. */
export async function readCommentImage(root: string, slug: string, name: string): Promise<{ bytes: Buffer; type: string }> {
  if (!COMMENT_IMAGE_NAME.test(name)) throw new PathError(`${name} is not a comment image`);
  const file = await inDesign(root, slug, path.join(COMMENTS_DIR, name));
  const info = await lstat(file).catch(() => null);
  if (!info?.isFile()) throw new ImageProblem("That image is no longer there.");
  if (info.size > COMMENT_IMAGE_MAX_BYTES) throw new ImageProblem("That image is over 5 MB.");
  const bytes = await readFile(file);
  const type = sniffImage(bytes);
  if (!type) throw new ImageProblem("That file is not an image.");
  return { bytes, type: MIME[type] };
}

export function deleteComment(root: string, slug: string, id: string): Promise<void> {
  return updateComments(root, slug, (file) => {
    const found = file.comments.find((comment) => comment.id === id);
    if (!found) throw new Error("That comment no longer exists.");
    return {
      file: { ...file, comments: file.comments.filter((comment) => comment.id !== id) },
      result: undefined,
      // Its pictures go with it.
      after: () => removeImages(root, slug, found.id, found.images ?? []),
    };
  });
}

export function markSent(root: string, slug: string, ids: readonly string[], now: number): Promise<void> {
  const wanted = new Set(ids);
  return updateComments(root, slug, (file) => ({
    file: {
      ...file,
      comments: file.comments.map((comment) =>
        wanted.has(comment.id) && comment.status === "pending" ? { ...comment, status: "sent" as const, sentAt: now } : comment,
      ),
    },
    result: undefined,
  }));
}

// ---- Which comment a request sent -------------------------------------------------------------
// A comments request names each comment by its id in the resolve command it gives the agent, so it
// resolves exactly what it carried (review N4). Next to it in .requests/ it also keeps the pin number to
// id of each comment it sent (<request>.ids.json, read from the prompt itself), for an agent that
// resolves by number anyway and for requests from older versions, which named pins by number.

const SENT_IDS_SUFFIX = ".ids.json";

/** The record kept beside a request file (`requestFile` is its path) of the comment ids it sent. */
export function sentIdsFile(requestFile: string): string {
  return requestFile.replace(/\.md$/, SENT_IDS_SUFFIX);
}

/**
 * Records the comments a comments request carries, as its prompt names them (see sentComments): the
 * ids the batch had when the prompt was made, not whatever holds those numbers now. Called after the
 * request file is written and before the agent is pointed at it.
 */
export async function recordSentIds(root: string, requestFile: string, text: string): Promise<void> {
  const ids = sentComments(text);
  if (Object.keys(ids).length === 0) return;
  const file = sentIdsFile(requestFile);
  await assertInsideDesign(root, path.dirname(file));
  await writeFileAtomic(file, `${JSON.stringify({ version: 1, comments: ids }, null, 2)}\n`);
}

/** Each pin number to every id that requests sent it as; more than one only where an older version reused numbers. */
async function sentIds(root: string, slug: string): Promise<Map<number, Set<string>>> {
  const dir = await inDesign(root, slug, REQUESTS_DIR);
  const names = (await readdir(dir).catch(() => [] as string[])).filter((name) => name.endsWith(SENT_IDS_SUFFIX));
  const ids = new Map<number, Set<string>>();
  for (const name of names) {
    try {
      await assertInsideDesign(root, path.join(dir, name));
      const parsed = JSON.parse(await readFile(path.join(dir, name), "utf8")) as { comments?: Record<string, unknown> };
      for (const [number, id] of Object.entries(parsed.comments ?? {})) {
        if (typeof id !== "string" || !/^\d+$/.test(number)) continue;
        const known = ids.get(Number(number)) ?? new Set<string>();
        known.add(id);
        ids.set(Number(number), known);
      }
    } catch {
      // An unreadable record is skipped.
    }
  }
  return ids;
}

export interface Resolution {
  resolved: number[];
  unknown: string[];
  /** Pin numbers that requests sent as different comments: refused, to be resolved by id. */
  ambiguous: number[];
}

export interface ResolveRequest {
  /** The comment id (as a request's resolve command names it), or a pin number (3, "#3"). */
  comment: string | number;
  /** What changed for this comment; the canvas shows it on the comment. */
  note?: string;
}

/**
 * Marks comments resolved, each with its own note. An id resolves that comment, and nothing when it is
 * gone. A pin number that requests sent resolves the comment they sent it as, and is refused when they
 * sent it as different comments (pins an older version numbered again); a number no request sent
 * resolves the comment with that number now.
 */
export async function resolveComments(
  root: string,
  slug: string,
  requests: readonly ResolveRequest[],
  now: number,
): Promise<Resolution> {
  const sent = await sentIds(root, slug);
  return updateComments(root, slug, (file) => {
    const resolved: number[] = [];
    const unknown: string[] = [];
    const ambiguous: number[] = [];
    const comments = [...file.comments];
    for (const { comment: ref, note } of requests) {
      const number = typeof ref === "number" ? ref : /^#\d+$/.test(ref) ? Number(ref.slice(1)) : null;
      const candidates = number === null ? null : sent.get(number);
      if (number !== null && candidates && candidates.size > 1) {
        ambiguous.push(number);
        continue;
      }
      const id = number === null ? ref : candidates?.values().next().value;
      const index = comments.findIndex((comment) => (id !== undefined ? comment.id === id : comment.number === number));
      const current = comments[index];
      if (!current) {
        unknown.push(String(ref));
        continue;
      }
      comments[index] = { ...current, status: "resolved", resolvedAt: now, ...(note ? { resolution: note } : {}) };
      resolved.push(current.number);
    }
    return { file: { ...file, comments }, result: { resolved, unknown, ambiguous } };
  });
}

async function statKey(file: string): Promise<string> {
  try {
    const info = await stat(file);
    return `${file}:${info.size}:${info.mtimeMs}`;
  } catch {
    return `${file}:missing`;
  }
}

function hash(parts: readonly string[]): string {
  return createHash("sha1").update(parts.join("\n")).digest("hex").slice(0, 16);
}

async function walk(dir: string, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= MAX_VERSIONED_FILES) return;
    const full = path.join(dir, entry.name);
    // The snapshots are copies of the pages, not part of the design: they change no version, time or export, and use none of its file budget.
    if (entry.isDirectory() && entry.name === SNAPSHOTS_DIR) continue;
    if (entry.isDirectory()) await walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
}

/** Changes when any file of the design, or of a design system it may use, changes. */
export async function designVersion(root: string, slug: string): Promise<string> {
  const files: string[] = [];
  await walk(await inDesign(root, slug), files);
  await walk(await inCanvas(root, "systems"), files);
  files.sort();
  return hash(await Promise.all(files.map(statKey)));
}

/** When a file of the design last changed, in ms since the epoch; 0 when none could be read. */
export async function designUpdatedAt(root: string, slug: string): Promise<number> {
  const files: string[] = [];
  await walk(await inDesign(root, slug), files);
  const times = await Promise.all(
    files.map((file) =>
      stat(file).then(
        (info) => info.mtimeMs,
        () => 0,
      ),
    ),
  );
  return Math.round(Math.max(0, ...times));
}

async function readAgentsFrom(root: string, name: string): Promise<Record<string, string> | null> {
  try {
    const parsed = canvasFileSchema.safeParse(JSON.parse(await readFile(await inCanvas(root, name), "utf8")));
    return parsed.success ? (parsed.data.agents ?? {}) : null;
  } catch {
    return null;
  }
}

// ---- Which request created a design (review C8) -------------------------------------------------
// A new-design request marks its create command with its id; the CLI writes that id into the new
// design's .requests/created.json before its design.json, so the worker sees it as soon as the design.

const CREATED_FILE = "created.json";

/** A request id as the worker makes them. */
export const REQUEST_ID = /^r-[0-9a-f]{12}$/;

export async function markCreated(root: string, slug: string, requestId: string): Promise<void> {
  const dir = path.join(designDir(root, slug), REQUESTS_DIR);
  await mkdirInside(root, dir);
  const ignore = path.join(dir, ".gitignore");
  if ((await readOrNull(ignore)) === null) await writeFileAtomic(ignore, "*\n");
  await writeFileAtomic(path.join(dir, CREATED_FILE), `${JSON.stringify({ version: 1, request: requestId }, null, 2)}\n`);
}

/** The id of the request whose agent created the design, or null when its creator left no mark. */
export async function readCreatedBy(root: string, slug: string): Promise<string | null> {
  try {
    const file = await inDesign(root, slug, path.join(REQUESTS_DIR, CREATED_FILE));
    const { request } = JSON.parse(await readFile(file, "utf8")) as { request?: unknown };
    return typeof request === "string" && REQUEST_ID.test(request) ? request : null;
  } catch {
    return null;
  }
}

/** The agent session that created each design, by slug: from canvas.design.json, else Paseo's canvas.json. */
export async function readDesignAgents(root: string): Promise<Record<string, string>> {
  return (
    (await readAgentsFrom(root, CANVAS_ENTRY)) ??
    (await readAgentsFrom(root, CANVAS_FILE)) ??
    {}
  );
}

/** Remembers which agent session created a design, in design/canvas.design.json (never Paseo's file). */
export function rememberDesignAgent(root: string, slug: string, agentId: string): Promise<void> {
  const file = path.join(designRoot(root), CANVAS_ENTRY);
  return withFileLock(root, file, async () => {
    await assertInsideDesign(root, file);
    let current: Record<string, unknown> = { version: 1 };
    try {
      const parsed = canvasFileSchema.safeParse(JSON.parse(await readFile(file, "utf8")));
      if (parsed.success) current = parsed.data;
    } catch (error) {
      if (!isMissing(error) && !(error instanceof SyntaxError)) throw error;
    }
    const agents = { ...(canvasFileSchema.safeParse(current).data?.agents ?? {}), [slug]: agentId };
    await writeFileAtomic(file, `${JSON.stringify({ ...current, version: 1, agents }, null, 2)}\n`);
  });
}

/** An export bigger than this is refused; it travels to the app in one message. */
export const MAX_EXPORT_BYTES = 20 * 1024 * 1024;

/**
 * The design as a zip laid out like design/: its own folder, plus files outside it that its pages
 * use (such as a design system under systems/). Unzipped into another workspace's design/ folder
 * it is a working design again, and its pages open in a browser as they are.
 */
export async function exportDesign(root: string, slug: string): Promise<{ fileName: string; zip: Buffer }> {
  const read = await readManifest(root, slug);
  if (!read.manifest) throw new Error(read.error);
  const linked = designRoot(root);
  // The pages' paths have their links followed, so the canvas folder is taken by its real path too: a workspace reached
  // through a link (such as /tmp on macOS) would otherwise export without the shared files its pages use.
  const base = await realpath(linked);
  const dir = path.join(base, path.relative(linked, await inDesign(root, slug)));
  const files: string[] = [];
  await walk(dir, files);
  for (const artboard of read.manifest.artboards) {
    let file: string;
    let html: string;
    try {
      file = await resolveInside(dir, dir, artboard.file);
      html = await readPageSource(file);
    } catch (error) {
      // A page too big to list the files it uses refuses the export, rather than leaving them out quietly.
      if (error instanceof PageBudgetError) throw error;
      // A missing or unreadable page exports as it is.
      continue;
    }
    // Only the list of files it uses: the rendering budget is for drawing a page, not for exporting it.
    files.push(...(await inlineHtml(html, file, base, { collect: true })).files);
  }
  const names = new Set<string>();
  const entries: ZipEntry[] = [];
  let total = 0;
  for (const file of files) {
    const relative = path.relative(base, file);
    if (relative.startsWith("..") || path.isAbsolute(relative) || relative.endsWith(".tmp")) continue;
    // Dot-folders inside the design (.requests/, the request history) do not travel with it; the comments' pictures do.
    const parts = path.relative(dir, file).split(path.sep);
    const commentImage = parts.length === 2 && parts[0] === COMMENTS_DIR && COMMENT_IMAGE_NAME.test(parts[1]!);
    if (parts[0] !== ".." && !commentImage && parts.some((part) => part.startsWith("."))) continue;
    const name = relative.split(path.sep).join("/");
    if (names.has(name)) continue;
    let info;
    try {
      info = await stat(file);
    } catch {
      continue;
    }
    if (!info.isFile()) continue;
    names.add(name);
    total += info.size;
    if (total > MAX_EXPORT_BYTES) throw new Error(`${slug} is too big to export (the limit is ${MAX_EXPORT_BYTES / 1024 / 1024} MB). Zip design/${slug} yourself instead.`);
    entries.push({ name, data: await readFile(file), mtime: info.mtimeMs });
  }
  entries.sort((a, b) => (a.name === `${slug}/${MANIFEST_FILE}` ? -1 : b.name === `${slug}/${MANIFEST_FILE}` ? 1 : a.name.localeCompare(b.name)));
  return { fileName: `${slug}.zip`, zip: writeZip(entries) };
}

/** The design as one HTML file may hold this many characters; the worker's transfer cache is sized for it (worker/handlers.ts). */
export const MAX_EXPORT_HTML_CHARS = 60 * 1024 * 1024;

/**
 * The design as one self-contained HTML file (worker/export-html.ts). It reads the design's own files only: its folder, and
 * the shared folders of the canvas (not another design, not a dot-folder such as .requests), each file inside the canvas folder.
 */
export async function exportDesignHtml(root: string, slug: string): Promise<{ fileName: string; html: string }> {
  const read = await readManifest(root, slug);
  if (!read.manifest) throw new Error(read.error);
  const manifest = read.manifest;
  const base = designRoot(root);
  const dir = await inDesign(root, slug);
  // The page's path and each file inlineHtml hands over have their links followed, so the canvas folder is taken by its real
  // path too (a workspace reached through a link, such as /tmp on macOS, would otherwise have every file refused).
  const realBase = await realpath(base);
  const designs = new Map<string, boolean>();
  const allow = (file: string): boolean => {
    const parts = path.relative(realBase, file).split(path.sep);
    if (parts.some((part) => part.startsWith("."))) return false;
    const top = parts[0] ?? "";
    // A folder with its own design.json is a design: only this one's files are the design's own.
    if (top === slug || parts.length < 2) return true;
    let isDesign: boolean | undefined = designs.get(top);
    if (isDesign === undefined) {
      isDesign = existsSync(path.join(realBase, top, MANIFEST_FILE));
      designs.set(top, isDesign);
    }
    return !isDesign;
  };
  // The saved tweak values, as tweaks.css holds them, so a page that does not link tweaks.css shows them too.
  const tweaks = manifest.tweaks ?? [];
  const values = tweaks.length ? await readTweakValues(root, slug).catch(() => ({})) : {};
  const css = tweaks.length ? renderTweaksCss(tweaks, prune(tweaks, values)) : "";
  const boards: ExportBoard[] = [];
  let total = 0;
  for (const artboard of manifest.artboards) {
    const entry: ExportBoard = { title: artboard.title, width: artboard.width, ...(artboard.height ? { height: artboard.height } : {}), html: null };
    try {
      const file = await resolveInside(dir, dir, artboard.file);
      entry.html = (await inlineHtml(await readPageSource(file), file, realBase, { allow })).html;
      total += entry.html.length;
      if (total > MAX_EXPORT_HTML_CHARS) throw new Error(`${slug} is too big to export as one HTML file (the limit is ${MAX_EXPORT_HTML_CHARS / 1024 / 1024} MB). Export the zip instead.`);
    } catch (error) {
      if (error instanceof PageBudgetError || /too big to export/.test(String((error as Error)?.message))) throw error;
      entry.error = isMissing(error) ? `${artboard.file} is missing.` : `${artboard.file} could not be read.`;
    }
    boards.push(entry);
  }
  return { fileName: `${safeFileName(manifest.title, slug)}.html`, html: buildExportHtml(manifest.title, boards, css) };
}

/** An import that unpacks to more than this is refused. */
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

export interface ImportResult {
  slug: string;
  title: string;
  /** Shared files (outside the design's folder) the workspace already had with other contents, left as they were. */
  kept: string[];
  /** Comment images the zip listed that were not images of an allowed type and size (or not the comment's own), left out. */
  droppedImages?: number;
}

/** A zip entry name as path segments, or null when it could leave the folder it unpacks into. */
function safeSegments(name: string): string[] | null {
  if (name.includes("\\") || name.startsWith("/") || /^[a-z]:/i.test(name)) return null;
  const segments = name.split("/");
  if (segments.some((segment) => segment === "" || segment === "." || segment === ".." || segment.includes("\0"))) return null;
  return segments;
}

/** Folders under design/ that are not designs and that an import must not write into. */
const RESERVED = new Set([TRASH_DIR, BRIEFS_DIR, CANVAS_FILE, README_FILE]);

/**
 * The shared files (paths relative to design/) that a staged design's pages refer to, directly or through
 * the stylesheets and scripts they use. The staged copy holds the shared files too, so they are followed.
 * A page that cannot be read, or is too big to draw, refers to nothing; it is not drawn anyway.
 */
async function sharedFilesUsed(staging: string, slug: string, pages: readonly string[]): Promise<Set<string>> {
  const realStaging = await realpath(staging);
  const folder = path.join(realStaging, slug);
  const used = new Set<string>();
  for (const page of pages) {
    try {
      const file = await resolveInside(realStaging, folder, page);
      const { files } = await inlineHtml(await readPageSource(file), file, realStaging, { collect: true });
      for (const found of files) {
        const relative = path.relative(realStaging, found);
        if (!relative.startsWith("..") && !path.isAbsolute(relative)) used.add(relative.split(path.sep).join("/"));
      }
    } catch {
      // Left out: the page is not drawn, so nothing it refers to is needed.
    }
  }
  return used;
}

/**
 * Unpacks a design exported by `exportDesign` (or a zip of a design folder) into this workspace's
 * design/. A taken name gets a -2, -3… suffix. Shared files the pages use, which the workspace lacks, are
 * added; ones it has with other contents are kept and reported. Shared files never go into a design folder.
 */
export async function importDesign(root: string, zip: Buffer, cli?: string): Promise<ImportResult> {
  let archive;
  try {
    archive = readZip(zip, { maxEntries: MAX_VERSIONED_FILES, maxBytes: MAX_IMPORT_BYTES });
  } catch (error) {
    if (error instanceof Error && error.message === "Not a zip archive") throw new Error("That file isn't a zip archive.");
    throw error;
  }
  const entries = archive
    .filter((entry) => !entry.name.startsWith("__MACOSX/") && !entry.name.endsWith("/.DS_Store") && entry.name !== ".DS_Store");
  const parsed = entries.map((entry) => ({ entry, segments: safeSegments(entry.name) }));
  const unsafe = parsed.find((item) => item.segments === null);
  if (unsafe) throw new Error(`That zip has a file outside its own folder: ${unsafe.entry.name}`);
  // Two paths that differ only by case are one file on macOS and Windows, so one would silently overwrite the other. Every
  // path counts, folders too (Assets/x.png and assets/y.png share a folder), and nothing is written before this is settled.
  const paths = new Set<string>();
  for (const item of parsed) item.segments!.forEach((_, at) => paths.add(item.segments!.slice(0, at + 1).join("/")));
  const clash = caseClash([...paths]);
  if (clash) {
    const isFile = (name: string) => parsed.some((item) => item.segments!.join("/") === name);
    const files = [isFile(clash[0]), isFile(clash[1])].filter(Boolean).length;
    const kind = files === 2 ? "two files" : files === 1 ? "a file and a folder" : "two folders";
    throw new Error(`That zip has ${kind} whose names differ only by capital letters: ${clash[0]} and ${clash[1]}. They would be one on macOS and Windows. Rename one and zip it again.`);
  }
  // The design is the folder with the shallowest design.json; anything above it is a wrapper.
  const manifests = parsed.filter((item) => item.segments!.at(-1) === MANIFEST_FILE && item.segments!.length >= 2);
  if (manifests.length === 0) throw new Error("That zip has no design in it. It needs a folder with a design.json.");
  const depth = Math.min(...manifests.map((item) => item.segments!.length));
  const top = manifests.filter((item) => item.segments!.length === depth);
  if (top.length > 1) throw new Error("That zip has more than one design. Import them one at a time.");
  const prefix = top[0]!.segments!.slice(0, -2);
  const from = top[0]!.segments!.at(-2)!;
  const json = JSON.parse(top[0]!.entry.data.toString("utf8"));
  const manifest = manifestSchema.safeParse(json);
  if (!manifest.success) throw new Error(`That design's ${MANIFEST_FILE} isn't valid: ${formatZodError(manifest.error)}`);

  const own: { rel: string[]; data: Buffer }[] = [];
  const commentImages = new Map<string, Buffer>();
  const shared: { rel: string[]; data: Buffer }[] = [];
  for (const { entry, segments } of parsed) {
    const rel = segments!;
    if (rel.length <= prefix.length || prefix.some((segment, i) => rel[i] !== segment)) continue;
    const inner = rel.slice(prefix.length);
    // Dot-folders inside the design (.requests/) are left out, as exportDesign leaves them out; older zips still carry them.
    if (inner[0] === from) {
      const inside = inner.slice(1);
      // The comments' pictures come back only after the same checks an upload gets (below), so they wait here.
      if (inside.length === 2 && inside[0] === COMMENTS_DIR && COMMENT_IMAGE_NAME.test(inside[1]!)) commentImages.set(inside[1]!, entry.data);
      else if (!inside.some((segment) => segment.startsWith("."))) own.push({ rel: inside, data: entry.data });
    }
    else if (inner.length >= 2 && !RESERVED.has(inner[0]!) && !inner.some((segment) => segment.startsWith("."))) shared.push({ rel: inner, data: entry.data });
  }

  // Which pictures a comment keeps: the ones it lists that are its own, are really images of an allowed type and fit the size.
  const imagesKept = new Map<string, Buffer>();
  let droppedImages = 0;
  const commentsEntry = own.find((file) => file.rel.length === 1 && file.rel[0] === COMMENTS_FILE);
  if (commentsEntry) {
    let parsedComments: CommentsFile | null = null;
    try {
      const checked = commentsFileSchema.safeParse(JSON.parse(commentsEntry.data.toString("utf8")));
      if (checked.success) parsedComments = checked.data;
    } catch {
      // A comments.json that can't be read is brought as it is; the design shows it as unreadable, as it would anywhere.
    }
    if (parsedComments) {
      let changed = false;
      const comments = parsedComments.comments.map((comment) => {
        if (!comment.images) return comment;
        const good: string[] = [];
        for (const name of comment.images) {
          const data = commentImages.get(name);
          let ok = false;
          if (data && name.startsWith(`${comment.id}-`) && !imagesKept.has(name)) {
            try {
              ok = checkImageBytes(data, COMMENT_IMAGE_MAX_BYTES).type === name.slice(name.lastIndexOf(".") + 1);
            } catch {
              ok = false;
            }
          }
          if (ok) {
            good.push(name);
            imagesKept.set(name, data!);
          } else droppedImages++;
        }
        if (good.length === comment.images.length) return comment;
        changed = true;
        const { images: _images, ...rest } = comment;
        return good.length ? { ...rest, images: good } : rest;
      });
      if (changed) commentsEntry.data = Buffer.from(`${JSON.stringify({ ...parsedComments, comments }, null, 2)}\n`, "utf8");
    }
  }

  const base = designRoot(root);
  await initCanvas(root, cli);
  const realBase = await realpath(base);
  return serialize(path.join(base, "#import"), async () => {
    const stem = (slugSchema.safeParse(from).success ? from : slugify(manifest.data.title)).slice(0, 56);
    let slug = stem;
    let suffix = 0;
    for (let n = 2; await exists(designDir(root, slug)); n++) {
      slug = `${stem}-${n}`;
      suffix = n;
    }
    // The copy's title carries the same number as its folder, so two designs don't both read "Minimal".
    const title = suffix ? copyTitle(manifest.data.title, suffix) : manifest.data.title;
    const retitled = suffix ? Buffer.from(`${JSON.stringify({ ...json, title }, null, 2)}\n`, "utf8") : null;

    // A shared file never goes into a design folder (one already on disk, one the zip brings a design.json for, or the
    // design being imported): it would add files to a design the zip does not own.
    const designFolders = new Set(shared.filter((file) => file.rel.length === 2 && file.rel[1] === MANIFEST_FILE).map((file) => file.rel[0]!));
    const candidates: { rel: string[]; data: Buffer }[] = [];
    for (const file of shared) {
      const folder = file.rel[0]!;
      if (folder.toLowerCase() === slug.toLowerCase() || designFolders.has(folder) || (await exists(path.join(base, folder, MANIFEST_FILE)))) continue;
      candidates.push(file);
    }

    // Staged in a copy of design/ laid out the same way, so the pages' references resolve as they will once it is in place.
    const kept: string[] = [];
    const staging = path.join(base, `.import-${randomBytes(4).toString("hex")}`);
    try {
      for (const file of own) {
        const target = path.join(staging, slug, ...file.rel);
        await mkdir(path.dirname(target), { recursive: true });
        const isManifest = file.rel.length === 1 && file.rel[0] === MANIFEST_FILE;
        await writeFile(target, retitled && isManifest ? retitled : file.data);
      }
      for (const [name, data] of imagesKept) {
        const target = path.join(staging, slug, COMMENTS_DIR, name);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, data);
      }
      for (const file of candidates) {
        const target = path.join(staging, ...file.rel);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, file.data);
      }
      // Only the shared files the pages use come across; the others are left out, as exportDesign leaves them out.
      const used = await sharedFilesUsed(staging, slug, manifest.data.artboards.map((artboard) => artboard.file));
      // Shared files first: one that would land outside design/ stops the import before the design appears.
      for (const file of candidates) {
        if (!used.has(file.rel.join("/"))) continue;
        const target = path.join(base, ...file.rel);
        const name = file.rel.join("/");
        let info;
        try {
          info = await lstat(target);
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
        if (info) {
          // A link or anything else already there is left alone.
          if (!info.isFile() || !(await readFile(target)).equals(file.data)) kept.push(name);
          continue;
        }
        // A folder on the way may be a link; only write where it really is inside design/.
        let probe = path.dirname(target);
        while (!(await exists(probe))) probe = path.dirname(probe);
        const inside = path.relative(realBase, await realpath(probe));
        if (inside.startsWith("..") || path.isAbsolute(inside)) throw new Error(`${name} would land outside design/`);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, file.data, { flag: "wx" });
      }
      // Moved into place whole, so the canvas never lists half a design.
      await rename(path.join(staging, slug), designDir(root, slug));
    } finally {
      await rm(staging, { recursive: true, force: true });
    }

    return { slug, title, kept, ...(droppedImages ? { droppedImages } : {}) };
  });
}

/** "Minimal" becomes "Minimal (2)"; a long title is cut so the result still fits the manifest. */
function copyTitle(title: string, n: number): string {
  const suffix = ` (${n})`;
  return `${title.slice(0, 200 - suffix.length)}${suffix}`;
}

function slugify(title: string): string {
  const slug = title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || "design";
}

/** The design's first artboard, as a preview of it. */
export async function coverView(root: string, slug: string): Promise<ArtboardView | null> {
  const read = await readManifest(root, slug);
  const first = read.manifest?.artboards[0];
  return first ? renderArtboard(root, slug, first) : null;
}

export async function listVersion(root: string): Promise<string> {
  const slugs = await listSlugs(root);
  const folder = designRoot(root);
  const keys = await Promise.all(slugs.map((slug) => statKey(path.join(folder, slug, MANIFEST_FILE))));
  keys.push(await statKey(path.join(designRoot(root), CANVAS_ENTRY)));
  keys.push(await statKey(path.join(designRoot(root), CANVAS_FILE)));
  return hash(keys);
}

/**
 * Reads a design's comments.json and tweaks.json once each. Both are optional: a missing one reads as empty.
 * One that is there but can't be read gives its error instead (C9): never "no comments" or the defaults.
 */
async function readStorage(root: string, slug: string): Promise<{ comments: Comment[]; commentsError: string | null; tweakValues: TweakValues; tweaksError: string | null }> {
  const [comments, tweaks] = await Promise.all([
    readComments(root, slug).then((file) => ({ value: file.comments, error: null }), (error: unknown) => ({ value: [] as Comment[], error: describe(error) })),
    readTweakValues(root, slug).then((value) => ({ value, error: null }), (error: unknown) => ({ value: {} as TweakValues, error: describe(error) })),
  ]);
  return { comments: comments.value, commentsError: comments.error, tweakValues: tweaks.value, tweaksError: tweaks.error };
}

/** The file a summary names as unreadable: comments.json first, as it hides the most. */
function storageErrorOf(storage: { commentsError: string | null; tweaksError: string | null }): StorageError | null {
  if (storage.commentsError) return { file: "comments.json", detail: storage.commentsError };
  if (storage.tweaksError) return { file: "tweaks.json", detail: storage.tweaksError };
  return null;
}

/** A design for the lists. With a storage file that can't be read, `storageError` says which, and `openComments` is not to be trusted. */
export async function summarize(root: string, slug: string): Promise<DesignSummary> {
  const [read, storage] = await Promise.all([readManifest(root, slug), readStorage(root, slug)]);
  return summaryOf(slug, read, storage);
}

/** The summary of a design from what was read of it (shared with the cached listing in facts.ts). */
export function summaryOf(slug: string, read: ManifestRead, storage: { comments: Comment[]; commentsError: string | null; tweaksError: string | null }): DesignSummary {
  const openComments = storage.comments.filter(isOpen).length;
  const storageError = storageErrorOf(storage);
  if (!read.manifest) return { slug, title: slug, kind: null, artboards: 0, openComments, error: read.error, storageError };
  return {
    slug,
    title: read.manifest.title,
    kind: read.manifest.kind,
    artboards: read.manifest.artboards.length,
    openComments,
    error: null,
    storageError,
  };
}

/**
 * Renders the artboards one at a time, handing each to `use` before the next is read, and keeps only what `use`
 * returns (RR2-2): a design's pages, each within its own budget, are never all held at once.
 */
async function eachRendered<T>(root: string, slug: string, artboards: readonly Artboard[], use: (page: ArtboardView) => T): Promise<T[]> {
  const out: T[] = [];
  for (const artboard of artboards) out.push(use(await renderArtboard(root, slug, artboard)));
  return out;
}

/** The design with its artboards rendered by `render`. `error` is design.json's alone; a comments.json or tweaks.json that can't be read has its own field (C9). */
async function loadDesign(root: string, slug: string, render: (artboards: readonly Artboard[], version: string) => Promise<ArtboardView[]>): Promise<DesignView> {
  const [read, version, storage] = await Promise.all([readManifest(root, slug), designVersion(root, slug), readStorage(root, slug)]);
  const { comments, commentsError } = storage;
  if (!read.manifest) {
    return { slug, manifest: null, error: read.error, artboards: [], comments, commentsError, tweakValues: {}, tweaksError: null, version };
  }
  const artboards = await render(read.manifest.artboards, version);
  const tweakValues = prune(read.manifest.tweaks ?? [], storage.tweakValues);
  return { slug, manifest: read.manifest, error: null, artboards, comments, commentsError, tweakValues, tweaksError: storage.tweaksError, version };
}

/** The design with every page inlined. Only for tests and small tools: the canvas loads viewDesignMeta, then each page. */
export function viewDesign(root: string, slug: string): Promise<DesignView> {
  return loadDesign(root, slug, (artboards) => eachRendered(root, slug, artboards, (page) => page));
}

/**
 * The design without page HTML: the editor fetches each page in chunks (dc.artboard). `keep` gets
 * each page as it was rendered, with the design's version, so the worker need not render it again;
 * each page goes to `keep` (whose cache has a total budget) before the next is read.
 */
export function viewDesignMeta(root: string, slug: string, keep?: (page: ArtboardView, version: string) => void): Promise<DesignView> {
  return loadDesign(root, slug, (artboards, version) =>
    eachRendered(root, slug, artboards, (page) => {
      keep?.(page, version);
      return { ...page, html: null };
    }),
  );
}

/** One artboard by id, with its page inlined. */
export async function viewArtboard(root: string, slug: string, artboardId: string): Promise<ArtboardView> {
  const read = await readManifest(root, slug);
  if (!read.manifest) throw new Error(read.error);
  const artboard = read.manifest.artboards.find((candidate) => candidate.id === artboardId);
  if (!artboard) throw new Error(`${slug} has no artboard ${artboardId}`);
  return renderArtboard(root, slug, artboard);
}

function contentHash(text: string): string {
  return createHash("sha1").update(text).digest("hex").slice(0, 16);
}

/**
 * A page's text when it is at most `maxBytes`, else null, without ever reading more than that (RR2-2): for looks at a
 * page that only need a small one, such as whether it is still the placeholder. Only inside its design folder; a
 * missing page throws ENOENT, one that leads out a PathError.
 */
export async function readSmallPage(root: string, slug: string, file: string, maxBytes: number): Promise<string | null> {
  const dir = await inDesign(root, slug);
  const handle = await open(await resolveInside(dir, dir, file), "r");
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > maxBytes) return null;
    const buffer = Buffer.alloc(maxBytes + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return bytesRead > maxBytes ? null : buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

/** One artboard as the canvas shows it: the page with its local files inlined. */
async function renderArtboard(root: string, slug: string, artboard: Artboard): Promise<ArtboardView> {
  const dir = designDir(root, slug);
  try {
    // The page is checked against its design folder, which is first checked against the canvas folder.
    await assertInsideDesign(root, dir);
    const file = await resolveInside(dir, dir, artboard.file);
    const source = await readPageSource(file);
    // The page's path has its links followed, so the canvas folder is taken by its real path too: a workspace reached
    // through a link (such as /tmp on macOS) would otherwise show its pages without their stylesheets and images.
    const { html, files } = await inlineHtml(source, file, await realpath(designRoot(root)));
    const keys = await Promise.all([file, ...files].map(statKey));
    return { ...artboard, html, error: null, version: hash(keys), source: contentHash(source) };
  } catch (error) {
    const message = isMissing(error) ? `${artboard.file} is missing` : describe(error);
    return { ...artboard, html: null, error: message, version: "missing", source: "missing" };
  }
}

/** Thrown when the page changed on disk since the canvas read it, e.g. because the agent edited it. */
export class ConflictError extends Error {}

/**
 * Rewrites one artboard's page, after earlier writes to it. The write is refused when the page no
 * longer matches what the canvas showed (`expected` is its `source` hash).
 */
function patchPage(
  root: string,
  slug: string,
  artboardId: string,
  expected: string,
  patch: (text: string, artboard: Artboard) => string,
): Promise<{ source: string; version: string }> {
  const dir = designDir(root, slug);
  return serialize(path.join(dir, `#artboard:${artboardId}`), async () => {
    const read = await readManifest(root, slug);
    if (!read.manifest) throw new Error(read.error);
    const artboard = read.manifest.artboards.find((candidate) => candidate.id === artboardId);
    if (!artboard) throw new Error(`No artboard ${artboardId}`);
    const file = await resolveInside(dir, dir, artboard.file);
    const text = await readPageSource(file);
    if (contentHash(text) !== expected) throw new ConflictError(`${artboard.file} changed on disk`);
    // Read again just before the write: an agent may have saved the page while the patch was made.
    if (contentHash(await readPageSource(file)) !== expected) throw new ConflictError(`${artboard.file} changed on disk`);
    await writeFileAtomic(file, patch(text, artboard));
    const view = await renderArtboard(root, slug, artboard);
    return { source: view.source, version: view.version };
  });
}

/** Writes a moved or resized element's style into the inline style of the element with this data-dc-id. */
export function moveElement(
  root: string,
  slug: string,
  artboardId: string,
  dcId: string,
  style: MoveStyle,
  expected: string,
): Promise<{ source: string; version: string }> {
  return patchPage(root, slug, artboardId, expected, (text, artboard) => {
    const tags = findByDcId(text, dcId);
    if (tags.length === 0) throw new Error(`No element with data-dc-id="${dcId}" in ${artboard.file}`);
    if (tags.length > 1) throw new Error(`${tags.length} elements share data-dc-id="${dcId}" in ${artboard.file}`);
    const properties = Object.fromEntries(Object.entries(style).filter((entry): entry is [string, string] => entry[1] !== undefined));
    return setInlineStyle(text, tags[0]!, properties);
  });
}

/** Replaces one text node's text in the page, if the source still has `before` there. */
export function editText(
  root: string,
  slug: string,
  artboardId: string,
  target: TextTarget,
  before: string,
  after: string,
  expected: string,
): Promise<{ source: string; version: string }> {
  return patchPage(root, slug, artboardId, expected, (text) => replaceText(text, target, before, after));
}

/** Pins an artboard where it was dragged, or with null returns it to the automatic layout. */
export function moveArtboard(
  root: string,
  slug: string,
  artboardId: string,
  position: { x: number; y: number } | null,
): Promise<void> {
  return withFileLock(root, path.join(designDir(root, slug), MANIFEST_FILE), async () => {
    const read = await readManifest(root, slug);
    if (!read.manifest) throw new Error(read.error);
    if (!read.manifest.artboards.some((artboard) => artboard.id === artboardId)) throw new Error(`No artboard ${artboardId}`);
    const artboards = read.manifest.artboards.map((artboard) => {
      if (artboard.id !== artboardId) return artboard;
      const { x: _x, y: _y, ...rest } = artboard;
      return position ? { ...rest, x: Math.round(position.x), y: Math.round(position.y) } : rest;
    });
    await writeManifest(root, slug, { ...read.manifest, artboards });
  });
}

/** Sets one artboard's width (the person dragged its edge, or picked a device size). Nothing else of the artboard or the design changes. */
export function resizeArtboard(root: string, slug: string, artboardId: string, width: number): Promise<void> {
  const checked = artboardSchema.shape.width.safeParse(width);
  if (!checked.success) return Promise.reject(new Error(`A width of 160 to 4096 px, not ${String(width)}`));
  return withFileLock(root, path.join(designDir(root, slug), MANIFEST_FILE), async () => {
    const read = await readManifest(root, slug);
    if (!read.manifest) throw new Error(read.error);
    if (!read.manifest.artboards.some((artboard) => artboard.id === artboardId)) throw new Error(`No artboard ${artboardId}`);
    const artboards = read.manifest.artboards.map((artboard) => (artboard.id === artboardId ? { ...artboard, width: checked.data } : artboard));
    await writeManifest(root, slug, { ...read.manifest, artboards });
  });
}

// ---- Variants: keep one -------------------------------------------------------------------
// Artboards that share a group are alternatives. Keeping one moves the others' pages into the design's own
// .trash/<time>/ with a record of everything else that went (their manifest entries and comments, exactly as they were),
// so undoing puts all of it back. Nothing is deleted.

const KEEP_RECORD = "keep.json";
/** A folder name the worker made: a time, and a number when two keeps fell in the same second. */
export const UNDO_ID = /^\d{8}-\d{6}(?:-\d{1,3})?$/;

const keepRecordSchema = z.object({
  version: z.literal(1),
  keptId: slugSchema,
  /** The kept artboard's entry before and after the keep, as the manifest held them. */
  keptBefore: artboardSchema,
  keptAfter: artboardSchema,
  removed: z.array(z.object({ index: z.number().int().min(0).max(1000), artboard: artboardSchema })).min(1).max(48),
  /** Their comments as comments.json held them (kept whole, with any field a newer version adds), and every comment's id in file order. */
  comments: z.array(z.looseObject({ id: z.string() })).max(5000),
  commentOrder: z.array(z.string()).max(5000),
});
type KeepRecord = z.infer<typeof keepRecordSchema>;

/** What a keep removed, for the toast after it. */
export interface KeepResult {
  undoId: string;
  removedArtboards: number;
  removedComments: number;
}

function undoStamp(now: number): string {
  return new Date(now).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
}

type RawComments = { version: 1; nextNumber: number; comments: Record<string, any>[] };

/** The raw comments.json, or null when there is none. Read raw so a comment keeps every field it carries. */
async function readRawComments(root: string, slug: string): Promise<RawComments | null> {
  let text: string;
  try {
    text = await readFile(await inDesign(root, slug, COMMENTS_FILE), "utf8");
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  const file = commentsFileSchema.safeParse(parseJson(text, `${slug}/${COMMENTS_FILE}`));
  if (!file.success) throw new Error(`${slug}/${COMMENTS_FILE}: ${formatZodError(file.error)}`);
  return JSON.parse(text);
}

async function writeRawComments(root: string, slug: string, file: object): Promise<void> {
  commentsFileSchema.parse(file);
  await writeFileAtomic(await inDesign(root, slug, COMMENTS_FILE), `${JSON.stringify(file, null, 2)}\n`);
}

/** The picture files of these comments that are their own (<comment id>-<n>.<ext>); any other name a comment lists is left alone. */
function keepPictures(comments: readonly Record<string, any>[]): string[] {
  const names: string[] = [];
  for (const comment of comments) {
    if (!Array.isArray(comment.images)) continue;
    for (const name of comment.images) if (typeof name === "string" && COMMENT_IMAGE_NAME.exec(name)?.[1] === comment.id) names.push(name);
  }
  return [...new Set(names)];
}

/** Runs `task` holding the manifest's lock and then the comments', the order every change of both takes. */
function withBothFiles<T>(root: string, slug: string, task: () => Promise<T>): Promise<T> {
  const dir = designDir(root, slug);
  return withFileLock(root, path.join(dir, MANIFEST_FILE), () => withFileLock(root, path.join(dir, COMMENTS_FILE), task));
}

/** Moves each file, and moves the ones already moved back if one fails, so a keep or an undo is all or nothing. */
async function moveAll(moves: readonly { from: string; to: string }[]): Promise<void> {
  const done: { from: string; to: string }[] = [];
  try {
    for (const move of moves) {
      await fence();
      await rename(move.from, move.to);
      done.push(move);
    }
  } catch (error) {
    for (const move of done.reverse()) await rename(move.to, move.from).catch(() => {});
    throw error;
  }
}

/**
 * Keeps one artboard of a group: the group's other artboards leave design.json, their pages move to
 * <slug>/.trash/<time>/ and their comments are taken out of comments.json, all of it written down in
 * keep.json beside the pages so undoKeep can return it. The kept artboard loses its group.
 */
export function keepArtboard(root: string, slug: string, artboardId: string, now: number): Promise<KeepResult> {
  return withBothFiles(root, slug, async () => {
    const read = await readManifest(root, slug);
    if (!read.manifest) throw new Error(read.error);
    const kept = read.manifest.artboards.find((artboard) => artboard.id === artboardId);
    if (!kept) throw new Error(`No artboard ${artboardId}`);
    if (!kept.group) throw new Error("That artboard is not in a group, so there is nothing to choose between.");
    const removed = read.manifest.artboards.map((artboard, index) => ({ index, artboard })).filter((entry) => entry.artboard.id !== kept.id && entry.artboard.group === kept.group);
    if (removed.length === 0) throw new Error("That artboard is alone in its group, so there is nothing to choose between.");
    const gone = new Set(removed.map((entry) => entry.artboard.id));
    const raw = await readRawComments(root, slug);
    const goneComments = raw ? raw.comments.filter((comment) => gone.has(comment.anchor?.artboardId)) : [];

    const trash = await inDesign(root, slug, TRASH_DIR);
    await mkdirInside(root, trash);
    let id = undoStamp(now);
    for (let n = 2; await exists(path.join(trash, id)); n++) id = `${undoStamp(now)}-${n}`;
    const folder = path.join(trash, id);
    await mkdirInside(root, folder);
    const { group: _group, ...ungrouped } = kept;
    const record: KeepRecord = {
      version: 1,
      keptId: kept.id,
      keptBefore: kept,
      keptAfter: ungrouped,
      removed,
      comments: goneComments as KeepRecord["comments"],
      commentOrder: raw ? raw.comments.map((comment) => String(comment.id)) : [],
    };
    // The record first: a keep that stops half way leaves what is needed to put it back.
    await writeFileAtomic(path.join(folder, KEEP_RECORD), `${JSON.stringify(record, null, 2)}\n`);
    const moves: { from: string; to: string }[] = [];
    for (const { artboard } of removed) {
      const from = await inDesign(root, slug, artboard.file);
      if (!(await exists(from))) continue;
      moves.push({ from, to: path.join(folder, artboard.file) });
    }
    // A removed comment's pictures go with it (only names of its own, as deleteComment does), so Undo finds them in the same folder.
    const pictures = keepPictures(goneComments);
    if (pictures.length > 0) {
      const sources = await Promise.all(pictures.map((name) => inDesign(root, slug, path.join(COMMENTS_DIR, name))));
      const present = sources.map((from, at) => ({ from, to: path.join(folder, COMMENTS_DIR, pictures[at]!) }));
      const found = [];
      for (const move of present) if (await exists(move.from)) found.push(move);
      if (found.length > 0) await mkdirInside(root, path.join(folder, COMMENTS_DIR));
      moves.push(...found);
    }
    await moveAll(moves);
    try {
      if (raw && goneComments.length > 0) await writeRawComments(root, slug, { ...raw, comments: raw.comments.filter((comment) => !gone.has(comment.anchor?.artboardId)) });
      const artboards = read.manifest.artboards.filter((artboard) => !gone.has(artboard.id)).map((artboard) => (artboard.id === kept.id ? ungrouped : artboard));
      await writeManifest(root, slug, { ...read.manifest, artboards });
    } catch (error) {
      // Neither file may disagree with the other: the comments go back before the failure is reported.
      if (raw) await writeRawComments(root, slug, raw).catch(() => {});
      await moveAll(moves.map((move) => ({ from: move.to, to: move.from }))).catch(() => {});
      throw error;
    }
    return { undoId: id, removedArtboards: removed.length, removedComments: goneComments.length };
  });
}

/** Puts back what keepArtboard took out: the pages, the manifest entries where they stood, the comments, the kept artboard's group. */
export function undoKeep(root: string, slug: string, undoId: string): Promise<{ restoredArtboards: number }> {
  if (!UNDO_ID.test(undoId)) return Promise.reject(new PathError("That is not a keep to undo."));
  return withBothFiles(root, slug, async () => {
    const folder = await inDesign(root, slug, path.join(TRASH_DIR, undoId));
    let record: KeepRecord;
    try {
      record = keepRecordSchema.parse(JSON.parse(await readFile(path.join(folder, KEEP_RECORD), "utf8")));
    } catch (error) {
      throw isMissing(error)
        ? new Error("There is nothing left to undo: that keep was already undone, or its folder was removed.")
        : new Error("That keep's record can not be read, so it can not be undone here. Its pages are in the design's .trash folder.");
    }
    const read = await readManifest(root, slug);
    if (!read.manifest) throw new Error(read.error);
    const present = read.manifest.artboards;
    for (const { artboard } of record.removed) {
      if (present.some((candidate) => candidate.id === artboard.id || candidate.file === artboard.file)) {
        throw new Error(`The design has an artboard named "${artboard.title}" (or its file) again, so the earlier ones can not be put back without a clash.`);
      }
    }
    const moves: { from: string; to: string }[] = [];
    for (const { artboard } of record.removed) {
      const from = path.join(folder, artboard.file);
      // The record is a file in the trash: a name in it must still be a plain file name that stays in these two folders.
      if (!within(folder, from) || path.dirname(from) !== folder) throw new PathError(`${artboard.file} is not a page of this keep`);
      const to = await inDesign(root, slug, artboard.file);
      if (!(await exists(from))) continue;
      // Anything in the trash may have been put there by hand or by an agent: a link that leads out of the canvas folder is not moved in.
      await inDesign(root, slug, path.join(TRASH_DIR, undoId, artboard.file));
      if (await exists(to)) throw new Error(`${artboard.file} exists in the design again, so it was not overwritten.`);
      moves.push({ from, to });
    }
    // The pictures of the comments it took out, checked the same way: a comment's own name, kept in the keep's .comments/.
    const pictures = keepPictures(record.comments);
    for (const name of pictures) {
      const from = path.join(folder, COMMENTS_DIR, name);
      if (!(await exists(from))) continue;
      await inDesign(root, slug, path.join(TRASH_DIR, undoId, COMMENTS_DIR, name));
      const to = await inDesign(root, slug, path.join(COMMENTS_DIR, name));
      if (await exists(to)) throw new Error(`The picture ${name} exists in the design again, so it was not overwritten.`);
      moves.push({ from, to });
    }
    if (moves.some((move) => path.dirname(move.from) !== folder)) await mkdirInside(root, await inDesign(root, slug, COMMENTS_DIR));
    if (present.length + record.removed.length > MAX_ARTBOARDS) {
      throw new Error(`The design has ${present.length} artboards now, and putting back ${record.removed.length} would pass the ${MAX_ARTBOARDS} a design can have. Their pages are in the design's .trash folder.`);
    }
    await moveAll(moves);
    const raw = await readRawComments(root, slug);
    try {
      if (record.comments.length > 0) {
        const file = raw ?? { version: 1 as const, nextNumber: 1, comments: [] };
        const have = new Set(file.comments.map((comment) => comment.id));
        const merged = [...file.comments, ...record.comments.filter((comment) => !have.has(comment.id))];
        const place = (comment: Record<string, any>) => {
          const at = record.commentOrder.indexOf(String(comment.id));
          return at < 0 ? Infinity : at;
        };
        // Stable: comments written since, which were never in the record's order, stay after the restored ones.
        const ordered = merged.map((comment, at) => ({ comment, at })).sort((a, b) => place(a.comment) - place(b.comment) || a.at - b.at).map((entry) => entry.comment);
        const next = Math.max(file.nextNumber, ...ordered.map((comment) => Number(comment.number) + 1));
        await writeRawComments(root, slug, { ...file, nextNumber: next, comments: ordered });
      }
      const artboards = [...present];
      for (const { index, artboard } of [...record.removed].sort((a, b) => a.index - b.index)) artboards.splice(Math.min(index, artboards.length), 0, artboard);
      // The kept artboard goes back to how it was, unless it changed since (then only its group returns).
      const restored = artboards.map((artboard) => {
        if (artboard.id !== record.keptId) return artboard;
        return JSON.stringify(artboard) === JSON.stringify(record.keptAfter) ? record.keptBefore : { ...artboard, group: record.keptBefore.group };
      });
      await writeManifest(root, slug, { ...read.manifest, artboards: restored });
    } catch (error) {
      if (raw) await writeRawComments(root, slug, raw).catch(() => {});
      await moveAll(moves.map((move) => ({ from: move.to, to: move.from }))).catch(() => {});
      throw error;
    }
    await rm(path.join(folder, KEEP_RECORD), { force: true });
    await rmdir(path.join(folder, COMMENTS_DIR)).catch(() => {});
    await rmdir(folder).catch(() => {});
    return { restoredArtboards: record.removed.length };
  });
}

// ---- Tweaks ------------------------------------------------------------------------------

export function readTweakValues(root: string, slug: string): Promise<TweakValues> {
  return tweakValuesOf(slug, async () => readFile(await inDesign(root, slug, TWEAKS_FILE), "utf8"));
}

export async function tweakValuesOf(slug: string, load: () => Promise<string>): Promise<TweakValues> {
  let text: string;
  try {
    text = await load();
  } catch (error) {
    if (isMissing(error)) return {};
    throw error;
  }
  const parsed = tweaksFileSchema.safeParse(parseJson(text, `${slug}/${TWEAKS_FILE}`));
  if (!parsed.success) throw new Error(`${slug}/${TWEAKS_FILE}: ${formatZodError(parsed.error)}`);
  return parsed.data.values;
}

async function writeTweakFiles(root: string, slug: string, tweaks: readonly Tweak[], values: TweakValues): Promise<void> {
  const dir = await inDesign(root, slug);
  const pruned = prune(tweaks, values);
  await writeFileAtomic(path.join(dir, TWEAKS_FILE), `${JSON.stringify(tweaksFileSchema.parse({ version: 1, values: pruned }), null, 2)}\n`);
  await writeFileAtomic(path.join(dir, TWEAKS_CSS), renderTweaksCss(tweaks, pruned));
}

/**
 * Saves the tweak values and regenerates tweaks.css. Returns each artboard's new version, since a
 * page that links tweaks.css changes with it.
 */
export function saveTweaks(
  root: string,
  slug: string,
  values: TweakValues,
): Promise<{ values: TweakValues; versions: Record<string, string> }> {
  return withFileLock(root, path.join(designDir(root, slug), MANIFEST_FILE), async () => {
    const read = await readManifest(root, slug);
    if (!read.manifest) throw new Error(read.error);
    const manifest = read.manifest;
    const saved = prune(manifest.tweaks ?? [], values);
    await writeTweakFiles(root, slug, manifest.tweaks ?? [], saved);
    const versions = await eachRendered(root, slug, manifest.artboards, (view) => [view.id, view.version] as const);
    return { values: saved, versions: Object.fromEntries(versions) };
  });
}

/** Declares a design's tweaks, keeping the values that still fit. Returns the variables no page uses. */
export function setTweaks(root: string, slug: string, tweaks: Tweak[]): Promise<{ unused: string[] }> {
  return withFileLock(root, path.join(designDir(root, slug), MANIFEST_FILE), async () => {
    const read = await readManifest(root, slug);
    if (!read.manifest) throw new Error(read.error);
    const { tweaks: _old, ...rest } = read.manifest;
    const manifest: Manifest = tweaks.length ? { ...rest, tweaks } : rest;
    // Read first: a tweaks.json that can't be read refuses the change, rather than being rewritten with the
    // defaults and losing the saved values (C9). Nothing is written then, design.json included.
    const values = await readTweakValues(root, slug);
    await writeManifest(root, slug, manifest);
    await writeTweakFiles(root, slug, tweaks, values);
    return { unused: await unusedVariables(root, slug, manifest) };
  });
}

/** Tweak variables that no artboard page (or a stylesheet it pulls in) refers to. */
export async function unusedVariables(root: string, slug: string, manifest: Manifest): Promise<string[]> {
  if (!manifest.tweaks?.length) return [];
  const names = manifest.tweaks.map((tweak) => tweak.var);
  const used = await eachRendered(root, slug, manifest.artboards, (view) => names.filter((name) => usesVariable(view.html ?? "", name)));
  return names.filter((name) => !used.some((page) => page.includes(name)));
}

// ---- Deleting ----------------------------------------------------------------------------

/**
 * Moves a design's folder to design/.trash/<slug>-<time>/, which the canvas does not list. Returns
 * where it went, relative to the workspace, so the user can move it back.
 */
export function trashDesign(root: string, slug: string, now: number): Promise<{ trashedTo: string }> {
  const dir = designDir(root, slug);
  return withFileLock(root, path.join(dir, MANIFEST_FILE), async () => {
    let info;
    try {
      info = await lstat(dir);
    } catch (error) {
      throw isMissing(error) ? new Error("That design no longer exists.") : error;
    }
    if (!info.isDirectory() && !info.isSymbolicLink()) throw new Error("That design no longer exists.");
    // The design folder moves as it is (a link moves as the link), but only into a .trash inside the canvas folder.
    const trash = await inCanvas(root, TRASH_DIR);
    await mkdirInside(root, trash);
    const stamp = new Date(now).toISOString().replace(/\.\d+Z$/, "Z").replace(/[:]/g, "-");
    let target = path.join(trash, `${slug}-${stamp}`);
    for (let n = 2; await exists(target); n++) target = path.join(trash, `${slug}-${stamp}-${n}`);
    // A symlinked design folder moves as the link; what it points at is left alone.
    await fence();
    await rename(dir, target);
    return { trashedTo: path.relative(root, target) };
  });
}

async function exists(file: string): Promise<boolean> {
  try {
    await lstat(file);
    return true;
  } catch {
    return false;
  }
}

/** Changes the title the canvas and the agents see; the folder keeps its name. */
export function renameDesign(root: string, slug: string, title: string): Promise<{ title: string }> {
  return withFileLock(root, path.join(designDir(root, slug), MANIFEST_FILE), async () => {
    const read = await readManifest(root, slug);
    if (!read.manifest) throw new Error(read.error);
    await writeManifest(root, slug, { ...read.manifest, title });
    return { title };
  });
}
