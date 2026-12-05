// One page's rendering budget (re-review S4), shared by the worker that enforces it (worker/inline.ts)
// and the canvas that words it (editor/errors.ts). The per-file limit is MAX_ASSET_BYTES in worker/inline.ts.

/** A page's own HTML, in characters. */
export const MAX_PAGE_SOURCE = 8 * 1024 * 1024;
/** What the page inlines, in bytes, counting every copy and the CSS that imports bring in. */
export const MAX_INLINED_BYTES = 24 * 1024 * 1024;
/** How many times the page refers to local files (images, stylesheets, imports, url()s). */
export const MAX_INLINED_FILES = 2000;
/** So a page is at most about this many characters (base64 makes files a third bigger). */
export const MAX_PAGE_CHARS = MAX_PAGE_SOURCE + Math.ceil(MAX_INLINED_BYTES / 3) * 4 + MAX_INLINED_FILES * 256;

/** The tags a page over its budget is reported with: "[tag] detail". */
export type PageBudgetTag = "page_source_too_big" | "page_assets_too_big" | "page_too_many_files";

export function megabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}
