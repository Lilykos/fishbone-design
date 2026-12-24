// Ported from paseo-design-canvas 0.4.1 (MIT, © 2026 961853266hyt).
import { z } from "../vendor/zod.js";
import { commentStatusSchema, editTextSchema, isOneLine, moveStyleSchema, rectSchema, regionSchema, type TextTarget, textTargetSchema } from "./design";

/** Every message carries this marker, so the canvas ignores whatever else a design posts. */
export const PROTOCOL_MARK = "design-canvas/1";

/** The biggest PNG the canvas takes from a page. */
export const MAX_CAPTURE_BYTES = 64 * 1024 * 1024;

/** Move selects and drags elements, Hand pans, Comment pins comments, Preview clicks through the prototype. */
export const canvasModeSchema = z.enum(["move", "hand", "comment", "preview"]);
export type CanvasMode = z.infer<typeof canvasModeSchema>;

/** A picked string that goes into an agent's request, so it is one line (T04). */
const pickedLine = (max: number) => z.string().max(max).refine(isOneLine, "One line, without control characters");

/**
 * What the runtime reports about a picked element; the canvas adds the artboard id. The html keeps its
 * line breaks (outerHTML has them) and is not written into a request, so only other control characters are refused.
 */
export const pickedSchema = z.object({
  dcId: pickedLine(120).optional(),
  path: pickedLine(2000),
  tag: pickedLine(40),
  text: pickedLine(200),
  html: z.string().max(1200).refine((html) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(html), "No control characters other than line breaks and tabs"),
  /** In page coordinates. */
  rect: rectSchema,
  /** A box the person dragged: the area the comment is on, in page px. The fields above are the element under its centre. */
  region: regionSchema.optional(),
});
export type Picked = z.infer<typeof pickedSchema>;

export const pinSchema = z.object({
  id: z.string(),
  number: z.number().int(),
  status: commentStatusSchema,
  dcId: z.string().optional(),
  path: z.string(),
  rect: rectSchema,
  /** An area comment: the pin sits at its top-left corner, and its outline shows while the comment is selected. */
  region: regionSchema.optional(),
});
export type Pin = z.infer<typeof pinSchema>;

export type ToRuntime =
  | { mark: typeof PROTOCOL_MARK; type: "mode"; mode: CanvasMode }
  | { mark: typeof PROTOCOL_MARK; type: "pins"; pins: Pin[]; selectedId: string | null; /** The Pin colour setting, for unsent comments. */ pendingColor?: string }
  | { mark: typeof PROTOCOL_MARK; type: "guides"; on: boolean }
  /** The canvas zoom, so pins and outlines keep their size on screen. */
  | { mark: typeof PROTOCOL_MARK; type: "zoom"; zoom: number; whole?: boolean; open?: boolean }
  | { mark: typeof PROTOCOL_MARK; type: "clear-selection" }
  /** Comment mode: pick the parent of the picked element, or go back down to the child. */
  | { mark: typeof PROTOCOL_MARK; type: "pick-step"; dir: "parent" | "child" }
  /** Sets inline style on a named element, for undo and redo. */
  | { mark: typeof PROTOCOL_MARK; type: "set-style"; dcId: string; style: Record<string, string> }
  /** Sets a text node's text, for undo and redo. */
  | { mark: typeof PROTOCOL_MARK; type: "set-text"; target: TextTarget; text: string }
  /** The Tweaks panel's variables, to count what each drives and to light up tweaks on hover; [] when it is closed. */
  | { mark: typeof PROTOCOL_MARK; type: "tweak-scan"; names: string[]; labels?: Record<string, string> }
  /** Outline what this variable drives and fade the rest; null stops. */
  | { mark: typeof PROTOCOL_MARK; type: "tweak-show"; name: string | null }
  /** CSS custom properties on the page's root; "" removes one so the page's own value applies. */
  | { mark: typeof PROTOCOL_MARK; type: "tweaks"; vars: Record<string, string> }
  /** The pointer is over the canvas, not this page; iframes do not always hear it leave. */
  | { mark: typeof PROTOCOL_MARK; type: "clear-hover" }
  /** Draw the page as a PNG of `width` × `height` px (the artboard's whole size) at `scale` times; answered with "captured" or "capture-failed". */
  | { mark: typeof PROTOCOL_MARK; type: "capture"; id: string; width: number; height: number; scale: number }
  /** Run the Checks tab's checks on this page; it answers with a `checks` message. */
  | { mark: typeof PROTOCOL_MARK; type: "checks-run" }
  /** Outline the element a Checks finding is about, for a moment. */
  | { mark: typeof PROTOCOL_MARK; type: "checks-show"; dcId?: string; path: string };

/** A message to the runtime before the marker is added. */
export type RuntimeCommand = ToRuntime extends infer Message
  ? Message extends ToRuntime
    ? Omit<Message, "mark">
    : never
  : never;

/**
 * One thing the Checks tab found. The page reports facts (numbers and the words of an element); the canvas writes the
 * sentence, so nothing a page says is shown as anything but text. Counts and lengths are capped as for a pick.
 */
const factCount = z.number().int().min(0).max(100000);
const checkFinding = <K extends string, S extends z.ZodRawShape>(kind: K, shape: S) => z.object({ kind: z.literal(kind), picked: pickedSchema, ...shape });
export const checkFindingSchema = z.discriminatedUnion("kind", [
  /** Text under WCAG AA: `ratio` is what it has, `needed` what text of its size must have. */
  checkFinding("contrast", { text: pickedLine(120), ratio: z.number().finite().min(1).max(21), needed: z.union([z.literal(3), z.literal(4.5)]) }),
  /** An image, image button or role=img with no name; `name` is the file name when the page gives one. */
  checkFinding("no-alt", { what: z.enum(["image", "input", "role"]), name: pickedLine(120) }),
  /** The page is wider than its artboard (`page` against `view`); the element sticks out `over` px. `label` is empty when none is found. */
  checkFinding("overflow-x", { over: factCount, page: factCount, view: factCount, label: pickedLine(120) }),
  /** Text cut off by its own box, `cut` px of it along `axis`. */
  checkFinding("clipped", { text: pickedLine(120), cut: factCount, axis: z.enum(["x", "y"]) }),
]);
export type CheckFinding = z.infer<typeof checkFindingSchema>;
/** At most this many findings per artboard. */
export const MAX_CHECK_FINDINGS = 50;

const base = { mark: z.literal(PROTOCOL_MARK) };

/** Messages from a design's iframe. The design's own scripts can post too, so all of it is validated. */
export const fromRuntimeSchema = z.discriminatedUnion("type", [
  z.object({ ...base, type: z.literal("ready"), height: z.number() }),
  z.object({ ...base, type: z.literal("size"), height: z.number() }),
  /** `viewport` is the element's box in the iframe's viewport, for placing the comment box. */
  z.object({
    ...base,
    type: z.literal("pick"),
    picked: pickedSchema,
    viewport: rectSchema,
    /** Up to three labels, outermost first, ending with the picked element (Orca). */
    crumbs: z.array(z.string().max(120)).max(3).optional(),
  }),
  z.object({ ...base, type: z.literal("pin"), id: z.string(), viewport: rectSchema }),
  z.object({
    ...base,
    type: z.literal("wheel"),
    deltaX: z.number(),
    deltaY: z.number(),
    zoom: z.boolean(),
    x: z.number(),
    y: z.number(),
  }),
  /** Move tool at a small zoom: a press on the page selects the whole board, a double-click opens it. */
  z.object({ ...base, type: z.literal("board-press") }),
  /** A right-click on the page outside Preview, at this point of the page's viewport: the canvas opens the artboard's menu there. */
  z.object({ ...base, type: z.literal("board-menu"), x: z.number(), y: z.number() }),
  z.object({ ...base, type: z.literal("board-open") }),
  z.object({
    ...base,
    type: z.literal("key"),
    key: z.string().max(20),
    meta: z.boolean(),
    shift: z.boolean(),
  }),
  /** The page's window finished loading. The canvas sets a page once and its frame loads once: a load this does not answer is another page. */
  z.object({ ...base, type: z.literal("loaded") }),
  /** Space was pressed (`held` true) or let go (false) in the artboard, or the artboard lost focus while it was held. */
  z.object({ ...base, type: z.literal("space"), held: z.boolean() }),
  /** The Move tool moved a named element; `before` and `after` are its inline values. */
  z.object({ ...base, type: z.literal("moved"), dcId: z.string().min(1).max(120), before: moveStyleSchema, after: moveStyleSchema }),
  /** The selection's corner handle resized a named element; `before` and `after` are its inline width and height. */
  z.object({ ...base, type: z.literal("resized"), dcId: z.string().min(1).max(120), before: moveStyleSchema, after: moveStyleSchema }),
  /** The Move tool was pressed on something it cannot move. */
  z.object({ ...base, type: z.literal("selected") }),
  z.object({ ...base, type: z.literal("unmovable"), reason: z.enum(["no-id", "unit", "resize"]) }),
  /** The user finished editing a text node in the Move tool. */
  z.object({ ...base, type: z.literal("text-edited"), target: textTargetSchema, before: editTextSchema, after: editTextSchema }),
  /** How many elements of this page each listed variable drives. */
  z.object({ ...base, type: z.literal("tweak-uses"), counts: z.record(z.string().max(64), z.number().int().min(0)) }),
  /** The listed variables that drive the element under the pointer. */
  z.object({ ...base, type: z.literal("tweak-hover"), names: z.array(z.string().max(64)).max(40) }),
  /** A double click found no text the canvas can edit. */
  z.object({ ...base, type: z.literal("uneditable"), reason: z.enum(["no-text", "svg"]) }),
  /** Text editing started or ended; the canvas holds reloads of the page meanwhile. */
  z.object({ ...base, type: z.literal("editing"), on: z.boolean() }),
  /** The page drawn as a PNG, for the request with this id. The bytes are checked as a PNG by the canvas. */
  z.object({
    ...base,
    type: z.literal("captured"),
    id: z.string().max(80),
    width: z.number().int().min(1).max(32768),
    height: z.number().int().min(1).max(32768),
    // The iframe's ArrayBuffer is of another realm, so instanceof cannot tell it.
    bytes: z.custom<ArrayBuffer>((value) => Object.prototype.toString.call(value) === "[object ArrayBuffer]" && (value as ArrayBuffer).byteLength > 8 && (value as ArrayBuffer).byteLength <= MAX_CAPTURE_BYTES),
  }),
  /** The page could not be drawn whole; `text` is for logs, the canvas words the reason itself. */
  z.object({
    ...base,
    type: z.literal("capture-failed"),
    id: z.string().max(80),
    code: z.enum(["unsupported", "tainted", "too-large", "timeout", "failed"]),
    text: z.string().max(300).optional(),
  }),
  /**
   * What the Checks tab's checks found on this page, the worst first. `partial`: the page was too large to look at all of
   * in the time the checks have; `failed`: a check went wrong, so the findings say nothing about the page.
   */
  z.object({
    ...base,
    type: z.literal("checks"),
    findings: z.array(checkFindingSchema).max(MAX_CHECK_FINDINGS),
    partial: z.boolean().optional(),
    failed: z.boolean().optional(),
  }),
  /** A click on a link to another page of the design, e.g. `checkout.html`. */
  z.object({ ...base, type: z.literal("navigate"), file: z.string().max(200) }),
]);
export type FromRuntime = z.infer<typeof fromRuntimeSchema>;
