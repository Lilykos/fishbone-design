// The drawing checklist's previews: each finished artboard shows a small frame of its page, drawn but never run.
// The worker sends the page's HTML (dc.artboard, in chunks, as the canvas gets it); the panel puts it in an iframe with
// an empty sandbox under a policy with no script and no network (buildPreviewSrcdoc). Nothing in the page runs, nothing
// loads, and the frame is scaled down, so the panel never runs the artboard's own page. Pending and active artboards
// show the same box, empty, so the row keeps its height when the preview arrives.
import type { DrawingBoard } from "../shared/protocol";
import { readChunks } from "../editor/api";
import { buildPreviewSrcdoc } from "../editor/runtime";
import { t } from "../editor/i18n";
import { el } from "./home-dom";
import { PageCache } from "./page-cache";
import { MAX_PAGE_CHARS } from "../shared/page-budget";

const request = (name: string, input: unknown) => orca.plugin.request(name as never, input as never) as Promise<any>;

/** The box every preview fits in: an artboard keeps its aspect ratio inside it. */
export const PREVIEW_BOX = { width: 32, height: 22 } as const;

/**
 * How an artboard's page is drawn in the box: the scale that fits its width and, for a page of fixed height, its height too,
 * and the size of the frame that is scaled. A page of no fixed height (as tall as it needs to be) fills the box from its top.
 */
export function fitPreview(board: Pick<DrawingBoard, "width" | "height">): { scale: number; boxWidth: number; boxHeight: number; frameHeight: number } {
  const byWidth = PREVIEW_BOX.width / board.width;
  const scale = board.height === null ? byWidth : Math.min(byWidth, PREVIEW_BOX.height / board.height);
  return {
    scale,
    boxWidth: Math.round(board.width * scale * 10) / 10,
    boxHeight: board.height === null ? PREVIEW_BOX.height : Math.round(board.height * scale * 10) / 10,
    frameHeight: board.height ?? PREVIEW_BOX.height / scale,
  };
}

// The pages fetched so far, keyed by design, artboard and update time: a checklist that redraws never asks for a page twice.
// At most PAGES_CAP pages and about one largest page's worth of characters together (RR2-2), least recently used first out.
const PAGES_CAP = 60;
const pages = new PageCache<string>({ maxEntries: PAGES_CAP, maxChars: MAX_PAGE_CHARS, sizeOf: (html) => html.length });

/** What a preview is keyed by: the page's own version, or the design's time when an older worker sends none. */
const stampOf = (board: Pick<DrawingBoard, "version">, updatedAt: number): string => board.version ?? String(updatedAt);

function pageOf(ws: string, slug: string, artboardId: string, stamp: string): Promise<string | null> {
  return pages.get(`${ws}|${slug}|${artboardId}|${stamp}`, () =>
    readChunks((offset, transfer) => request("dc.artboard", { ws, slug, artboardId, offset, ...(transfer ? { transfer } : {}) })).then(({ text, last }) => (last.error || !text ? null : text)),
  );
}

/** An empty preview box for an artboard, sized to the artboard's aspect ratio. Call setPreview to fill it. */
export function previewSlot(board: Pick<DrawingBoard, "width" | "height">): HTMLElement {
  const slot = el("span", "bthumb");
  slot.setAttribute("aria-hidden", "true");
  const page = el("span", "pg");
  const fit = fitPreview(board);
  page.style.width = `${fit.boxWidth}px`;
  page.style.height = `${fit.boxHeight}px`;
  slot.append(page);
  slot.classList.add("empty");
  return slot;
}

/**
 * Shows an artboard's page in its slot once it is finished, and an empty box while it is not. The frame is made once and
 * kept: when the artboard is written again, the same frame gets the new page, so the preview doesn't blink.
 */
export function setPreview(slot: HTMLElement, ws: string, slug: string, updatedAt: number, board: DrawingBoard): void {
  const stamp = stampOf(board, updatedAt);
  const key = `${ws}|${slug}|${board.id}|${stamp}`;
  if (slot.dataset.key === key) return;
  slot.dataset.key = key;
  if (board.state !== "done") {
    slot.querySelector("iframe")?.remove();
    slot.classList.add("empty");
    return;
  }
  pageOf(ws, slug, board.id, stamp)
    .then((html) => {
      // Gone, or changed again while it loaded: the newer request paints instead.
      if (html === null || !slot.isConnected || slot.dataset.key !== key) return;
      let frame = slot.querySelector<HTMLIFrameElement>("iframe");
      if (!frame) {
        frame = makeFrame(board);
        slot.querySelector(".pg")!.append(frame);
        slot.classList.remove("empty");
      }
      frame.srcdoc = buildPreviewSrcdoc(html);
    })
    .catch(() => {
      // A page that can't be read keeps its empty box.
    });
}

function makeFrame(board: Pick<DrawingBoard, "title" | "width" | "height">): HTMLIFrameElement {
  const fit = fitPreview(board);
  const frame = el("iframe");
  frame.title = t("previewOf", { title: board.title });
  // An empty sandbox: no script, no forms, no same-origin access. The preview policy blocks the network as well.
  frame.setAttribute("sandbox", "");
  frame.setAttribute("scrolling", "no");
  frame.setAttribute("loading", "lazy");
  frame.tabIndex = -1;
  frame.style.width = `${board.width}px`;
  frame.style.height = `${fit.frameHeight}px`;
  frame.style.transform = `scale(${fit.scale})`;
  // The page fades in once it has drawn (the stylesheet turns the fade off for reduced motion).
  frame.addEventListener("load", () => frame.classList.add("on"));
  return frame;
}
