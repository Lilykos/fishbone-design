// CanvasApi (UP canvas.ts) over the worker's dc.* requests. Pages and exports arrive in chunks
// because one answer is capped at 1 MiB.
import { workspaceLabel } from "../shared/workspace-label";
import type { Anchor, CommentStatus, DesignKind, MoveStyle, TextTarget } from "../shared/design";
import { CHUNK, type AgentRow, type HomeDesign, type RequestKind } from "../shared/protocol";
import type { CommentRounds, DesignState } from "../shared/inbox";
import type { TweakValues } from "../shared/tweaks";
import type { ArtboardView, DesignView } from "../shared/views";
import type { SnapshotView } from "../shared/protocol";
import type { CanvasApi } from "./canvas";
import { newDesignPrompt } from "../shared/prompts";
import { uploadImage, uploadParts } from "../shared/starters";
import { t } from "./i18n";

export type Requester = (name: string, input: unknown) => Promise<any>;

export interface SendRequest {
  text: string;
  kind: RequestKind;
  /** null for a new design's brief. */
  slug: string | null;
  /** The person's own words, for a new design. */
  brief?: string;
  /** The design kind picked for a new design (the prompt already names it). */
  designKind?: DesignKind;
  /** A new design's stored screenshot (its name under design/.briefs/) and web address; the worker keeps the image once the request is delivered. */
  image?: string;
  url?: string;
  /** What the send sheet shows in place of `text`, in the person's words. */
  summary?: string;
  /** The agent the person picked beside the Send button; the sheet opens with it chosen. */
  terminalId?: string;
  /** Fact labels and values for the sheet's top row (Comments, Design, Artboard). */
  facts?: Array<[string, string]>;
  /** Variants: the sheet lets the person choose how many and what to explore, and `compose` writes the request from that. */
  variants?: { count: number; explore: string; compose(count: number, explore: string): string; max?: number };
  /** One line the sheet shows without blocking the send (a build's open comments). */
  note?: string;
  /** The sheet opens whatever "Show the request before sending" says, and shows the exact request open: the request needs a decision first. */
  review?: boolean;
}

/** The person closed the send sheet: nothing was sent, and nothing should be marked sent. */
export function cancelled(): Error {
  return Object.assign(new Error("cancelled"), { cancelled: true });
}

export interface ApiHooks {
  /**
   * Shows the person the exact request and lets them pick (or start) the agent; resolves true once
   * it was sent, false when they cancelled. Without it, requests go straight to dc.send.
   */
  confirm?(request: SendRequest, onConfirm?: () => void): Promise<boolean | "no-snapshot">;
  /** Where a new design would go ("New Claude in <workspace>"), by the same agent choice as the send sheet. */
  target?(): Promise<string | null>;
  /** The agents a request about `slug` could go to, as the send sheet lists them (for the Send button's menu). */
  agents?(slug: string | null): Promise<{ rows: AgentRow[]; preferred: string | null; nativePicker?: boolean }>;
  /** Saves a file the person exported. */
  saveFile?(fileName: string, bytes: Uint8Array, mimeType?: string): Promise<void>;
  pickZip?(): Promise<Blob | null>;
}

const PARALLEL_PAGES = 3;

/** Thrown when a chunked read could not get one whole transfer within its tries (see `readChunks`). */
export const TRANSFER_CHANGED = "[transfer_changed] The file changed while it was loading";

/**
 * Reads a chunked answer as one transfer (re-review C6). The first piece names the snapshot it was cut from
 * (`transfer`, or `version` from an older worker); every later piece asks for that one. A piece from another
 * snapshot (it changed or the worker no longer has it) starts the read over; after `attempts` tries, or on a
 * piece that is not the end and does not move on, the read fails. Pieces of two snapshots are never joined
 * and a read that did not reach `done` is never returned.
 */
export async function readChunks<T extends { chunk: string; offset: number; done: boolean; version?: string; transfer?: string }>(
  fetch: (offset: number, transfer: string | undefined) => Promise<T>,
  attempts = 4,
): Promise<{ text: string; last: T }> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    let offset = 0;
    const parts: string[] = [];
    let name: string | undefined;
    for (;;) {
      const part = await fetch(offset, offset === 0 ? undefined : name);
      const named = part.transfer ?? part.version;
      if (offset === 0) name = named;
      else if (named !== name) break;
      parts.push(part.chunk);
      if (part.done) return { text: parts.join(""), last: part };
      if (part.offset <= offset) throw new Error(TRANSFER_CHANGED);
      offset = part.offset;
    }
  }
  throw new Error(TRANSFER_CHANGED);
}

async function inBatches<T, R>(items: readonly T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        out[index] = await fn(items[index]!);
      }
    }),
  );
  return out;
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** The pages the editor keeps between loads, in characters: a few designs' worth of the biggest pages (S4). */
export const PAGE_CACHE_CHARS = 128 * 1024 * 1024;

export function createApi(ws: string, request: Requester, hooks: ApiHooks = {}, options: { pageCacheChars?: number } = {}): CanvasApi {
  const call = (name: string, input: Record<string, unknown> = {}) => request(name, { ws, ...input });
  const budget = options.pageCacheChars ?? PAGE_CACHE_CHARS;
  /**
   * Each board's page as it last came whole, by its version: a page whose version has not changed is not
   * fetched again. Oldest used first out, so what is kept stays within `budget`.
   */
  const pages = new Map<string, { version: string; html: string }>();
  let kept = 0;
  const forgetPage = (key: string) => {
    const page = pages.get(key);
    if (page) kept -= page.html.length;
    pages.delete(key);
  };
  const keepPage = (key: string, page: { version: string; html: string }) => {
    forgetPage(key);
    for (const oldest of pages.keys()) {
      if (kept + page.html.length <= budget) break;
      forgetPage(oldest);
    }
    pages.set(key, page);
    kept += page.html.length;
  };

  async function deliver(request: SendRequest, onConfirm?: () => void): Promise<void> {
    if (hooks.confirm) {
      const answer = await hooks.confirm(request, onConfirm);
      if (!answer) throw cancelled();
      // Sent, but the pages as they were could not be kept first: the person is told.
      if (answer === "no-snapshot") api.onNoSnapshot?.();
      return;
    }
    onConfirm?.();
    const sent = await call("dc.send", {
      ...(request.slug ? { slug: request.slug } : {}),
      kind: request.kind,
      text: request.text,
      ...(request.terminalId ? { terminalId: request.terminalId } : {}),
      ...(request.image ? { image: request.image } : {}),
    });
    if (sent?.snapshotFailed) api.onNoSnapshot?.();
  }

  /**
   * The request names its own design, agent and facts: the caller captures them before any await, so
   * a design opened while the request waits never becomes its owner (re-review N1).
   */
  async function sendToAgent(request: SendRequest, onConfirm?: () => void): Promise<void> {
    await deliver(request.kind === "new" ? { ...request, slug: null } : request, onConfirm);
  }

  const api: CanvasApi = {
    listDesigns: () => call("dc.list"),
    // The panel's own requests: dc.home has every workspace's designs with their state and age, dc.cover a design's first page.
    async homeDesigns() {
      const home = (await request("dc.home", {})) as { workspaces: Array<{ ws: string; name: string; project: string | null }>; designs: HomeDesign[] };
      const row = home.workspaces.find((candidate) => candidate.ws === ws);
      return { label: row ? workspaceLabel(row.project, row.name) : null, designs: home.designs.filter((design) => design.ws === ws) };
    },
    async cover(slug) {
      const { text, last } = await readChunks((offset, transfer) => call("dc.cover", { slug, offset, ...(transfer ? { transfer } : {}) }));
      return text && last.width ? { text, width: last.width } : null;
    },
    async getDesign(slug) {
      const meta: DesignView = await call("dc.design", { slug });
      const artboards = await inBatches(meta.artboards, PARALLEL_PAGES, async (board): Promise<ArtboardView> => {
        const key = `${slug}\0${board.id}`;
        const known = pages.get(key);
        if (known && known.version === board.version) {
          keepPage(key, known);
          return { ...board, html: known.html };
        }
        let read: { text: string; last: { error: string | null; version: string; source: string } };
        try {
          read = await readChunks((offset, transfer) => call("dc.artboard", { slug, artboardId: board.id, offset, ...(transfer ? { transfer } : {}) }));
        } catch (error) {
          // A page that kept changing while it loaded shows as one that could not load; the next change loads it again.
          if (error instanceof Error && error.message === TRANSFER_CHANGED) return { ...board, html: null, error: t("pageChanging") };
          throw error;
        }
        const { text, last } = read;
        const html = last.error ? null : text;
        if (html !== null) keepPage(key, { version: last.version, html });
        return { ...board, html, error: last.error, version: last.version, source: last.source };
      });
      // Pages of artboards this design no longer has are dropped; other designs' pages stay.
      const live = new Set(meta.artboards.map((board) => `${slug}\0${board.id}`));
      for (const key of [...pages.keys()]) if (key.startsWith(`${slug}\0`) && !live.has(key)) forgetPage(key);
      return { ...meta, artboards };
    },
    getDesignVersion: async (slug) => (await call("dc.version", { slug })).version,
    addComment: async (slug, body, anchor: Anchor, images = []) => {
      // The pictures go first, in parts; the worker checks each and names its file once the comment has an id.
      const uploads = await Promise.all(images.map((file) => uploadParts(file, (name, input) => call(name, input))));
      return (await call("dc.comment.add", { slug, body, anchor, ...(uploads.length ? { uploads } : {}) })).comment;
    },
    updateComment: async (slug, id, patch: { body?: string; status?: CommentStatus; addImages?: File[]; removeImages?: string[] }) => {
      const { addImages = [], removeImages = [], ...rest } = patch;
      const uploads = await Promise.all(addImages.map((file) => uploadParts(file, (name, input) => call(name, input))));
      return (await call("dc.comment.update", { slug, id, ...rest, ...(uploads.length ? { uploads } : {}), ...(removeImages.length ? { removeImages } : {}) })).comment;
    },
    async commentImage(slug, image) {
      const { text, last } = await readChunks((offset, transfer) => call("dc.comment.image", { slug, image, offset, ...(transfer ? { transfer } : {}) }));
      return { type: last.type as string, base64: text };
    },
    reopenComment: async (slug, id, reply) => (await call("dc.comment.reopen", { slug, id, ...(reply ? { reply } : {}) })).comment,
    deleteComment: async (slug, id) => {
      await call("dc.comment.delete", { slug, id });
    },
    opened: (slug) => call("dc.opened", { slug }),
    designState: (slug, since) => call("dc.designState", { slug, ...(since !== undefined ? { since } : {}) }),
    rounds: (slug) => call("dc.rounds", { slug }),
    async snapshots(slug) {
      return (await call("dc.snapshots", { slug })).snapshots;
    },
    async lookBefore(slug, snapshot) {
      const view: SnapshotView = await call("dc.snapshot.design", { slug, snapshot });
      const artboards = await inBatches(view.artboards, PARALLEL_PAGES, async (board): Promise<ArtboardView> => {
        // A page the snapshot did not keep has its reason already; there is nothing to read.
        if (board.error) return board;
        try {
          const { text, last } = await readChunks((offset, transfer) => call("dc.snapshot.artboard", { slug, snapshot, artboardId: board.id, offset, ...(transfer ? { transfer } : {}) }));
          return { ...board, html: last.error ? null : text, error: last.error, version: last.version, source: last.source };
        } catch (error) {
          if (error instanceof Error && error.message === TRANSFER_CHANGED) return { ...board, html: null, error: t("pageChanging") };
          throw error;
        }
      });
      return { ...view, artboards };
    },
    restoreSnapshot: (slug, snapshot) => call("dc.snapshot.restore", { slug, snapshot }),
    markSent: async (slug, ids) => {
      await call("dc.comment.markSent", { slug, ids });
    },
    moveElement: (slug, artboardId, dcId, style: MoveStyle, expected) => call("dc.moveElement", { slug, artboardId, dcId, style, expected }),
    editText: (slug, artboardId, target: TextTarget, before, after, expected) =>
      call("dc.editText", { slug, artboardId, target, before, after, expected }),
    saveTweaks: (slug, values: TweakValues) => call("dc.saveTweaks", { slug, values }),
    moveArtboard: async (slug, artboardId, position) => {
      await call("dc.moveArtboard", { slug, artboardId, position });
    },
    resizeArtboard: async (slug, artboardId, width) => {
      await call("dc.resizeArtboard", { slug, artboardId, width });
    },
    keepArtboard: (slug, artboardId) => call("dc.keepArtboard", { slug, artboardId }),
    undoKeep: async (slug, undoId) => {
      await call("dc.undoKeep", { slug, undoId });
    },
    sendToAgent,
    sendAgents: (slug) => (hooks.agents ? hooks.agents(slug) : Promise.resolve(null)),
    sendTarget: () => (hooks.target ? hooks.target() : Promise.resolve(null)),
    async openManifest(slug) {
      await call("dc.openManifest", { slug });
    },
    async startDesign(brief, designKind, source = {}) {
      await call("dc.init");
      // The screenshot is stored when Create is pressed; whatever happens to the request after, an image it did not use is removed.
      const image = source.image ? await uploadImage(source.image, (name, input) => call(name, input)) : undefined;
      const url = source.url;
      try {
        await deliver({
          text: newDesignPrompt(brief, designKind, { ...(image ? { image } : {}), ...(url ? { url } : {}) }),
          kind: "new",
          slug: null,
          brief,
          designKind,
          summary: brief || url || t("starterShotQuote"),
          ...(image ? { image } : {}),
          ...(url ? { url } : {}),
        });
      } catch (error) {
        if (image) await call("dc.image.discard", { image }).catch(() => {});
        throw error;
      }
    },
    renameDesign: async (slug, title) => {
      await call("dc.rename", { slug, title });
    },
    deleteDesign: async (slug) => (await call("dc.trash", { slug })).trashedTo,
    async exportDesign(slug) {
      const { text, last } = await readChunks((offset, transfer) => call("dc.export", { slug, offset, ...(transfer ? { transfer } : {}) }));
      if (hooks.saveFile) await hooks.saveFile(last.fileName, base64ToBytes(text));
      return { fileName: last.fileName, base64: text };
    },
    async exportDesignHtml(slug) {
      const { text, last } = await readChunks((offset, transfer) => call("dc.exportHtml", { slug, offset, ...(transfer ? { transfer } : {}) }));
      return { fileName: last.fileName, html: text };
    },
    saveFile: async (fileName, bytes, mimeType) => {
      if (hooks.saveFile) await hooks.saveFile(fileName, bytes, mimeType);
    },
    async importDesign(base64) {
      const { id } = await call("dc.import.begin");
      for (let at = 0; at < base64.length; at += CHUNK) await call("dc.import.part", { id, part: base64.slice(at, at + CHUNK) });
      return call("dc.import.commit", { id });
    },
    pickZip: () => (hooks.pickZip ? hooks.pickZip() : Promise.resolve(null)),
  };
  return api;
}
