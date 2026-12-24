// Ported from paseo-design-canvas 0.4.1 (MIT, © 2026 961853266hyt).
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { resolveInside } from "./paths";
import { MAX_INLINED_BYTES, MAX_INLINED_FILES, MAX_PAGE_CHARS, MAX_PAGE_SOURCE, megabytes, type PageBudgetTag } from "../shared/page-budget";

export { MAX_INLINED_BYTES, MAX_INLINED_FILES, MAX_PAGE_CHARS, MAX_PAGE_SOURCE };

/** An asset bigger than this keeps its URL, which the canvas then blocks. */
export const MAX_ASSET_BYTES = 8 * 1024 * 1024;
const MAX_IMPORT_DEPTH = 4;

/*
 * One page's rendering work, bounded as a whole (re-review S4), on top of the per-file MAX_ASSET_BYTES:
 * - its own HTML is at most MAX_PAGE_SOURCE characters;
 * - the files it inlines add up to at most MAX_INLINED_BYTES, counting every copy (an image used 300 times
 *   counts 300 times, as it is in the page 300 times) and the CSS that imports bring in;
 * - it refers to local files (images, stylesheets, imports, url()s) at most MAX_INLINED_FILES times.
 * Each file is read once however often it is used. So a page is at most about MAX_PAGE_CHARS characters
 * (base64 makes files a third bigger), which the worker's caches are sized for (worker/handlers.ts).
 * The numbers are in shared/page-budget.ts.
 * Past a limit the page is not shown; its error says which limit, and the canvas words it.
 */
/** A page over one of the limits above. The tag in brackets picks the canvas's wording (editor/errors.ts). */
export class PageBudgetError extends Error {
  constructor(readonly tag: PageBudgetTag, detail: string) {
    super(`[${tag}] ${detail}`);
  }
}


const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

export interface InlineResult {
  html: string;
  /** Every local file the page refers to, read or still missing, for versioning. */
  files: string[];
}

/** Local means a relative path: no scheme, no `//host`, no fragment-only or data reference. */
export function isLocalReference(reference: string): boolean {
  const trimmed = reference.trim();
  if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith("//")) return false;
  return !/^[a-z][a-z0-9+.-]*:/i.test(trimmed);
}

function stripQuery(reference: string): string {
  return reference.trim().replace(/[?#].*$/, "");
}

/**
 * A reference's file name as the disk has it. Percent-escapes are decoded; a bare `%` that is not an escape (`100%.png`)
 * is kept as written, so such a file loads instead of failing the whole page (#88).
 */
function fileNameOf(reference: string): string {
  try {
    return decodeURI(reference);
  } catch {
    return reference;
  }
}

function unquote(value: string): string {
  const first = value[0];
  if ((first === '"' || first === "'") && value.endsWith(first)) return value.slice(1, -1);
  return value;
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*("[^"]*"|'[^']*'|[^\\s>]+)`, "i").exec(tag);
  return match?.[1] ? unquote(match[1]) : null;
}

async function replaceAsync(
  text: string,
  pattern: RegExp,
  replacer: (match: RegExpExecArray) => Promise<string>,
): Promise<string> {
  const parts: string[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(last, match.index));
    parts.push(await replacer(match as RegExpExecArray));
    last = match.index + match[0].length;
  }
  parts.push(text.slice(last));
  return parts.join("");
}

/**
 * The inside of a start tag as the tag patterns below read it. Quoted values may hold `<` or `>`; anything else stops at the next
 * `<` or `>`. So a tag left unclosed (`<img src="a.png"` with no `>`) ends at the next tag, and a page of them is read in linear
 * time: `[^>]*` ran to the end of the page from each one, which is quadratic (#88).
 */
const TAG_INSIDE = `(?:"[^"]*"|'[^']*'|[^"'<>])`;

/**
 * Replaces each `<name …>body</name>` element with what `replace` returns for it. The closing tag is searched for from each start
 * tag, not matched by a lazy regex: that scans to the end of the page from every unclosed start tag, which is quadratic. An element
 * with no closing tag ends the scan, as no start after it can have one either (#88).
 */
async function replaceElements(
  text: string,
  name: string,
  replace: (element: { whole: string; attrs: string; body: string }) => Promise<string>,
): Promise<string> {
  const starts = new RegExp(`<${name}\\b(${TAG_INSIDE}*)>`, "gi");
  const closing = new RegExp(`</${name}>`, "gi");
  const parts: string[] = [];
  let last = 0;
  for (const start of text.matchAll(starts)) {
    const at = start.index;
    if (at < last) continue;
    const bodyStart = at + start[0].length;
    closing.lastIndex = bodyStart;
    const close = closing.exec(text);
    if (!close) break;
    parts.push(text.slice(last, at));
    parts.push(await replace({ whole: text.slice(at, close.index + close[0].length), attrs: start[1] ?? "", body: text.slice(bodyStart, close.index) }));
    last = close.index + close[0].length;
  }
  parts.push(text.slice(last));
  return parts.join("");
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

/**
 * Reads a page's own HTML, refusing one over MAX_PAGE_SOURCE from its size on disk, before it is read
 * whole (a huge file would otherwise be loaded into memory, or fail to load, before any check).
 */
export async function readPageSource(file: string): Promise<string> {
  const info = await stat(file);
  if (info.size > MAX_PAGE_SOURCE) {
    throw new PageBudgetError("page_source_too_big", `${path.basename(file)} is over ${megabytes(MAX_PAGE_SOURCE)} of HTML`);
  }
  return readFile(file, "utf8");
}

/**
 * Inlines a page's local CSS, scripts, images, fonts and media, so it renders in an iframe that
 * can reach nothing. Only files inside `allowedRoot` are read; anything else keeps its URL.
 */
export async function inlineHtml(
  html: string,
  htmlFile: string,
  allowedRoot: string,
  options: {
    collect?: boolean;
    /** Narrows `allowedRoot` further: a file it refuses is left as the page names it, unread. */
    allow?: (file: string) => boolean;
    /** Files whose contents are given: a reference that resolves to one of these paths (not followed through links) reads these bytes, as a snapshot's page uses its own tweaks.css. */
    overrides?: ReadonlyMap<string, Buffer>;
    /** Like `overrides`, for files too many to hold at once: `has` says whether a path (as the page names it) is one of them, and `read` is asked for the bytes only when the page's rendering needs them. */
    provide?: { has(file: string): boolean; read(file: string): Promise<Buffer | null> };
  } = {},
): Promise<InlineResult> {
  /**
   * Only `files` is wanted (an export lists what its pages use): nothing is inlined, so the rendering budget
   * does not apply; images, fonts and scripts are not read, and each stylesheet is followed once.
   */
  const collect = options.collect === true;
  const expanded = new Set<string>();
  const name = path.basename(htmlFile);
  if (html.length > MAX_PAGE_SOURCE) throw new PageBudgetError("page_source_too_big", `${name} is over ${megabytes(MAX_PAGE_SOURCE)} of HTML`);
  const files = new Set<string>();
  /** Each file is read (and encoded) once, however often the page uses it. */
  const reads = new Map<string, Promise<Buffer | null>>();
  const encoded = new Map<string, string>();
  let references = 0;
  let inlined = 0;

  async function load(fromDir: string, reference: string, needBytes = true): Promise<{ file: string; bytes: Buffer } | null> {
    if (!isLocalReference(reference)) return null;
    if (!collect && ++references > MAX_INLINED_FILES) throw new PageBudgetError("page_too_many_files", `${name} refers to files more than ${MAX_INLINED_FILES} times`);
    const relative = fileNameOf(stripQuery(reference));
    let file: string;
    const asNamed = path.resolve(fromDir, relative);
    const given = options.overrides?.get(asNamed);
    const provided = !given && options.provide?.has(asNamed) === true;
    if (given || provided) file = asNamed;
    else {
      try {
        file = await resolveInside(allowedRoot, fromDir, relative);
      } catch (error) {
        // A missing file inside the root is still tracked, so the page reloads once it appears (tweaks.css).
        if ((error as NodeJS.ErrnoException).code === "ENOENT") files.add(path.resolve(fromDir, relative));
        return null;
      }
    }
    if (options.allow && !options.allow(file)) return null;
    files.add(file);
    if (collect && (!needBytes || expanded.has(file))) return null;
    if (collect) expanded.add(file);
    let read = reads.get(file);
    if (!read) {
      read = (async () => {
        if (given) return given;
        if (provided) return options.provide!.read(file).then((bytes) => (bytes && bytes.length <= MAX_ASSET_BYTES ? bytes : null), () => null);
        try {
          const info = await stat(file);
          if (!info.isFile() || info.size > MAX_ASSET_BYTES) return null;
          return await readFile(file);
        } catch {
          return null;
        }
      })();
      reads.set(file, read);
    }
    const bytes = await read;
    if (!bytes) return null;
    if (collect) return { file, bytes };
    inlined += bytes.length;
    if (inlined > MAX_INLINED_BYTES) throw new PageBudgetError("page_assets_too_big", `the files ${name} uses add up to over ${megabytes(MAX_INLINED_BYTES)}`);
    return { file, bytes };
  }

  async function dataUrl(fromDir: string, reference: string): Promise<string | null> {
    const loaded = await load(fromDir, reference, !collect);
    if (!loaded) return null;
    let url = encoded.get(loaded.file);
    if (url === undefined) {
      const mime = MIME[path.extname(loaded.file).toLowerCase()] ?? "application/octet-stream";
      url = `data:${mime};base64,${loaded.bytes.toString("base64")}`;
      encoded.set(loaded.file, url);
    }
    return url;
  }

  async function inlineCss(css: string, fromDir: string, depth: number): Promise<string> {
    let out = css;
    if (depth < MAX_IMPORT_DEPTH) {
      out = await replaceAsync(
        out,
        /@import\s+(?:url\(\s*)?(["']?)([^"')\s;]+)\1\s*\)?\s*([^;@{}]*);/gi,
        async (match) => {
          const reference = match[2] ?? "";
          const loaded = await load(fromDir, reference);
          if (!loaded) return match[0];
          const media = (match[3] ?? "").trim();
          const inner = await inlineCss(loaded.bytes.toString("utf8"), path.dirname(loaded.file), depth + 1);
          return media ? `@media ${media} {\n${inner}\n}` : inner;
        },
      );
    }
    // A quoted url() holds anything but its quote. An unquoted one stops at a bracket, quote or space, so a `url(` with no `)`
    // after it ends at the next `(` and each scan stays short (#88).
    return replaceAsync(out, /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')(\s]+))\s*\)/gi, async (match) => {
      const url = await dataUrl(fromDir, match[1] ?? match[2] ?? match[3] ?? "");
      return url ? `url("${url}")` : match[0];
    });
  }

  const pageDir = path.dirname(htmlFile);
  let out = html;

  out = await replaceAsync(out, new RegExp(`<link\\b${TAG_INSIDE}*>`, "gi"), async (match) => {
    const tag = match[0];
    const rel = (attribute(tag, "rel") ?? "").toLowerCase().split(/\s+/);
    const href = attribute(tag, "href");
    if (!href || !rel.includes("stylesheet")) {
      if (href && rel.includes("icon")) {
        const url = await dataUrl(pageDir, href);
        if (url) return tag.replace(/\shref\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, ` href="${escapeAttribute(url)}"`);
      }
      return tag;
    }
    const loaded = await load(pageDir, href);
    // A local stylesheet that can't be read would only be blocked by the CSP; leave an empty one.
    if (!loaded) return isLocalReference(href) ? `<style data-dc-href="${escapeAttribute(href)}"></style>` : tag;
    const css = await inlineCss(loaded.bytes.toString("utf8"), path.dirname(loaded.file), 0);
    const media = attribute(tag, "media");
    const mediaAttr = media ? ` media="${escapeAttribute(media)}"` : "";
    return `<style data-dc-href="${escapeAttribute(href)}"${mediaAttr}>\n${css}\n</style>`;
  });

  out = await replaceElements(out, "script", async ({ whole, attrs }) => {
    const src = attribute(` ${attrs}`, "src");
    if (!src) return whole;
    const loaded = await load(pageDir, src, !collect);
    if (!loaded) return whole;
    const rest = attrs.replace(/\ssrc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, "");
    const code = loaded.bytes.toString("utf8").replace(/<\/script/gi, "<\\/script");
    return `<script${rest} data-dc-src="${escapeAttribute(src)}">\n${code}\n</script>`;
  });

  out = await replaceAsync(
    out,
    new RegExp(`(<(?:img|source|video|audio|track|input|image|use)\\b${TAG_INSIDE}*?\\s)(src|poster|href|xlink:href)\\s*=\\s*("[^"]*"|'[^']*')`, "gi"),
    async (match) => {
      const url = await dataUrl(pageDir, unquote(match[3] ?? ""));
      return url ? `${match[1]}${match[2]}="${escapeAttribute(url)}"` : match[0];
    },
  );

  out = await replaceElements(out, "style", async ({ whole, attrs, body }) => {
    if (/data-dc-href/.test(attrs)) return whole;
    return `<style${attrs}>${await inlineCss(body, pageDir, 0)}</style>`;
  });

  out = await replaceAsync(out, /\sstyle\s*=\s*("[^"]*"|'[^']*')/gi, async (match) => {
    const quoted = match[1] ?? '""';
    const quote = quoted[0] ?? '"';
    const css = await inlineCss(quoted.slice(1, -1), pageDir, MAX_IMPORT_DEPTH);
    return ` style=${quote}${css.replace(new RegExp(quote, "g"), quote === '"' ? "&quot;" : "&#39;")}${quote}`;
  });

  // The limits above already keep a page within this; it guards what they do not foresee.
  if (!collect && out.length > MAX_PAGE_CHARS) throw new PageBudgetError("page_assets_too_big", `the files ${name} uses add up to over ${megabytes(MAX_INLINED_BYTES)}`);
  return { html: out, files: [...files] };
}
