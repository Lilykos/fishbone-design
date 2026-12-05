// Live thumbnails: each is a scaled frame of the design's first artboard, loaded when it scrolls into view
// and dropped when it scrolls out, so a long list never holds 200 live frames.
import type { HomeDesign } from "../shared/protocol";
import { readChunks } from "../editor/api";
import { buildPreviewSrcdoc } from "../editor/runtime";
import { describeDesignError } from "../editor/errors";
import { t } from "../editor/i18n";
import { el, icon } from "./home-dom";

const request = (name: string, input: unknown) => orca.plugin.request(name as never, input as never) as Promise<any>;

const observer = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const thumb = entry.target as HTMLElement;
    thumb.dataset.in = entry.isIntersecting ? "1" : "";
    if (!entry.isIntersecting) {
      thumb.querySelector("iframe")?.remove();
      continue;
    }
    // A hidden thumbnail has no width to scale to: it stays observed and is tried again when it shows.
    if (thumb.clientWidth === 0 || thumb.querySelector("iframe")) continue;
    void loadCover(thumb);
  }
});

type Cover = { text: string; width: number };
// Fetched cover HTML, keyed by design and update time: a view switch never downloads a cover twice. At most COVER_CAP, least recently used first out.
const COVER_CAP = 40;
const covers = new Map<string, Promise<Cover | null>>();
export const coverKey = (design: HomeDesign): string => `${design.ws}/${design.slug}/${design.updatedAt}`;

function fetchCover(ws: string, slug: string, key: string): Promise<Cover | null> {
  let cover = covers.get(key);
  if (cover) {
    covers.delete(key);
    covers.set(key, cover);
  } else {
    cover = readChunks((offset, transfer) => request("dc.cover", { ws, slug, offset, ...(transfer ? { transfer } : {}) })).then(({ text, last }) => (text && last.width ? { text, width: last.width } : null));
    covers.set(key, cover);
    for (const old of covers.keys()) {
      if (covers.size <= COVER_CAP) break;
      covers.delete(old);
    }
    // A cover that failed or came back empty is forgotten, so the next render asks again.
    cover.then(
      (found) => {
        if (!found) covers.delete(key);
      },
      () => covers.delete(key),
    );
  }
  return cover;
}

/** Covers of designs that are gone or have changed since are dropped. */
export function keepCovers(designs: readonly HomeDesign[]): void {
  const live = new Set(designs.map(coverKey));
  for (const key of covers.keys()) if (!live.has(key)) covers.delete(key);
}

/** Sizes a thumbnail's frame to its box: scaled to fit the width, centred, as tall as the box once scaled. */
function placeFrame(frame: HTMLIFrameElement, thumb: HTMLElement): void {
  const width = Number(frame.dataset.width);
  // A hidden thumbnail has no width to scale to; it is placed when the list resizes after it shows.
  if (!width || thumb.clientWidth === 0) return;
  // A narrow artboard is never scaled up; it is centred on the muted thumbnail background.
  const scale = Math.min(1, thumb.clientWidth / width);
  frame.style.width = `${width}px`;
  // The frame is as tall as the thumbnail's box once scaled, so it fits a card, a row and a mini row alike.
  frame.style.height = `${Math.ceil(thumb.clientHeight / scale)}px`;
  frame.style.left = `${Math.max(0, (thumb.clientWidth - width * scale) / 2)}px`;
  frame.style.transform = `scale(${scale})`;
}

// The columns stretch as the sidebar resizes, so every loaded frame is placed again from its box (one pass per frame).
let placing: number | null = null;
const resizes = new ResizeObserver(() => {
  if (placing !== null) return;
  placing = requestAnimationFrame(() => {
    placing = null;
    for (const frame of document.querySelectorAll<HTMLIFrameElement>(".thumb > iframe")) placeFrame(frame, frame.parentElement as HTMLElement);
  });
});
export const watchSize = (node: Element): void => resizes.observe(node);

async function loadCover(thumb: HTMLElement, retried = false): Promise<void> {
  const { ws, slug, key } = thumb.dataset;
  // A design that can't be read has no cover: its thumbnail is the warning mark.
  if (!ws || !slug || !key || thumb.dataset.loading || thumb.dataset.broken) return;
  if (thumb.clientWidth === 0) return;
  thumb.dataset.loading = "1";
  try {
    const cover = await fetchCover(ws, slug, key);
    // Gone, scrolled out, hidden, or replaced by a newer cover while it loaded: the observer asks again when it is in view.
    if (!cover || !thumb.isConnected || thumb.dataset.in !== "1" || thumb.dataset.key !== key || thumb.querySelector("iframe") || thumb.clientWidth === 0) return;
    const frame = el("iframe");
    // Drawn, never run: an empty sandbox (no script, forms or navigation) under the preview policy, as the drawing checklist does.
    frame.setAttribute("sandbox", "");
    frame.setAttribute("scrolling", "no");
    frame.tabIndex = -1;
    frame.dataset.width = String(cover.width);
    // The frame fades in once the cover has drawn; until then the title placeholder shows.
    frame.addEventListener("load", () => frame.classList.add("on"));
    placeFrame(frame, thumb);
    // The preview document never scrolls.
    frame.srcdoc = buildPreviewSrcdoc(cover.text);
    thumb.append(frame);
  } catch {
    // A design whose cover can't be read still opens.
  } finally {
    delete thumb.dataset.loading;
    // The cover changed while this one loaded (a design being drawn): the thumbnail would stay blank, so it loads the new one once.
    if (thumb.isConnected && thumb.dataset.in === "1" && thumb.dataset.key !== key && !thumb.querySelector("iframe") && !retried) void loadCover(thumb, true);
  }
}

/** A thumbnail box: the design's title on the muted background until its cover is drawn. */
export function makeThumb(): HTMLElement {
  const thumb = el("span", "thumb");
  thumb.append(el("span", "ph"));
  observer.observe(thumb);
  return thumb;
}

export function dropThumb(thumb: HTMLElement): void {
  observer.unobserve(thumb);
}

function warnMark(reason: string): HTMLElement {
  const mark = el("span", "warn");
  mark.innerHTML = icon("warn", 20);
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", t("designUnreadable"));
  mark.title = reason;
  return mark;
}

/** Points the thumbnail at the design as it is now: a changed design loads its new cover; one that can't be read shows a warning mark instead. */
export function updateThumb(thumb: HTMLElement, design: HomeDesign): void {
  const key = coverKey(design);
  thumb.dataset.broken = design.error ? "1" : "";
  thumb.querySelector(".ph")!.textContent = design.title;
  if (thumb.dataset.key !== key) {
    // The design changed since the frame was built: the next time it is in view it loads the new cover.
    thumb.querySelector("iframe")?.remove();
    thumb.dataset.ws = design.ws;
    thumb.dataset.slug = design.slug;
    thumb.dataset.key = key;
    if (thumb.dataset.in === "1") void loadCover(thumb);
  }
  thumb.querySelector(".warn")?.remove();
  if (design.error) {
    thumb.querySelector("iframe")?.remove();
    thumb.append(warnMark(design.error));
  }
}

/** Why a design can't be read, in the words of the panel ("Can't be read. design.json has a syntax error."). */
export const unreadableLine = (error: string): string => t("panelUnreadable", { reason: describeDesignError(error) });
