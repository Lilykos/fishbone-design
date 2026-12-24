// Ported from paseo-design-canvas 0.4.1 (MIT, © 2026 961853266hyt).
import { z } from "../vendor/zod.js";
import { tweaksListSchema } from "./tweaks";

/** Everything the plugin reads or writes lives under this folder of the workspace. */
export const DESIGN_DIR = "fishbone-design";
/** Older names of that folder, newest first. A canvas found under one is used there until an explicit open renames it (worker/paths.ts migrateCanvas). */
export const LEGACY_DESIGN_DIRS = ["orcanvas", "design"] as const;
/** Marks a workspace that uses the canvas; its agents get the design tools. */
export const CANVAS_FILE = "canvas.json";
export const MANIFEST_FILE = "design.json";
export const COMMENTS_FILE = "comments.json";
export const README_FILE = "README.md";
/** Deleted designs are moved here, so a deletion can be undone by moving the folder back. */
export const TRASH_DIR = ".trash";

/** Artboard sizes in CSS pixels. A design may use any size; these are the presets agents are told about. */
export const SIZE_PRESETS = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 834, height: 1194 },
  mobile: { width: 390, height: 844 },
} as const;

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Control characters, newlines and tabs included: a design's text that the agent reads on one line must have none (T04). */
export const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

export function isOneLine(text: string): boolean {
  return !CONTROL_CHARS.test(text);
}

export const slugSchema = z
  .string()
  .regex(SLUG, "Use lowercase letters, digits and dashes, starting with a letter or digit (at most 63)");

export const designKindSchema = z.enum(["prototype", "wireframe", "one-pager", "slides", "other"]);
export type DesignKind = z.infer<typeof designKindSchema>;

export const artboardSchema = z.object({
  id: slugSchema,
  title: z.string().min(1).max(120),
  /** An HTML file next to design.json. */
  file: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*\.html$/, "An .html file name in the design folder, without a path"),
  width: z.number().int().min(160).max(4096),
  /** A fixed screen height; omit it to show the whole page at its own height. */
  height: z.number().int().min(120).max(8192).optional(),
  /** Variants of one screen share a group and sit side by side in one row. */
  group: z.string().min(1).max(120).optional(),
  /** Where the user dragged the artboard on the canvas; without these it is laid out automatically. */
  x: z.number().int().min(-1_000_000).max(1_000_000).optional(),
  y: z.number().int().min(-1_000_000).max(1_000_000).optional(),
});
export type Artboard = z.infer<typeof artboardSchema>;

/** The most artboards a design can have. */
export const MAX_ARTBOARDS = 48;

export const manifestSchema = z
  .object({
    version: z.literal(1),
    title: z.string().min(1).max(200),
    kind: designKindSchema,
    description: z.string().max(4000).optional(),
    artboards: z.array(artboardSchema).min(1).max(MAX_ARTBOARDS),
    /** Controls the canvas shows beside the design, each driving a CSS custom property. */
    tweaks: tweaksListSchema.optional(),
  })
  .superRefine((manifest, ctx) => {
    const ids = new Set<string>();
    const files = new Set<string>();
    manifest.artboards.forEach((artboard, index) => {
      if (ids.has(artboard.id)) {
        ctx.addIssue({ code: "custom", path: ["artboards", index, "id"], message: `Duplicate artboard id ${artboard.id}` });
      }
      if (files.has(artboard.file)) {
        ctx.addIssue({ code: "custom", path: ["artboards", index, "file"], message: `Two artboards use ${artboard.file}` });
      }
      ids.add(artboard.id);
      files.add(artboard.file);
    });
  });
export type Manifest = z.infer<typeof manifestSchema>;

/**
 * Two artboard files whose names differ only by case (or by how an accent is encoded): on macOS and Windows they are one file, so a design that lists both
 * cannot be drawn as it reads. Returns the first such pair, or null. A design already on disk is still read (the schema allows it).
 */
export function caseClash(files: readonly string[]): [string, string] | null {
  const seen = new Map<string, string>();
  for (const file of files) {
    // macOS also treats a composed é and an e with a combining accent as one name.
    const key = file.normalize("NFC").toLowerCase();
    const other = seen.get(key);
    if (other !== undefined && other !== file) return [other, file];
    seen.set(key, file);
  }
  return null;
}

export const rectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});
export type Rect = z.infer<typeof rectSchema>;

/**
 * An area a comment points at, in the page's own CSS px from its top-left corner. A box under 1 px has nothing to
 * show, and nothing drawn on a page reaches past a million.
 */
export const regionSchema = z.object({
  x: z.number().min(0).max(1_000_000),
  y: z.number().min(0).max(1_000_000),
  width: z.number().min(1).max(1_000_000),
  height: z.number().min(1).max(1_000_000),
});
export type Region = z.infer<typeof regionSchema>;

/** Where a comment points. Found again by `dcId`, then `path`, then the remembered position. */
export const anchorSchema = z.object({
  artboardId: slugSchema,
  /** The element's `data-dc-id`, when the agent gave it one. */
  dcId: z.string().max(120).optional(),
  /** A CSS selector from the body, e.g. `body > main:nth-of-type(1) > button:nth-of-type(2)`. */
  path: z.string().max(2000),
  tag: z.string().max(40),
  /** The start of the element's text. */
  text: z.string().max(200),
  /** The start of the element's HTML. */
  html: z.string().max(1200),
  /** The element's box in the page when the comment was written. */
  rect: rectSchema,
  /**
   * Set when the comment is on an area the person dragged out, which may hold no element or several. The fields
   * above then describe the smallest element that contains the area's centre, so what reads an anchor still works.
   */
  region: regionSchema.optional(),
});
export type Anchor = z.infer<typeof anchorSchema>;

const PX = "-?\\d+(?:\\.\\d+)?px";
const SIZE = "\\d+(?:\\.\\d+)?px";

/**
 * The inline style a move or resize writes: `translate` for elements in the page's flow, `left` and
 * `top` for positioned ones, and `width` and `height` for a resize. An empty string removes the property.
 */
export const moveStyleSchema = z
  .object({
    translate: z.string().regex(new RegExp(`^(?:|${PX} ${PX})$`)),
    left: z.string().regex(new RegExp(`^(?:|${PX})$`)),
    top: z.string().regex(new RegExp(`^(?:|${PX})$`)),
    width: z.string().regex(new RegExp(`^(?:|${SIZE})$`)),
    height: z.string().regex(new RegExp(`^(?:|${SIZE})$`)),
  })
  .partial()
  .refine((style) => Object.keys(style).length > 0, "Nothing to change");
export type MoveStyle = z.infer<typeof moveStyleSchema>;

/**
 * One text node in a page, found the way the browser built it: the nearest element with a
 * data-dc-id (or <body>), then element children by position, then the text node by position
 * among that element's text nodes.
 */
export const textTargetSchema = z.object({
  dcId: z.string().min(1).max(120).optional(),
  path: z.array(z.number().int().min(0).max(100_000)).max(64),
  index: z.number().int().min(0).max(100_000),
});
export type TextTarget = z.infer<typeof textTargetSchema>;

/** Text an edit may write; a page's text node is rarely longer. */
export const editTextSchema = z.string().max(20_000);

export const commentStatusSchema = z.enum(["pending", "sent", "resolved"]);
export type CommentStatus = z.infer<typeof commentStatusSchema>;

/** The most entries a comment keeps of its back-and-forth; the oldest are dropped past it (worker/store.ts reopenComment). */
export const THREAD_LIMIT = 20;

/** One line of the exchange on a reopened comment: what the agent said it did, or what the person answered. */
export const threadEntrySchema = z.object({
  by: z.enum(["agent", "you"]),
  text: z.string().max(2000),
  at: z.number(),
});
export type ThreadEntry = z.infer<typeof threadEntrySchema>;

/** Where a design's comment images live: <slug>/.comments/<comment id>-<n>.<ext>, named by the worker (worker/images.ts). */
export const COMMENTS_DIR = ".comments";
/** The most images a comment carries, the largest each may be, and the types the worker accepts (checked on the bytes, never SVG). */
export const COMMENT_IMAGE_LIMIT = 3;
export const COMMENT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const COMMENT_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
/** The only form of a comment image's file name. */
export const COMMENT_IMAGE_NAME = /^(c-[a-z0-9]{4,32})-([1-9]\d?)\.(png|jpg|webp|gif)$/;
/** Why a picked, pasted or dropped file can't go on a comment, or null when it can (the worker checks the bytes again). */
export function commentImageProblem(file: { type: string; size: number }): "type" | "size" | "empty" | null {
  if (!(COMMENT_IMAGE_TYPES as readonly string[]).includes(file.type)) return "type";
  if (file.size === 0) return "empty";
  if (file.size > COMMENT_IMAGE_MAX_BYTES) return "size";
  return null;
}
export const commentImageSchema = z.string().max(64).regex(COMMENT_IMAGE_NAME, "A comment image's file name");

export const commentSchema = z.object({
  id: z.string().regex(/^c-[a-z0-9]{4,32}$/),
  /** Shown on the pin; never reused within a design. */
  number: z.number().int().min(1),
  body: z.string().min(1).max(4000),
  anchor: anchorSchema,
  status: commentStatusSchema,
  createdAt: z.number(),
  sentAt: z.number().optional(),
  resolvedAt: z.number().optional(),
  /** What the agent says it changed. */
  resolution: z.string().max(2000).optional(),
  /** The exchange before the latest round, oldest first: set when a resolved comment is reopened. */
  thread: z.array(threadEntrySchema).max(THREAD_LIMIT).optional(),
  /** The pictures the person attached: file names in the design's .comments/ folder, at most COMMENT_IMAGE_LIMIT. */
  images: z.array(commentImageSchema).max(COMMENT_IMAGE_LIMIT).optional(),
});
export type Comment = z.infer<typeof commentSchema>;

export const commentsFileSchema = z.object({
  version: z.literal(1),
  nextNumber: z.number().int().min(1),
  comments: z.array(commentSchema),
});
export type CommentsFile = z.infer<typeof commentsFileSchema>;

export const EMPTY_COMMENTS: CommentsFile = { version: 1, nextNumber: 1, comments: [] };

export const canvasFileSchema = z.looseObject({
  version: z.literal(1),
  /** The agent that created each design, so the home screen can return to its chat. */
  agents: z.record(z.string(), z.string()).optional(),
});

/** Open comments are the ones the agent still has to act on. */
export function isOpen(comment: Comment): boolean {
  return comment.status !== "resolved";
}

/** Opening this file shows the canvas: Orca's custom editor takes `.design.json`. */
export const CANVAS_ENTRY = "canvas.design.json";
/** Each prompt the canvas sends an agent is written here first, inside the design's folder. */
export const REQUESTS_DIR = ".requests";
/** The pages as they were before each round of changes; inside a design's folder, written by the worker, never part of the design (worker/snapshots.ts). */
export const SNAPSHOTS_DIR = ".snapshots";
/** Pictures a new design starts from (a screenshot the person gave), written by the worker; never a design (worker/images.ts). */
export const BRIEFS_DIR = ".briefs";
/** The agent CLI, relative to design/. */
export const CLI_FILE = ".canvas/dc.mjs";
