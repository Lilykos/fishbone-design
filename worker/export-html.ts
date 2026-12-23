// The design as one self-contained HTML file: its title, then every artboard in order with its title and size, each page in
// a sandboxed iframe (srcdoc) at its own width. Scripts run inside a page's frame and nowhere else; the file asks for nothing
// of the plugin, and loads from the network only what the pages themselves refer to. Printing it gives one artboard per page.

export interface ExportBoard {
  title: string;
  width: number;
  /** A fixed height; the page's own height is measured in the file when it is missing. */
  height?: number;
  /** The page with its local files inlined, or null with `error` when it could not be read. */
  html: string | null;
  error?: string;
}

/** Text in an HTML element: the characters that could open a tag or a reference. */
export function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * A page as the value of a double-quoted attribute. `<` is escaped too, so no `</iframe` or `</script` of the page is ever
 * seen as markup by anything that scans the file as text; the browser reads the value back to exactly the page.
 */
export function escapeAttribute(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

/** Sent from each page to the file: its height, by its number. Runs in the frame, so it can only post to its parent. */
const REPORTER = (index: number) => `<script>(function(){function h(){var d=document.documentElement,b=document.body;if(!d)return;var f=Math.max(d.scrollHeight,b?b.scrollHeight:0);` +
  `if(b&&(!innerHeight||f<=innerHeight)){var m=0,a=b.getElementsByTagName("*");for(var i=0;i<a.length;i++){var r=a[i].getBoundingClientRect();if(r.bottom>m)m=r.bottom}` +
  `var s=getComputedStyle(b);f=Math.ceil(m+(parseFloat(s.marginBottom)||0)+(parseFloat(s.paddingBottom)||0))||f}` +
  `if(f>0)parent.postMessage({fishboneHeight:f,board:${index}},"*")}addEventListener("load",h);if(window.ResizeObserver)new ResizeObserver(h).observe(document.documentElement);setTimeout(h,300)})()</script>`;

/** What each artboard's frame is made of: our head first (the height reporter), then the page, as the canvas builds its own. */
export function pageDocument(html: string, index: number, tweaksCss: string): string {
  const page = html.charCodeAt(0) === 0xfeff ? html.slice(1) : html;
  // The saved tweak values come last, so they win over the page's own defaults; a page that links tweaks.css has them already.
  const tweaks = tweaksCss && !/data-dc-href="[^"]*tweaks\.css"/.test(page) ? `<style data-fishbone-tweaks>${tweaksCss.replace(/<\/style/gi, "<\\/style")}</style>` : "";
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${REPORTER(index)}${page}${tweaks}`;
}

const STYLE = `
:root { color-scheme: light dark; --bg: #f4f4f5; --fg: #18181b; --muted: #52525b; --line: #d4d4d8; }
@media (prefers-color-scheme: dark) { :root { --bg: #18181b; --fg: #f4f4f5; --muted: #a1a1aa; --line: #3f3f46; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 32px 24px 64px; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
.doc-head { max-width: 1200px; margin: 0 auto 32px; }
.doc-head h1 { margin: 0; font-size: 28px; line-height: 1.2; }
.doc-head p { margin: 4px 0 0; color: var(--muted); }
.board { margin: 0 auto 56px; width: max-content; max-width: 100%; }
.board header { display: flex; gap: 12px; align-items: baseline; margin: 0 0 8px; }
.board h2 { margin: 0; font-size: 16px; }
.board header p { margin: 0; color: var(--muted); font-size: 13px; }
.frame { max-width: 100%; overflow-x: auto; }
.frame iframe { display: block; border: 0; background: #fff; box-shadow: 0 0 0 1px var(--line), 0 8px 24px rgba(0, 0, 0, .12); }
.missing { margin: 0; padding: 24px; border: 1px dashed var(--line); color: var(--muted); }
@page { margin: 10mm; }
@media print {
  body { padding: 0; background: #fff; color: #000; }
  .doc-head { margin-bottom: 12px; break-after: avoid; }
  .doc-head p, .board header p { color: #444; }
  .board { width: auto; margin: 0; break-after: page; page-break-after: always; break-inside: avoid; }
  .board:last-child { break-after: auto; page-break-after: auto; }
  .frame { overflow: visible; zoom: var(--print-zoom, 1); }
  .frame iframe { box-shadow: none; outline: 1px solid #ccc; }
}`;

/** Sizes each frame to its page's reported height, and sets the print zoom that fits a board on one sheet. */
const WRAPPER_SCRIPT = `(function(){
var frames = Array.prototype.slice.call(document.querySelectorAll("iframe[data-board]"));
// By the artboard's number, not the frame's place: an artboard that could not be read has no frame.
var byBoard = {};
frames.forEach(function (frame) { byBoard[frame.getAttribute("data-board")] = frame; });
addEventListener("message", function (event) {
  var d = event.data;
  if (!d || typeof d.fishboneHeight !== "number" || !isFinite(d.fishboneHeight) || typeof d.board !== "number") return;
  var frame = Object.prototype.hasOwnProperty.call(byBoard, String(d.board)) ? byBoard[String(d.board)] : null;
  if (!frame || event.source !== frame.contentWindow || frame.hasAttribute("data-fixed")) return;
  var h = Math.max(120, Math.min(20000, Math.ceil(d.fishboneHeight)));
  frame.style.height = h + "px";
  fit(frame, h);
});
function fit(frame, h) {
  var w = Number(frame.getAttribute("data-width"));
  // A printed sheet holds about 700 x 900 CSS px of an artboard once the margins and its title are taken out.
  frame.parentNode.parentNode.style.setProperty("--print-zoom", String(Math.min(1, 700 / w, 900 / h)));
}
frames.forEach(function (frame) { fit(frame, frame.getAttribute("data-fixed") ? Number(frame.getAttribute("data-fixed")) : 900); });
})();`;

/** The whole file. Every artboard is present, in the order given; one that could not be read says so in its place. */
export function buildExportHtml(title: string, boards: readonly ExportBoard[], tweaksCss: string): string {
  const sections = boards.map((board, index) => {
    const size = board.height ? `${board.width} × ${board.height} px` : `${board.width} px`;
    const head = `<header><h2>${escapeText(board.title)}</h2><p>${size}</p></header>`;
    if (board.html === null) {
      return `<section class="board" data-board="${index}">${head}<p class="missing">${escapeText(board.error ?? "This page could not be read.")}</p></section>`;
    }
    const fixed = board.height ? ` data-fixed="${board.height}"` : "";
    const height = board.height ?? 900;
    const frame =
      `<iframe title="${escapeAttribute(board.title)}" sandbox="allow-scripts" data-board="${index}" data-width="${board.width}"${fixed} ` +
      `width="${board.width}" height="${height}" style="width:${board.width}px;height:${height}px" srcdoc="${escapeAttribute(pageDocument(board.html, index, tweaksCss))}"></iframe>`;
    return `<section class="board" data-board="${index}">${head}<div class="frame">${frame}</div></section>`;
  });
  const count = boards.length === 1 ? "1 artboard" : `${boards.length} artboards`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<div class="doc-head"><h1>${escapeText(title)}</h1><p>${count}</p></div>
${sections.join("\n")}
<script>${WRAPPER_SCRIPT}</script>
</body>
</html>
`;
}
