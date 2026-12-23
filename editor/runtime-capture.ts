// Draws an artboard's page into a PNG from inside its own iframe. Plain JavaScript in a string, for the same reason as
// RUNTIME_SOURCE (editor/runtime.ts): the code runs in the page, where no bundler helper exists.
//
// How: the page's document is copied, serialised as XML into an SVG <foreignObject>, loaded as an image and drawn on a
// canvas. The browser itself lays the copy out, so text, CSS, web fonts and images look as on screen. The worker has already
// inlined the page's local files as data: URLs, and a page's CSP lets nothing else load, so the copy needs no network; an SVG
// image could not load one anyway. The canvas is not tainted by an SVG image, and is checked for it.
//
// A page that cannot be drawn whole rejects with a `code` (never a half picture):
//   unsupported  it has an iframe, embed or object, which the copy would draw empty
//   tainted      a <canvas> in it holds cross-origin pixels that cannot be read
//   too-large    the picture would be more pixels than a canvas can hold
//   timeout      the image did not load in time
//   failed       the browser could not turn it into an image

import { MAX_CAPTURE_BYTES } from "../shared/runtime-protocol";

// The page's canvas and the decoded copy of it are both held at once, at 4 bytes a pixel: 64 M pixels is about 512 MB, which a
// page that shares the editor's process can still afford. A desktop artboard (1440 px) fits up to 8192 px tall at 2x.
export const CAPTURE_SRC = String.raw`function capturePage(width, height, scale, isOurs) {
  var LIMIT_SIDE = 16384, LIMIT_AREA = 64 * 1024 * 1024, LIMIT_BYTES = ${MAX_CAPTURE_BYTES}, WAIT_MS = 20000;
  function loaded(img) { return new Promise(function (done) { img.addEventListener("load", done); img.addEventListener("error", done); }); }
  function fail(code, text) { var e = new Error(text); e.code = code; return e; }
  var cw = Math.round(width * scale), ch = Math.round(height * scale);
  if (!(width >= 1 && height >= 1) || cw > LIMIT_SIDE || ch > LIMIT_SIDE || cw * ch > LIMIT_AREA) return Promise.reject(fail("too-large", "The picture would be " + cw + " × " + ch + " px"));
  var root = document.documentElement;
  var risky = document.querySelectorAll("iframe, embed, object");
  for (var r = 0; r < risky.length; r++) if (!isOurs(risky[r])) return Promise.reject(fail("unsupported", "The page holds a " + risky[r].tagName.toLowerCase()));
  // What the page waits for before it looks finished: its fonts and its images.
  var waits = [];
  if (document.fonts && document.fonts.ready) waits.push(document.fonts.ready);
  var images = document.images;
  for (var i = 0; i < images.length; i++) {
    if (images[i].complete) continue;
    waits.push(loaded(images[i]));
  }
  var timeout = new Promise(function (_, no) { setTimeout(function () { no(fail("timeout", "The page took too long to finish loading")); }, WAIT_MS); });
  return Promise.race([Promise.all(waits), timeout]).then(function () {
    var copy = root.cloneNode(true);
    var drop = copy.querySelectorAll("script, design-canvas-overlay");
    for (var d = 0; d < drop.length; d++) drop[d].remove();
    // A <canvas> is its pixels, which a copy of the element does not have: it becomes an image of them.
    var live = root.querySelectorAll("canvas"), twins = copy.querySelectorAll("canvas");
    for (var c = 0; c < live.length; c++) {
      var url;
      try { url = live[c].toDataURL("image/png"); } catch (e) { throw fail("tainted", "A canvas in the page cannot be read"); }
      var img = document.createElement("img");
      img.setAttribute("src", url);
      img.setAttribute("style", (twins[c].getAttribute("style") || "") + ";width:" + live[c].clientWidth + "px;height:" + live[c].clientHeight + "px");
      if (twins[c].className) img.className = twins[c].className;
      twins[c].replaceWith(img);
    }
    var xml = new XMLSerializer().serializeToString(copy);
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + " " + height + '">' +
      '<foreignObject x="0" y="0" width="100%" height="100%">' + xml + "</foreignObject></svg>";
    // A data: URL, not a blob: URL: Chrome marks a canvas that drew an SVG from a blob URL as tainted, and a data: one is clean.
    var blobUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    return new Promise(function (done, no) {
      var picture = new Image();
      var late = setTimeout(function () { no(fail("timeout", "The page took too long to draw")); }, WAIT_MS);
      picture.onload = function () { clearTimeout(late); done(picture); };
      picture.onerror = function () { clearTimeout(late); no(fail("failed", "The browser could not draw the page")); };
      picture.src = blobUrl;
    });
  }).then(function (picture) {
    var canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    var ctx = canvas.getContext("2d");
    if (!ctx) throw fail("failed", "No canvas to draw on");
    // A page with no background of its own shows the artboard's white sheet.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(picture, 0, 0, cw, ch);
    try { ctx.getImageData(0, 0, 1, 1); } catch (e) { throw fail("tainted", "The picture cannot be read back"); }
    return new Promise(function (done, no) {
      canvas.toBlob(function (blob) {
        if (!blob || !blob.size) return no(fail("failed", "The picture came out empty"));
        // The canvas takes no bigger file; saying so here is better than a picture it would drop without a word.
        if (blob.size > LIMIT_BYTES) return no(fail("too-large", "The picture would be " + blob.size + " bytes"));
        blob.arrayBuffer().then(function (bytes) { done({ bytes: bytes, width: cw, height: ch }); }, no);
      }, "image/png");
    });
  });
}`;
