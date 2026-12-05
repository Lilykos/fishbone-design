// Ported from paseo-design-canvas 0.4.1 (MIT, © 2026 961853266hyt).
import type { Rect } from "../shared/design";

export const ROW_GAP = 160;
export const COLUMN_GAP = 96;
/** Room above each artboard for its title. */
export const LABEL_HEIGHT = 32;
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 4;
/** Shown until the page reports its own height. */
export const DEFAULT_PAGE_HEIGHT = 900;
export const MAX_PAGE_HEIGHT = 20_000;

export interface BoardSize {
  id: string;
  width: number;
  /** The fixed height, or the page's measured height. */
  height: number;
  group?: string;
  /** Where the user dragged it; such boards keep their spot and take no room in the rows. */
  x?: number;
  y?: number;
}

export interface Placed extends Rect {
  id: string;
}

/**
 * The widest a row of the automatic layout gets: three of the widest artboards, or 4000 px; with
 * the viewport's aspect (width / height), wider when that makes the layout's shape match it.
 */
export function maxRowWidth(boards: readonly BoardSize[], aspect?: number): number {
  const widest = Math.max(0, ...boards.map((board) => board.width));
  const base = Math.max(3 * widest + 2 * COLUMN_GAP, 4000);
  if (!aspect || boards.length === 0) return base;
  const cellW = widest + COLUMN_GAP;
  const cellH = Math.max(...boards.map((board) => board.height)) + ROW_GAP + LABEL_HEIGHT;
  const columns = Math.ceil(Math.sqrt((boards.length * aspect * cellH) / cellW));
  return Math.max(base, columns * cellW - COLUMN_GAP);
}

/** Space between two groups that share a row, so they still read as separate. */
const GROUP_GAP = COLUMN_GAP * 2;

/**
 * Lays artboards out in rows. A group's variants sit side by side and wrap onto further rows when
 * they would pass `maxRow`; small groups that fit share a row. Ungrouped artboards form one group.
 * Groups keep the order in which their first artboard appears in the manifest. (Orca: UP put each
 * group in one unbounded row, which made a 19-artboard design one very long strip.)
 */
export function layoutBoards(boards: readonly BoardSize[], maxRow = maxRowWidth(boards), labelSpace = LABEL_HEIGHT): Placed[] {
  const groups = new Map<string, BoardSize[]>();
  const pinned: Placed[] = [];
  for (const board of boards) {
    if (board.x !== undefined && board.y !== undefined) {
      pinned.push({ id: board.id, x: board.x, y: board.y, width: board.width, height: board.height });
      continue;
    }
    const key = board.group === undefined ? "\u0000ungrouped" : `group:${board.group}`;
    const group = groups.get(key);
    if (group) group.push(board);
    else groups.set(key, [board]);
  }
  const placed: Placed[] = [];
  // A row that starts a group draws that group's heading above its labels, which takes one more label's room;
  // a row that only continues a wrapped group has none.
  let y = 0;
  let x = 0;
  let tallest = 0;
  let started = false;
  let rowHeaded = false;
  const newRow = (headed: boolean) => {
    y += (started ? tallest + ROW_GAP : 0) + labelSpace * (headed ? 2 : 1);
    started = true;
    x = 0;
    tallest = 0;
  };
  const widthOf = (group: readonly BoardSize[]) =>
    group.reduce((sum, board) => sum + board.width, 0) + COLUMN_GAP * Math.max(0, group.length - 1);
  for (const group of groups.values()) {
    // A group joins the current row only when all of it fits there.
    const headed = group[0]!.group !== undefined;
    // A headed group never joins a row that has no room reserved for its heading.
    if (!started || (x > 0 && (x + GROUP_GAP + widthOf(group) > maxRow || (headed && !rowHeaded)))) {
      newRow(headed);
      rowHeaded = headed;
    } else if (x > 0) x += GROUP_GAP;
    let first = true;
    for (const board of group) {
      if (!first && x + board.width > maxRow) newRow(false);
      placed.push({ id: board.id, x, y, width: board.width, height: board.height });
      x += board.width + COLUMN_GAP;
      tallest = Math.max(tallest, board.height);
      first = false;
    }
    x -= COLUMN_GAP;
  }
  return [...placed, ...pinned];
}

/** A label's height on screen, with its padding. */
export const LABEL_SCREEN_PX = 24;

/**
 * World px to keep above each row so its labels (drawn at a constant size on screen) never sit on
 * the row above, however far out the canvas is zoomed.
 */
export function labelSpaceFor(zoom: number): number {
  return Math.max(LABEL_HEIGHT, Math.ceil(LABEL_SCREEN_PX / Math.max(zoom, MIN_ZOOM)));
}

/** The wrap width and label space of a layout that stays put while the zoom, mode or Fit change. */
export interface SettledLayout {
  maxRow: number;
  labelSpace: number;
}

/**
 * Settles the layout once per design (and viewport): the row width from the viewport's shape, and the label
 * space needed at half the design's Fit zoom (so labels stay clear of the row above a little past Fit). Zooming further in only leaves the rows a little roomier, so boards
 * never change place when the zoom does.
 */
export function settleLayout(boards: readonly BoardSize[], viewportW: number, viewportH: number): SettledLayout {
  const maxRow = maxRowWidth(boards, viewportW > 0 && viewportH > 0 ? viewportW / viewportH : undefined);
  const first = layoutBoards(boards, maxRow, LABEL_HEIGHT);
  const area = bounds(first);
  const zoom = area && viewportW > 0 && viewportH > 0 ? Math.max(fitView(area, viewportW, viewportH).zoom / 2, MIN_ZOOM) : 1;
  return { maxRow, labelSpace: labelSpaceFor(zoom) };
}

export interface LabelParts {
  title: string;
  size: string;
}

export interface FittedLabel {
  title: string;
  size: boolean;
}

/** Space between a label's parts, in screen px (UP's CSS gap). */
export const LABEL_GAP = 8;
/** A label gets at least this many screen px, overflowing into the gap between artboards when it must. */
export const LABEL_MIN_PX = 120;
/** However little room there is, this many characters of a title stay (then an ellipsis). */
export const LABEL_MIN_CHARS = 8;
/** A board with a Changed tag beside its name gives the tag the room, so its name may shrink further (then the number, only when even this does not fit). */
export const LABEL_MIN_CHARS_TAGGED = 3;

const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;

/** The user-perceived characters of a text, so an emoji, a ZWJ family or an accented letter is never split. */
export function graphemes(text: string): string[] {
  return segmenter ? [...segmenter.segment(text)].map((part) => part.segment) : Array.from(text);
}

/**
 * The room (screen px) a label may use: its artboard's width, but never under `LABEL_MIN_PX`, and
 * never past the next label in the same row (`nextPx` = distance to it; omit when none).
 */
export function labelRoom(artboardPx: number, nextPx?: number): number {
  const wanted = Math.max(artboardPx, LABEL_MIN_PX);
  return nextPx === undefined ? wanted : Math.min(wanted, nextPx);
}

/**
 * Which parts of an artboard's label fit in `maxPx`: the size goes first, then the title is cut
 * between characters with an ellipsis, but never below `minChars` characters. (Orca: UP's labels ran
 * into each other when zoomed out, cut surrogate pairs in half, and a narrow phone showed "Bo…".)
 */
export function fitLabel(parts: LabelParts, maxPx: number, measure: (text: string) => number, minChars = LABEL_MIN_CHARS): FittedLabel {
  const title = measure(parts.title);
  const size = LABEL_GAP + measure(parts.size);
  if (title + size <= maxPx) return { title: parts.title, size: true };
  if (title <= maxPx) return { title: parts.title, size: false };
  const chars = graphemes(parts.title);
  // A short title is kept whole: it is no longer than the floor itself.
  if (chars.length <= minChars) return { title: parts.title, size: false };
  const cutAt = (count: number) => `${chars.slice(0, count).join("").trimEnd()}…`;
  // The most characters that still fit with the ellipsis; the width only grows with the count.
  const floor = Math.min(Math.max(1, minChars), chars.length - 1);
  let low = floor;
  let high = chars.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(cutAt(middle)) <= maxPx) low = middle;
    else high = middle - 1;
  }
  return { title: cutAt(low), size: false };
}

export interface GroupHeading {
  group: string;
  count: number;
  /** The first artboard's left edge. */
  x: number;
  /** Top of the heading's slot: two label spaces above its row. */
  y: number;
}

/**
 * One heading per group (in manifest order), on the group's leftmost board in its first row. It counts
 * every board of the group, dragged ones included.
 */
export function groupHeadings(boards: readonly BoardSize[], placed: readonly Placed[], labelSpace: number): GroupHeading[] {
  const at = new Map(placed.map((rect) => [rect.id, rect]));
  const heads = new Map<string, GroupHeading>();
  for (const board of boards) {
    if (board.group === undefined) continue;
    const head = heads.get(board.group) ?? { group: board.group, count: 0, x: Infinity, y: Infinity };
    head.count += 1;
    heads.set(board.group, head);
    const rect = at.get(board.id);
    if (!rect || (board.x !== undefined && board.y !== undefined)) continue;
    const top = rect.y - 2 * labelSpace;
    if (top < head.y || (top === head.y && rect.x < head.x)) {
      head.y = top;
      head.x = rect.x;
    }
  }
  return [...heads.values()].filter((head) => Number.isFinite(head.x));
}

/** Screen px from a board's left edge to the next board's in the same row (undefined for the last). */
export function nextLabelPx(placed: readonly Placed[], id: string, zoom: number): number | undefined {
  const here = placed.find((rect) => rect.id === id);
  if (!here) return undefined;
  let nearest: number | undefined;
  for (const rect of placed) {
    if (rect.id === id || Math.abs(rect.y - here.y) > 1 || rect.x <= here.x) continue;
    if (nearest === undefined || rect.x < nearest) nearest = rect.x;
  }
  return nearest === undefined ? undefined : Math.max(0, (nearest - here.x) * zoom - LABEL_GAP);
}

export type BoardLabelFit = { mode: "text"; title: string; size: boolean } | { mode: "number" } | { mode: "hidden" };

/**
 * What a board's label shows in `room` screen px: its text (the size dropped first, the title cut to
 * no fewer than `minChars` characters), else only its number, else nothing (the label then stays
 * focusable and keeps its tooltip). Neighbouring labels never overlap because `room` stops at the next one.
 */
export function fitBoardLabel(parts: LabelParts, room: number, measure: (text: string) => number, number: string, minChars = LABEL_MIN_CHARS): BoardLabelFit {
  const chars = graphemes(parts.title);
  const floor = chars.length <= minChars ? parts.title : `${chars.slice(0, minChars).join("").trimEnd()}…`;
  if (measure(floor) <= room) return { mode: "text", ...fitLabel(parts, room, measure, minChars) };
  if (measure(number) <= room) return { mode: "number" };
  return { mode: "hidden" };
}

export const FORM_RANK = { text: 2, number: 1, hidden: 0 } as const;

/**
 * One label form per row: the poorest form any board of the row can show (words, else numbers, else none), and
 * the size only when every board that shows words has room for it.
 */
export function rowLabelCap(fits: readonly BoardLabelFit[]): { mode: BoardLabelFit["mode"]; size: boolean } {
  let mode: BoardLabelFit["mode"] = "text";
  let size = true;
  for (const fit of fits) {
    if (FORM_RANK[fit.mode] < FORM_RANK[mode]) mode = fit.mode;
    if (fit.mode === "text" && !fit.size) size = false;
  }
  return { mode, size };
}

export function bounds(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y - LABEL_HEIGHT));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export interface View {
  x: number;
  y: number;
  zoom: number;
}

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** Zooms to `zoom` keeping the world point under the viewport point (px, py) in place. */
export function zoomAt(view: View, zoom: number, px: number, py: number): View {
  const next = clampZoom(zoom);
  const worldX = (px - view.x) / view.zoom;
  const worldY = (py - view.y) / view.zoom;
  return { zoom: next, x: px - worldX * next, y: py - worldY * next };
}

/**
 * Fits `content` in a viewport of the given size, never above 100%. Content so tall that fitting it
 * would need the zoom floor is fitted to its width instead, top-aligned, so its top reads at a usable zoom.
 */
export function fitView(content: Rect | null, width: number, height: number, padding = 48): View {
  if (!content || width <= 0 || height <= 0) return { x: padding, y: padding, zoom: 1 };
  let zoom = clampZoom(
    Math.min(1, (width - padding * 2) / Math.max(content.width, 1), (height - padding * 2) / Math.max(content.height, 1)),
  );
  if (content.height * zoom > height) zoom = clampZoom(Math.min(1, (width - padding * 2) / Math.max(content.width, 1)));
  return {
    zoom,
    x: (width - content.width * zoom) / 2 - content.x * zoom,
    y: Math.max(padding, (height - content.height * zoom) / 2) - content.y * zoom,
  };
}

/** Centers `rect` (an element in world space) without changing the zoom. */
export function centerOn(view: View, rect: Rect, width: number, height: number): View {
  return {
    zoom: view.zoom,
    x: width / 2 - (rect.x + rect.width / 2) * view.zoom,
    y: height / 2 - (rect.y + rect.height / 2) * view.zoom,
  };
}

/**
 * The view that brings `rect` (in world coordinates) into the visible area by the least movement,
 * leaving `margin` px around it; the same view when it is already fully visible. A rect too big
 * for the area lines up its top-left corner with the margin.
 */
export function revealRect(view: View, rect: Rect, width: number, height: number, margin = 48): View {
  const left = view.x + rect.x * view.zoom;
  const top = view.y + rect.y * view.zoom;
  const w = rect.width * view.zoom;
  const h = rect.height * view.zoom;
  const shift = (start: number, size: number, room: number): number => {
    if (start >= 0 && start + size <= room) return 0;
    if (size + 2 * margin > room || start < 0) return margin - start;
    return room - margin - (start + size);
  };
  return { zoom: view.zoom, x: view.x + shift(left, w, width), y: view.y + shift(top, h, height) };
}

/**
 * The part of the world (in world coordinates) that a viewport of `width` × `height` px shows under `view`,
 * grown by `margin` viewports on every side. Null when the viewport has no size yet.
 */
export function worldRange(view: View, width: number, height: number, margin = 1): Rect | null {
  if (width <= 0 || height <= 0 || view.zoom <= 0) return null;
  return {
    x: (-view.x - width * margin) / view.zoom,
    y: (-view.y - height * margin) / view.zoom,
    width: (width * (1 + 2 * margin)) / view.zoom,
    height: (height * (1 + 2 * margin)) / view.zoom,
  };
}

/** Whether two rects overlap (touching edges do not count). */
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** Zoom steps for the + and − buttons, as in most design tools. */
export const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export function stepZoom(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((step) => step > zoom + 0.001) ?? MAX_ZOOM;
  return [...ZOOM_STEPS].reverse().find((step) => step < zoom - 0.001) ?? MIN_ZOOM;
}

/** The view after the viewport resized: same zoom, same world point under the centre. */
export function keepCenter(view: View, before: { width: number; height: number }, after: { width: number; height: number }): View {
  return { zoom: view.zoom, x: view.x + (after.width - before.width) / 2, y: view.y + (after.height - before.height) / 2 };
}

/**
 * After the viewport resized: keep the zoom. On each axis where the content was centred before and
 * still fits, centre it in the new viewport; otherwise keep the point at the centre (`keepCenter`), so
 * a deliberate pan is kept.
 */
export function keepCentered(view: View, content: Rect | null, before: { width: number; height: number }, after: { width: number; height: number }): View {
  const kept = keepCenter(view, before, after);
  if (!content) return kept;
  const axis = (pos: number, start: number, size: number, was: number, now: number, keptPos: number) => {
    const length = size * view.zoom;
    const middle = pos + start * view.zoom + length / 2;
    return Math.abs(middle - was / 2) <= 2 && length <= now ? now / 2 - start * view.zoom - length / 2 : keptPos;
  };
  return {
    zoom: view.zoom,
    x: axis(view.x, content.x, content.width, before.width, after.width, kept.x),
    y: axis(view.y, content.y, content.height, before.height, after.height, kept.y),
  };
}
