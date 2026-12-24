// Every dc.* request the editor and the home panel make. Inputs come from plugin frames; they are
// validated here because this side writes files.
import type { OrcaWorkerApi } from "orca/worker";
import path from "node:path";
import { z } from "../vendor/zod.js";
import {
  anchorSchema,
  commentStatusSchema,
  editTextSchema,
  MANIFEST_FILE,
  moveStyleSchema,
  slugSchema,
  textTargetSchema,
} from "../shared/design";
import { tweakValueSchema } from "../shared/tweaks";
import type { ArtboardView } from "../shared/views";
import * as agents from "./agents";
import { stopAgent } from "./stop";
import { registerHome } from "./home";
import { createInbox } from "./inbox";
import { BoundedCache, Transfers, UploadBuffer } from "./chunks";
import { newDesignPrompt } from "../shared/prompts";
import { COMMENT_IMAGE_LIMIT, COMMENT_IMAGE_MAX_BYTES, commentImageSchema, designKindSchema } from "../shared/design";
import { checkUrl, URL_MAX } from "../shared/starters";
import { claimImage, createImageUploads, discardImage, isImageName, requireImage, storeImage } from "./images";
import { checkImage, ImageProblem } from "./sniff";
import { assertInsideDesign, designDir, PathError } from "./paths";
import { listSnapshots, restoreSnapshot, SnapshotError, snapshotPage, snapshotView } from "./snapshots";
import { migrateOnOpen } from "./migrate";
import * as store from "./store";
import { listFacts } from "./facts";
import { recheckRoot, summarizePaths, watchRoot } from "./watch";
import { designHome, HostCodeError, isLocalRow, listWorkspaceRows, resolveRoot, resolveWorkspace, workspaceDisplayName, type HostCaller } from "./workspace";

const ws = z.object({ ws: z.string().min(1).max(500) });
const design = ws.extend({ slug: slugSchema });
/** What a request may be about; the file the agent reads is named after it. */
const requestKind = z.enum(["comments", "tweaks", "apply-tweaks", "fix", "new", "variants", "build"]);
const offset = z.number().int().min(0);
/** The snapshot a chunked read began (worker/chunks.ts Transfers); absent on its first piece. */
const transfer = z.string().max(64).optional();
/** A snapshot's id; the worker checks it against the folder's own entries before it is used (worker/snapshots.ts). */
const snapshotId = z.string().min(1).max(64);
/** A stored image's name: the only form the worker writes, so nothing else can name a path. */
const imageName = z.string().max(64).refine(isImageName, "Not a stored image");
/** An http(s) address on one line without credentials; the value is the normalised address. */
const startUrl = z.string().max(URL_MAX).transform((text, context) => {
  const checked = checkUrl(text);
  if (!checked.ok) context.addIssue({ code: "custom", message: `Not a usable web address (${checked.problem})` });
  return checked.ok ? checked.url : z.NEVER;
});

/** An error that reaches the frame with this code (Orca passes `code` through). */
function coded(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

function translate(error: unknown): unknown {
  if (error instanceof store.ConflictError) return coded("conflict", error.message);
  if (error instanceof PathError || error instanceof ImageProblem || error instanceof SnapshotError) return coded("invalid_params", error.message);
  if (error instanceof HostCodeError) return coded(error.code, error.message);
  if (error instanceof z.ZodError) return coded("invalid_params", error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
  return error;
}

function entryId(text: string): string | null {
  try {
    const parsed = JSON.parse(text) as { id?: unknown };
    return typeof parsed.id === "string" ? parsed.id : null;
  } catch {
    return null;
  }
}

export interface HandlerDeps {
  now(): number;
  /** The plugin's bundled agent CLI, installed into each canvas (see worker/cli-asset.ts). */
  cli?: string;
}

/** Rendered pages and transfers are kept this long at most. */
const CACHE_TTL_MS = 60_000;
/** A page rendered this recently, of the same design version, is served from its render at offset 0. */
const FRESH_MS = 5_000;
/**
 * Size budgets for what the worker keeps between requests, in characters (S4). A page is at most
 * MAX_PAGE_CHARS (worker/inline.ts), so the page transfers hold the canvas's three parallel loads of the
 * biggest pages; an export is at most MAX_EXPORT_BYTES as base64, so two exports fit at once.
 */
export const RENDER_CACHE_CHARS = 64 * 1024 * 1024;
export const PAGE_TRANSFER_CHARS = 128 * 1024 * 1024;
export const EXPORT_TRANSFER_CHARS = 64 * 1024 * 1024;

interface CachedRender {
  view: ArtboardView;
  /** The design's version when the page was rendered (store.designVersion). */
  version: string;
}

function renderKey(root: string, slug: string, artboardId: string): string {
  return `${root}\0${slug}\0${artboardId}`;
}

export function registerHandlers(orca: OrcaWorkerApi, deps: HandlerDeps = { now: Date.now }): () => void {
  const host = orca.host as unknown as HostCaller;
  // dc.design's renders, handed to the dc.artboard loads that follow; each load then reads its own snapshot.
  const renders = new BoundedCache<CachedRender>({ ttlMs: CACHE_TTL_MS, maxSize: RENDER_CACHE_CHARS, now: deps.now });
  const pages = new Transfers<{ version: string; source: string; error: string | null }>(
    { ttlMs: CACHE_TTL_MS, maxSize: PAGE_TRANSFER_CHARS, now: deps.now },
    { version: "", source: "", error: null },
  );
  const exports = new Transfers<{ fileName: string }>({ ttlMs: CACHE_TTL_MS, maxSize: EXPORT_TRANSFER_CHARS, now: deps.now }, { fileName: "" });
  const uploads = new UploadBuffer();
  const imageUploads = createImageUploads();
  const commentImages = new Transfers<{ type: string }>({ ttlMs: CACHE_TTL_MS, maxSize: EXPORT_TRANSFER_CHARS, now: deps.now }, { type: "" });
  /** Images sent in parts, each taken once and checked on its bytes: the type and the size are the worker's finding, not the frame's. */
  const takeImages = (ids: readonly string[] | undefined) => (ids ?? []).map((id) => checkImage(imageUploads.take(id), COMMENT_IMAGE_MAX_BYTES));
  const uploadIds = z.array(z.string().max(64)).max(COMMENT_IMAGE_LIMIT).optional();
  const unwatch = new Map<string, () => void>();
  // A removed workspace's panel watch is stopped and forgotten, so no watcher is kept for a workspace that is gone.
  const removed = orca.events.on("workspace.removed", (event) => {
    for (const id of [event.workspaceListId, event.workspaceId]) {
      if (!id) continue;
      unwatch.get(id)?.();
      unwatch.delete(id);
    }
  });
  const inbox = createInbox(orca, host, deps);

  function handle<S extends z.ZodType, R>(name: string, schema: S, fn: (input: z.infer<S>, root: string, signal?: AbortSignal) => Promise<R>): void {
    orca.panels.handle(name as never, (async (raw: unknown, context?: { signal: AbortSignal }) => {
      try {
        const input = schema.parse(raw) as z.infer<S> & { ws: string };
        const root = await resolveRoot(host, input.ws);
        // Any request for the workspace is a chance to see that designRoot now names another folder.
        recheckRoot(root);
        return await fn(input, root, context?.signal);
      } catch (error) {
        const failure = translate(error) as { code?: string; message?: string };
        orca.log(`${name} failed: ${failure.code ?? "error"} ${failure.message ?? String(failure)}`);
        throw failure;
      }
    }) as never);
  }

  // Orca never tells an editor its file's path: the canvas entry names itself by its id (or, for
  // one written by hand, its text), and worktrees of one repo that share it go to the focused one.
  orca.panels.handle("dc.locate" as never, (async (raw: unknown) => {
    try {
      const { text } = z.object({ text: z.string().max(100_000) }).parse(raw);
      let id: string | null = null;
      try {
        const parsed = JSON.parse(text) as { id?: unknown };
        if (typeof parsed.id === "string" && parsed.id) id = parsed.id;
      } catch {
        // Not JSON: match by text.
      }
      const rows = (await listWorkspaceRows(host, true)).filter(isLocalRow);
      const matches: string[] = [];
      await Promise.all(
        rows.map(async (row) => {
          const entry = await store.readCanvasEntry(designHome(row.path));
          if (entry === null) return;
          if (id ? entryId(entry) === id : entry === text) matches.push(row.id);
        }),
      );
      // Opening a canvas entry is an explicit open of that one workspace's canvas: only it may move to its current name.
      const opened = async (ws: string) => {
        const { root, cwd } = await resolveWorkspace(host, ws);
        await migrateOnOpen(host, ws, root, cwd);
        return { ws };
      };
      if (matches.length <= 1) return matches[0] ? opened(matches[0]) : { ws: null };
      // Worktrees of one repo share the committed entry: only the focused one is a safe guess.
      const focused = ((await host.call("workspace.readContext", {})) as { workspaceId?: string } | null)?.workspaceId;
      const chosen = matches.find((candidate) => candidate === focused);
      return chosen ? opened(chosen) : { ws: null, candidates: matches.sort() };
    } catch (error) {
      throw translate(error);
    }
  }) as never);

  handle("dc.context", ws, async (_input, root) => ({ root, initialized: await store.isInitialized(root) }));

  // Creating a canvas (New design) is an explicit open: a canvas under an older name moves first.
  handle("dc.init", ws, async ({ ws: workspaceId }, root) => {
    await migrateOnOpen(host, workspaceId, root, (await resolveWorkspace(host, workspaceId)).cwd);
    return { created: await store.initCanvas(root, deps.cli) };
  });

  handle("dc.list", ws, async (_input, root) => {
    const [initialized, slugs, version] = await Promise.all([store.isInitialized(root), store.listSlugs(root), store.listVersion(root)]);
    const designs = (await listFacts(root, slugs)).map((facts) => facts.summary);
    if (initialized) await store.refreshGuide(root, deps.cli).catch(() => {});
    return { initialized, designs, version };
  });

  // The pages dc.design renders are the ones the editor asks for next, so they are kept for dc.artboard.
  handle("dc.design", design, async ({ slug }, root) =>
    store.viewDesignMeta(root, slug, (page, version) => {
      renders.set(renderKey(root, slug, page.id), { view: page, version }, page.html?.length ?? 0);
    }),
  );

  handle("dc.version", design, async ({ slug }, root) => ({ version: await store.designVersion(root, slug) }));

  // Each load is one transfer (see Transfers): its pieces all come from the render it began with.
  handle("dc.artboard", design.extend({ artboardId: slugSchema, offset, transfer }), async ({ slug, artboardId, offset: at, transfer: id }, root) =>
    pages.piece(id, at, async () => {
      const key = renderKey(root, slug, artboardId);
      const version = await store.designVersion(root, slug);
      const kept = renders.get(key);
      const fresh = kept && kept.version === version && deps.now() - (renders.storedAt(key) ?? 0) < FRESH_MS;
      renders.delete(key);
      const view = fresh ? kept.view : await store.viewArtboard(root, slug, artboardId);
      return { text: view.html ?? "", meta: { version: view.version, source: view.source, error: view.error } };
    }),
  );

  // Snapshots: the pages kept before each round (worker/snapshots.ts). Pages come in pieces like dc.artboard's, from their own transfers.
  const snapshotPages = new Transfers<{ version: string; source: string; error: string | null }>(
    { ttlMs: CACHE_TTL_MS, maxSize: PAGE_TRANSFER_CHARS, now: deps.now },
    { version: "", source: "", error: null },
  );
  handle("dc.snapshots", design, async ({ slug }, root) => ({ snapshots: await listSnapshots(root, slug) }));
  handle("dc.snapshot.design", design.extend({ snapshot: snapshotId }), async ({ slug, snapshot }, root) => snapshotView(root, slug, snapshot));
  handle("dc.snapshot.artboard", design.extend({ snapshot: snapshotId, artboardId: slugSchema, offset, transfer }), async ({ slug, snapshot, artboardId, offset: at, transfer: id }, root) =>
    snapshotPages.piece(id, at, async () => {
      const view = await snapshotPage(root, slug, snapshot, artboardId);
      return { text: view.html ?? "", meta: { version: view.version, source: view.source, error: view.error } };
    }),
  );
  handle("dc.snapshot.restore", design.extend({ snapshot: snapshotId }), async ({ ws: workspaceId, slug, snapshot }, root) => {
    // The agent's pages would be overwritten as it writes them, and its next save would undo the restore.
    if (await inbox.busyOn(workspaceId, root, slug)) throw new store.ConflictError("An agent is working on this design right now. Restore once it has finished, or stop it first.");
    const { artboards, before } = await restoreSnapshot(root, slug, snapshot, deps.now());
    // The person's own change, not the agent's: the design is not marked as changed by the agent.
    for (const target of ["design.json", "tweaks", ...artboards]) await inbox.ownWrite(workspaceId, root, slug, target).catch(() => {});
    return { restored: artboards.length, before };
  });

  handle(
    "dc.comment.add",
    design.extend({ body: z.string().trim().min(1).max(4000), anchor: anchorSchema, uploads: uploadIds }),
    async ({ slug, body, anchor, uploads: ids }, root) => ({
      comment: await store.addComment(root, slug, body, anchor, deps.now(), takeImages(ids)),
    }),
  );

  handle(
    "dc.comment.update",
    design.extend({
      id: z.string(),
      body: z.string().trim().min(1).max(4000).optional(),
      status: commentStatusSchema.optional(),
      uploads: uploadIds,
      removeImages: z.array(commentImageSchema).max(COMMENT_IMAGE_LIMIT).optional(),
    }),
    async ({ ws: workspaceId, slug, id, body, status, uploads: ids, removeImages }, root) => {
      const comment = await store.editComment(root, slug, id, { body, status, addImages: takeImages(ids), removeImages }, deps.now());
      // A comment the person resolves themselves isn't one the agent resolved.
      if (status === "resolved") await inbox.ownResolved(workspaceId, slug, id).catch(() => {});
      return { comment };
    },
  );

  handle(
    "dc.comment.reopen",
    design.extend({ id: z.string(), reply: z.string().trim().max(1000).optional() }),
    async ({ slug, id, reply }, root) => ({ comment: await store.reopenComment(root, slug, id, reply || undefined, deps.now()) }),
  );

  handle("dc.comment.image", design.extend({ image: commentImageSchema, offset, transfer }), async ({ slug, image, offset: at, transfer: id }, root) =>
    commentImages.piece(id, at, async () => {
      const { bytes, type } = await store.readCommentImage(root, slug, image);
      return { text: bytes.toString("base64"), meta: { type } };
    }),
  );

  handle("dc.comment.delete", design.extend({ id: z.string() }), async ({ slug, id }, root) => {
    await store.deleteComment(root, slug, id);
    return {};
  });

  handle("dc.comment.markSent", design.extend({ ids: z.array(z.string()).min(1) }), async ({ slug, ids }, root) => {
    await store.markSent(root, slug, ids, deps.now());
    return {};
  });

  handle(
    "dc.moveElement",
    design.extend({ artboardId: slugSchema, dcId: z.string().min(1).max(120), style: moveStyleSchema, expected: z.string() }),
    async ({ ws: workspaceId, slug, artboardId, dcId, style, expected }, root) => {
      const result = await store.moveElement(root, slug, artboardId, dcId, style, expected);
      await inbox.ownWrite(workspaceId, root, slug, artboardId).catch(() => {});
      return result;
    },
  );

  handle(
    "dc.editText",
    design.extend({ artboardId: slugSchema, target: textTargetSchema, before: editTextSchema, after: editTextSchema, expected: z.string() }),
    async ({ ws: workspaceId, slug, artboardId, target, before, after, expected }, root) => {
      const result = await store.editText(root, slug, artboardId, target, before, after, expected);
      await inbox.ownWrite(workspaceId, root, slug, artboardId).catch(() => {});
      return result;
    },
  );

  handle(
    "dc.moveArtboard",
    design.extend({ artboardId: slugSchema, position: z.object({ x: z.number().int(), y: z.number().int() }).nullable() }),
    async ({ ws: workspaceId, slug, artboardId, position }, root) => {
      await store.moveArtboard(root, slug, artboardId, position);
      await inbox.ownWrite(workspaceId, root, slug, "design.json").catch(() => {});
      return {};
    },
  );

  handle(
    "dc.resizeArtboard",
    design.extend({ artboardId: slugSchema, width: z.number().int().min(160).max(4096) }),
    async ({ ws: workspaceId, slug, artboardId, width }, root) => {
      await store.resizeArtboard(root, slug, artboardId, width);
      await inbox.ownWrite(workspaceId, root, slug, "design.json").catch(() => {});
      return {};
    },
  );

  // A keep or an undo changes the pages and design.json together: an agent in a turn on the design may be writing them, so neither goes ahead then.
  async function refuseWhileWorking(workspaceId: string, root: string, slug: string): Promise<void> {
    if (await inbox.busyOn(workspaceId, root, slug)) {
      throw coded("action_failed", "[agent_busy] An agent is working on this design right now. Try again once it has finished, or stop it first.");
    }
  }

  handle("dc.keepArtboard", design.extend({ artboardId: slugSchema }), async ({ ws: workspaceId, slug, artboardId }, root) => {
    await refuseWhileWorking(workspaceId, root, slug);
    const kept = await store.keepArtboard(root, slug, artboardId, deps.now());
    await inbox.ownWrite(workspaceId, root, slug, "design.json").catch(() => {});
    return kept;
  });

  handle("dc.undoKeep", design.extend({ undoId: z.string().max(40) }), async ({ ws: workspaceId, slug, undoId }, root) => {
    await refuseWhileWorking(workspaceId, root, slug);
    const restored = await store.undoKeep(root, slug, undoId);
    await inbox.ownWrite(workspaceId, root, slug, "design.json").catch(() => {});
    return restored;
  });

  handle("dc.saveTweaks", design.extend({ values: z.record(z.string(), tweakValueSchema) }), async ({ ws: workspaceId, slug, values }, root) => {
    const saved = await store.saveTweaks(root, slug, values);
    await inbox.ownWrite(workspaceId, root, slug, "tweaks").catch(() => {});
    return saved;
  });

  handle("dc.rename", design.extend({ title: z.string().trim().min(1).max(200) }), async ({ ws: workspaceId, slug, title }, root) => {
    const renamed = await store.renameDesign(root, slug, title);
    await inbox.ownWrite(workspaceId, root, slug, "design.json").catch(() => {});
    return renamed;
  });

  handle("dc.trash", design, async ({ slug }, root) => store.trashDesign(root, slug, deps.now()));

  handle("dc.export", design.extend({ offset, transfer }), async ({ slug, offset: at, transfer: id }, root) =>
    exports.piece(id, at, async () => {
      const { fileName, zip } = await store.exportDesign(root, slug);
      return { text: zip.toString("base64"), meta: { fileName } };
    }),
  );

  handle("dc.exportHtml", design.extend({ offset, transfer }), async ({ slug, offset: at, transfer: id }, root) =>
    exports.piece(id, at, async () => {
      const { fileName, html } = await store.exportDesignHtml(root, slug);
      return { text: html, meta: { fileName } };
    }),
  );

  handle("dc.import.begin", ws, async () => ({ id: uploads.begin() }));
  handle("dc.import.part", ws.extend({ id: z.string(), part: z.string() }), async ({ id, part }) => {
    uploads.append(id, part);
    return {};
  });
  handle("dc.import.commit", ws.extend({ id: z.string() }), async ({ id }, root) =>
    store.importDesign(root, Buffer.from(uploads.take(id), "base64"), deps.cli),
  );

  // Pictures come the same way, and are stored under .briefs/ with a name the worker chooses (worker/images.ts).
  handle("dc.image.begin", ws, async () => ({ id: imageUploads.begin() }));
  handle("dc.image.part", ws.extend({ id: z.string(), part: z.string() }), async ({ id, part }) => {
    imageUploads.append(id, part);
    return {};
  });
  handle("dc.image.commit", ws.extend({ id: z.string() }), async ({ id }, root) => storeImage(root, imageUploads.take(id), deps.now()));
  handle("dc.image.discard", ws.extend({ image: imageName }), async ({ image }, root) => {
    await discardImage(root, image);
    return {};
  });

  handle("dc.watch", ws, async ({ ws: workspaceId }, root) => {
    if (!unwatch.has(workspaceId)) {
      unwatch.set(
        workspaceId,
        watchRoot(root, (paths) => {
          const { slugs, list } = summarizePaths(paths);
          orca.panels.post("dc.changed", { ws: workspaceId, slugs, list });
          // A change to the list of designs, or to nothing in particular, looks at them all; the status is refreshed no more often than the inbox allows.
          inbox.filesChanged(workspaceId, list || slugs.length === 0 ? null : new Set(slugs));
        }),
      );
    }
    return {};
  });

  handle("dc.agents", ws.extend({ slug: slugSchema.optional() }), async ({ ws: workspaceId, slug }, root) => ({
    rows: (await agents.listAgents(host, workspaceId)).filter((row) => row.agent !== null && row.terminalId !== null),
    preferred: slug ? ((await store.readDesignAgents(root))[slug] ?? null) : null,
    nativePicker: host.has?.(agents.NATIVE_PICKER_METHOD) === true,
    // The name the panel shows for the workspace ("project · name"), not the worktree's folder.
    workspaceName: workspaceDisplayName((await listWorkspaceRows(host)).find((row) => row.id === workspaceId)),
  }));

  // The agent is looked up again, so Stop never reaches a terminal the panel only remembers.
  // Only the agent on the design (the request's terminal, or the design's recorded author) is ever stopped.
  handle("dc.stop", ws, async ({ ws: workspaceId }, root) => {
    const target = await inbox.stopTarget(workspaceId, root);
    const answer = await stopAgent(host, target ? [target] : [], deps.now(), (message) => coded("action_failed", message));
    if (!answer.blocked) return answer;
    // Orca would not bring the agent's workspace to the front: say which one to open.
    return { ...answer, workspace: workspaceDisplayName((await listWorkspaceRows(host)).find((row) => row.id === workspaceId)) };
  });

  handle("dc.openManifest", design, async ({ ws: workspaceId, slug }, root) => {
    const { cwd } = await resolveWorkspace(host, workspaceId);
    const file = path.join(designDir(root, slug), MANIFEST_FILE);
    // A design folder that is a link out of design/ must not open whatever it points at.
    await assertInsideDesign(root, file);
    await host.call("editor.open", { workspaceId, path: path.relative(cwd, file) });
    return {};
  });

  handle(
    "dc.send",
    ws.extend({
      slug: slugSchema.optional(),
      kind: requestKind,
      text: z.string().min(1).max(200_000),
      terminalId: z.string().min(1).optional(),
      image: imageName.optional(),
    }),
    async ({ ws: workspaceId, slug, kind, text, terminalId, image }, root) => {
      if (image) await requireImage(root, image);
      // A send that fails keeps the picture: the send sheet stays open for another try with the same request. The frame
      // removes it when the person gives up (dc.image.discard), and one nobody removed is swept after a day.
      const sent = await agents.send(host, { workspaceId, root, cwd: (await resolveWorkspace(host, workspaceId)).cwd, slug: slug ?? null, kind, text, terminalId }, deps.now());
      if (image) await claimImage(root, image);
      return sent;
    },
  );

  const launchChoice = { agent: z.string().min(1).max(64).optional(), nativePicker: z.boolean().optional() };
  handle(
    "dc.launch",
    design.extend({
      kind: requestKind,
      text: z.string().min(1).max(200_000),
      ...launchChoice,
    }),
    async ({ ws: workspaceId, ...input }, root, signal) =>
      agents.launch(host, { ...input, workspaceId, root, cwd: (await resolveWorkspace(host, workspaceId)).cwd, signal }, deps.now()),
  );

  handle(
    "dc.start",
    ws
      .extend({ brief: z.string().trim().max(20_000), kind: designKindSchema.optional(), image: imageName.optional(), url: startUrl.optional(), ...launchChoice })
      // Words, a screenshot or an address is enough; one of them is needed.
      .refine((input) => input.brief !== "" || input.image !== undefined || input.url !== undefined, { message: "brief: Say what the design should be, or add a screenshot or an address", path: ["brief"] }),
    async ({ ws: workspaceId, brief, kind, image, url, ...choice }, root, signal) => {
      if (image) await requireImage(root, image);
      // A start that fails keeps the picture for another try from the send sheet, as dc.send does.
      const result = await agents.start(
        host,
        { ...choice, workspaceId, root, cwd: (await resolveWorkspace(host, workspaceId)).cwd, text: newDesignPrompt(brief, kind, { image, url }), signal, cli: deps.cli },
        deps.now(),
      );
      if (image) await (result.cancelled ? discardImage(root, image) : claimImage(root, image)).catch(() => {});
      return result;
    },
  );

  // Where the agent is, what it is drawing, and what needs the person (see shared/inbox.ts).
  handle("dc.status", ws, async ({ ws: workspaceId }, root) => (await inbox.snapshot(workspaceId, root)).status);
  handle("dc.opened", design, async ({ ws: workspaceId, slug }, root) => inbox.opened(workspaceId, root, slug));
  handle("dc.designState", design.extend({ since: z.number().min(0).optional() }), async ({ ws: workspaceId, slug, since }, root) =>
    inbox.designState(workspaceId, root, slug, since),
  );
  handle("dc.rounds", design, async ({ slug }, root) => inbox.rounds(root, slug));

  registerHome(orca, handle as never, inbox, deps.cli);

  return () => {
    removed.dispose();
    inbox.stop();
    for (const stop of unwatch.values()) stop();
    unwatch.clear();
  };
}
