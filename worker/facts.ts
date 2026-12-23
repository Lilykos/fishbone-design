// What a listing of designs needs from each design's files, read once and kept while those files' sizes and times stay the
// same (T04). A listing of hundreds of designs used to read and parse every file again for each question asked of a design.
import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { COMMENTS_FILE, MANIFEST_FILE, SNAPSHOTS_DIR, type Comment, type Manifest } from "../shared/design";
import { TWEAKS_CSS, TWEAKS_FILE } from "../shared/tweaks";
import type { DesignSummary } from "../shared/views";
import { designRoot, insideChecker } from "./paths";
import { commentsOf, manifestOf, MAX_VERSIONED_FILES, summaryOf, tweakValuesOf } from "./store";

/** What is known of a design from its files. The fields are what the inbox asks of every design on every listing. */
export interface DesignFacts {
  summary: DesignSummary;
  /** When a file of the design last changed (ms); what store.designUpdatedAt answers. */
  updatedAt: number;
  /** design.json, or null when it can't be read (summary.error says why). */
  manifest: Manifest | null;
  /** comments.json's comments; none when it can't be read (summary.storageError says so). */
  comments: Comment[];
  /** The time (ms, rounded) each artboard's page file last changed, by the artboard's file; 0 when the page is missing. */
  pageTimes: ReadonlyMap<string, number>;
  /** The newest time of a stylesheet the pages share (a .css in the design folder, not the tweaks' own), or 0. */
  sharedTime: number;
}

/** How many designs are read at once: enough to keep the disk busy, few enough to stay clear of the open-file limit. */
export const READ_AT_ONCE = 16;

/** Runs `fn` on every item with at most `limit` running at once; the results are in the order of the items. */
export async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T, at: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const run = async () => {
    for (let at = next++; at < items.length; at = next++) out[at] = await fn(items[at]!, at);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return out;
}

interface Stamp {
  rel: string;
  size: number;
  mtimeMs: number;
  /**
   * The file's identity and change time: a write that keeps the size within the clock's step, a time set back by hand, or a
   * file or folder swapped for another changes these too, so the kept facts are never served for content they were not read from.
   */
  ino: number;
  ctimeMs: number;
  /** A regular file, as store.designUpdatedAt counts; a link to a file still changes the fingerprint. */
  plain: boolean;
}

/** Every file of a design folder (as store's walk finds them, and the files a link leads to) with its size and time. */
async function stamps(dir: string): Promise<Stamp[]> {
  const found: { rel: string; plain: boolean }[] = [];
  const visit = async (folder: string, prefix: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= MAX_VERSIONED_FILES) return;
      const rel = prefix + entry.name;
      // Snapshots are not the design's files: taking one must not make the design look changed or fill the file budget.
      if (entry.isDirectory() && entry.name === SNAPSHOTS_DIR) continue;
      if (entry.isDirectory()) await visit(path.join(folder, entry.name), `${rel}/`);
      else if (entry.isFile() || entry.isSymbolicLink()) found.push({ rel, plain: entry.isFile() });
    }
  };
  await visit(dir, "");
  return Promise.all(
    found.map(({ rel, plain }) =>
      stat(path.join(dir, rel)).then(
        (info) => ({ rel, plain, size: info.size, mtimeMs: info.mtimeMs, ino: info.ino, ctimeMs: info.ctimeMs }),
        () => ({ rel, plain, size: -1, mtimeMs: 0, ino: 0, ctimeMs: 0 }),
      ),
    ),
  );
}

function fingerprintOf(list: readonly Stamp[]): string {
  const lines = list.map((item) => `${item.rel}:${item.size}:${item.mtimeMs}:${item.ino}:${item.ctimeMs}`).sort();
  return createHash("sha1").update(lines.join("\n")).digest("hex");
}

const kept = new Map<string, { fingerprint: string; facts: DesignFacts }>();
/** At most this many designs are kept across workspaces; the least recently listed go first (a removed workspace is never listed whole again). */
export const KEPT_CAP = 3000;

async function read(dir: string, slug: string, list: readonly Stamp[], check: (target: string) => Promise<void>): Promise<DesignFacts> {
  const load = (name: string) => async () => {
    const file = path.join(dir, name);
    await check(file);
    return readFile(file, "utf8");
  };
  const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));
  const [manifestRead, commentsRead, tweaksRead] = await Promise.all([
    manifestOf(slug, load(MANIFEST_FILE)),
    commentsOf(slug, load(COMMENTS_FILE)).then((file) => ({ value: file.comments, error: null }), (error: unknown) => ({ value: [] as Comment[], error: describe(error) })),
    tweakValuesOf(slug, load(TWEAKS_FILE)).then(
      () => ({ error: null }),
      (error: unknown) => ({ error: describe(error) }),
    ),
  ]);
  const storage = { comments: commentsRead.value, commentsError: commentsRead.error, tweaksError: tweaksRead.error };
  const byRel = new Map(list.map((item) => [item.rel, item]));
  const pageTimes = new Map<string, number>();
  for (const artboard of manifestRead.manifest?.artboards ?? []) {
    const known = byRel.get(path.posix.normalize(artboard.file));
    pageTimes.set(artboard.file, known ? Math.round(known.mtimeMs) : await stat(path.join(dir, artboard.file)).then((info) => Math.round(info.mtimeMs), () => 0));
  }
  const shared = list.filter((item) => !item.rel.includes("/") && item.rel.endsWith(".css") && item.rel !== TWEAKS_CSS);
  return {
    summary: summaryOf(slug, manifestRead, storage),
    updatedAt: Math.round(Math.max(0, ...list.filter((item) => item.plain).map((item) => item.mtimeMs))),
    manifest: manifestRead.manifest,
    comments: storage.comments,
    pageTimes,
    sharedTime: Math.max(0, ...shared.map((item) => Math.round(item.mtimeMs))),
  };
}

/**
 * The facts of each design, in the order of `slugs`. A design whose files' sizes and times are as they were at the last
 * listing is not read again. Throws what the path checks throw when a design folder leads out of the canvas folder.
 * `whole`: `slugs` are all the designs of the workspace, so what was kept for others is dropped.
 */
export async function listFacts(root: string, slugs: readonly string[], whole = true): Promise<DesignFacts[]> {
  const base = designRoot(root);
  const check = insideChecker(root);
  const facts = await mapLimit(slugs, READ_AT_ONCE, async (slug) => {
    const dir = path.join(base, slug);
    await check(dir);
    const list = await stamps(dir);
    const fingerprint = fingerprintOf(list);
    const key = dir;
    const old = kept.get(key);
    kept.delete(key);
    if (old?.fingerprint === fingerprint) {
      kept.set(key, old);
      return old.facts;
    }
    const fresh = await read(dir, slug, list, check);
    kept.set(key, { fingerprint, facts: fresh });
    for (const oldest of kept.keys()) {
      if (kept.size <= KEPT_CAP) break;
      kept.delete(oldest);
    }
    return fresh;
  });
  if (!whole) return facts;
  // A design that is gone, or a workspace's folder that moved, leaves nothing behind.
  const live = new Set(slugs.map((slug) => path.join(base, slug)));
  for (const key of kept.keys()) if (key.startsWith(base + path.sep) && !live.has(key)) kept.delete(key);
  return facts;
}

/** Forgets what was kept (a test that wants a cold listing). */
export function forgetFacts(): void {
  kept.clear();
}
