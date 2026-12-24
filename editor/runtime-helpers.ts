// Small helpers the artboard runtime runs inside each iframe. They are plain JavaScript source, not
// compiled functions, for the same reason as RUNTIME_SOURCE: transpiler helpers do not exist in the
// iframe. Tests run this exact source through `new Function`.

/**
 * The element's text for a comment's anchor: each text piece of the element, joined with " · ",
 * whitespace collapsed, at most 200 characters. (Orca: UP ran the pieces together with no
 * separator, e.g. "An Ordinary Wonder A COLLECTION IRIS BELL…".)
 */
export const JOIN_TEXTS_SRC = String.raw`function joinTexts(texts) {
  var parts = [];
  for (var i = 0; i < texts.length; i++) {
    var flat = String(texts[i] || "").replace(/\s+/g, " ").trim();
    if (flat) parts.push(flat);
  }
  var joined = parts.join(" · ");
  return joined.length > 200 ? joined.slice(0, 200) : joined;
}`;

/**
 * Where a comment pin's centre goes, in page px: half a pin (10 screen px) right of and above the
 * element's top-right corner, so the pin never covers what it points at, kept inside the page.
 * `scale` is page px per screen px (1 / zoom). (Orca: UP centred pins on the corner.)
 */
export const PIN_POSITION_SRC = String.raw`function pinPosition(rect, pageWidth, scale) {
  var half = 10 * scale;
  var x = rect.x + rect.width + half;
  var y = rect.y - half;
  // An element as wide as the page has no room beside it: the pin goes inside its top-right corner.
  if (x > pageWidth - half) return { x: Math.min(rect.x + rect.width, pageWidth) - half, y: rect.y + half };
  return { x: Math.min(Math.max(x, half), pageWidth - half), y: Math.max(y, half) };
}`;

/**
 * Spreads pins that would sit on top of each other. `spots` are pin centres in page px, in number
 * order; a pin within 12 screen px of an earlier one moves right 14 screen px per collision,
 * starting a new row (14 screen px lower) after 3. `scale` is page px per screen px.
 */
export const FAN_OUT_PINS_SRC = String.raw`function fanOutPins(spots, scale, pageWidth) {
  var placed = [];
  var half = 10 * scale;
  return spots.map(function (spot) {
    // Columns that fit between the pin and the page's right edge (at most 3), then a new row
    var cols = Math.max(1, Math.min(3, Math.floor((pageWidth - half - spot.x) / (14 * scale)) + 1));
    var at = spot;
    for (var n = 0; n < 40; n++) {
      var hit = false;
      for (var i = 0; i < placed.length; i++) {
        if (Math.abs(placed[i].x - at.x) < 12 * scale && Math.abs(placed[i].y - at.y) < 12 * scale) { hit = true; break; }
      }
      if (!hit) break;
      at = { x: spot.x + ((n + 1) % cols) * 14 * scale, y: spot.y + Math.floor((n + 1) / cols) * 14 * scale };
    }
    placed.push(at);
    return at;
  });
}`;

/**
 * The Checks tab's three checks, run on what the browser computed (T14): text contrast against WCAG AA, images with
 * no description, and content that runs past the artboard or is cut off by its box. It needs `describe` and `isOurs`
 * from the runtime, so it is spliced into the runtime's own scope (tests load it there, in a real page). It returns
 * at most 50 findings, the worst first, and whether it ran out of time before it looked at everything; the canvas
 * writes the sentences, so what leaves the page is only facts.
 */
export const CHECKS_SRC = String.raw`function runChecks() {
  var MAX = 50;
  // The checks run on the page's own thread: a huge page is checked for this long and no longer, so it stays usable,
  // and the report says it is partial.
  var BUDGET_MS = 1500;
  var deadline = Date.now() + BUDGET_MS;
  var partial = false;
  var out = [];
  var probe = null;
  // The most the canvas takes for a size in px; a page far wider than that is still reported, at that size.
  var MOST_PX = 100000;

  function late() {
    if (!partial && Date.now() > deadline) partial = true;
    return partial;
  }
  function px(value) {
    return Math.max(0, Math.min(MOST_PX, Math.round(value) || 0));
  }

  function oneLine(text) {
    return String(text || "").replace(/[\u0000-\u001f\u007f-\u009f\s]+/g, " ").trim();
  }
  function label(text, max) {
    // Only the start is ever shown; a box holding the whole page's text is not flattened to the end.
    var flat = oneLine(String(text || "").slice(0, max * 20));
    return flat.length > max ? flat.slice(0, max - 1) + "…" : flat;
  }
  function add(score, finding, el) {
    var info = describe(el);
    // One odd character in a page must not make the whole report unreadable to the canvas.
    info.html = info.html.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, " ");
    info.text = oneLine(info.text);
    info.path = oneLine(info.path);
    // A path the canvas would refuse (an element thousands of levels deep) would make it refuse the whole report.
    if (info.path.length > 2000) return;
    finding.picked = info;
    finding.score = score;
    out.push(finding);
  }

  // ---- Colours ----
  // The browser's computed colour is usually rgb()/rgba(); anything else (lab, oklch, color-mix) is painted on a pixel to read it back.
  function parseColor(value) {
    var m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,\/]\s*([\d.]+)(%?))?\s*\)$/.exec(String(value).trim());
    if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] === undefined ? 1 : m[5] ? +m[4] / 100 : +m[4] };
    try {
      if (!probe) { var canvas = document.createElement("canvas"); canvas.width = canvas.height = 1; probe = canvas.getContext("2d", { willReadFrequently: true }); }
      probe.clearRect(0, 0, 1, 1);
      probe.fillStyle = "#000";
      probe.fillStyle = String(value);
      probe.fillRect(0, 0, 1, 1);
      var d = probe.getImageData(0, 0, 1, 1).data;
      // Premultiplied storage loses precision at low alpha; the colour is only trusted where there is some.
      if (d[3] === 0) return { r: 0, g: 0, b: 0, a: 0 };
      return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 };
    } catch (e) { return null; }
  }
  function over(top, under) {
    var a = top.a + under.a * (1 - top.a);
    if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
    function mix(x, y) { return (x * top.a + y * under.a * (1 - top.a)) / a; }
    return { r: mix(top.r, under.r), g: mix(top.g, under.g), b: mix(top.b, under.b), a: a };
  }
  function lum(c) {
    function ch(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
  }
  function ratioOf(a, b) {
    var x = lum(a), y = lum(b);
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  }

  // What is known about each element's ancestors, so deep nesting is walked once and not once per text.
  var shownUp = new Map();
  function shownWithAncestors(el) {
    // Up to the first ancestor already known (no recursion: a page can nest deeper than the stack goes).
    var chain = [];
    var shown = true;
    for (var at = el; at && at.nodeType === 1; at = at.parentElement) {
      var known = shownUp.get(at);
      if (known !== undefined) { shown = known; break; }
      chain.push(at);
    }
    for (var i = chain.length - 1; i >= 0; i--) {
      var cs = getComputedStyle(chain[i]);
      shown = shown && cs.display !== "none" && parseFloat(cs.opacity) !== 0;
      shownUp.set(chain[i], shown);
    }
    return shown;
  }
  function visible(el) {
    var cs = getComputedStyle(el);
    // visibility is inherited, so the element's own value already says what its ancestors' does.
    if (cs.visibility === "hidden" || cs.visibility === "collapse" || !shownWithAncestors(el)) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  /**
   * The text's colour and its background's as they reach the screen: a pixel of each is painted up through every
   * ancestor as the browser does, each background under it and each ancestor's opacity fading what it holds, ending on
   * the page's own white. So a see-through background is blended, and an opacity on the element or an ancestor fades
   * the text and whatever background lies inside it alike. Null where a picture or a gradient shows behind: not guessed.
   */
  function onScreen(el, fg) {
    var text = fg;
    var back = { r: 0, g: 0, b: 0, a: 0 };
    for (var at = el; at && at.nodeType === 1; at = at.parentElement) {
      var cs = getComputedStyle(at);
      // An image under a background that is already solid is covered by it; one under a see-through one shows.
      if (back.a < 1 && cs.backgroundImage && cs.backgroundImage !== "none") return null;
      var bg = parseColor(cs.backgroundColor);
      if (!bg) return null;
      if (bg.a > 0) { text = over(text, bg); back = over(back, bg); }
      var fade = parseFloat(cs.opacity);
      if (fade < 1) { text.a *= fade; back.a *= fade; }
    }
    var white = { r: 255, g: 255, b: 255, a: 1 };
    return { text: over(text, white), back: over(back, white) };
  }

  /** What is drawn under the text that is not the text's own ancestry: an image, a video or someone's background. Not guessed at. */
  function coveredByOther(el, node) {
    if (!document.elementsFromPoint) return false;
    var range = document.createRange();
    range.selectNodeContents(node);
    var rects = range.getClientRects();
    var box = rects.length ? rects[0] : null;
    if (!box || box.width === 0) return false;
    var stack = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    var seen = false;
    for (var i = 0; i < stack.length; i++) {
      var other = stack[i];
      if (other === el) { seen = true; continue; }
      if (!seen || isOurs(other) || other.contains(el) || el.contains(other)) continue;
      if (/^(IMG|VIDEO|CANVAS|SVG|PICTURE|OBJECT|EMBED|IFRAME)$/i.test(other.tagName)) return true;
      var cs = getComputedStyle(other);
      if ((cs.backgroundImage && cs.backgroundImage !== "none") || (parseColor(cs.backgroundColor) || { a: 1 }).a > 0) return true;
    }
    return false;
  }

  function checkContrast() {
    var walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    var done = new Set();
    var node;
    var n = 0;
    while ((node = walker.nextNode()) && !late()) {
      // Past this many texts the rest is not looked at, and the report says so.
      if (++n > 4000) { partial = true; break; }
      var el = node.parentElement;
      if (!el || done.has(el) || !/\S/.test(node.data)) continue;
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE)$/i.test(el.tagName) || isOurs(el)) continue;
      done.add(el);
      // Disabled controls are exempt from the standard; hidden text is not on the page.
      if (el.closest(":disabled,[aria-disabled='true'],[inert]") || !visible(el)) continue;
      var cs = getComputedStyle(el);
      // Text filled with a gradient or clipped to a background shows what is behind it, which is not a colour.
      if (cs.backgroundClip === "text" || cs.webkitBackgroundClip === "text") continue;
      var fg = parseColor(cs.webkitTextFillColor || cs.color);
      if (!fg || fg.a === 0) continue;
      var seen = onScreen(el, fg);
      if (!seen || coveredByOther(el, node)) continue;
      var ratio = ratioOf(seen.text, seen.back);
      var size = parseFloat(cs.fontSize) || 16;
      var bold = parseInt(cs.fontWeight, 10) >= 700 || cs.fontWeight === "bold";
      var needed = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5;
      if (ratio >= needed) continue;
      var text = label(el.textContent, 60);
      if (!text) continue;
      add(50 + (1 - ratio / needed) * 50, { kind: "contrast", text: text, ratio: Math.floor(ratio * 100) / 100, needed: needed }, el);
    }
  }

  // ---- Missing description ----
  function named(el) {
    if (oneLine(el.getAttribute("aria-label"))) return true;
    var ids = oneLine(el.getAttribute("aria-labelledby"));
    if (ids) {
      var parts = ids.split(" ");
      for (var i = 0; i < parts.length; i++) {
        var target = document.getElementById(parts[i]);
        if (target && oneLine(target.textContent)) return true;
      }
    }
    return false;
  }
  function fileOf(el) {
    var src = el.getAttribute("src") || "";
    if (!src || /^(data|blob):/i.test(src)) return "";
    return label(src.split(/[?#]/)[0].split("/").pop() || "", 80);
  }
  function checkAlt() {
    var els = document.querySelectorAll("img,input[type=image i],[role=img i]");
    for (var i = 0; i < els.length && out.length < 400 && !late(); i++) {
      var el = els[i];
      if (isOurs(el) || el.closest("[aria-hidden='true']")) continue;
      var tag = el.tagName.toLowerCase();
      var role = (el.getAttribute("role") || "").toLowerCase();
      if (role === "presentation" || role === "none") continue;
      var cs = getComputedStyle(el);
      if (cs.display === "none") continue;
      if (tag === "img" && role !== "img") {
        if (el.hasAttribute("alt") || named(el)) continue;
        add(40, { kind: "no-alt", what: "image", name: fileOf(el) }, el);
      } else if (tag === "input") {
        if (oneLine(el.getAttribute("alt")) || named(el) || oneLine(el.getAttribute("title"))) continue;
        add(40, { kind: "no-alt", what: "input", name: "" }, el);
      } else if (role === "img") {
        if (named(el) || oneLine(el.getAttribute("title")) || (tag === "img" && el.hasAttribute("alt") && oneLine(el.getAttribute("alt")))) continue;
        var title = el.querySelector && el.querySelector("title");
        if (title && oneLine(title.textContent)) continue;
        add(40, { kind: "no-alt", what: "role", name: tag === "img" ? fileOf(el) : "" }, el);
      }
    }
  }

  // ---- Overflow ----
  function clipsX(cs) { return /(hidden|clip|auto|scroll)/.test(cs.overflowX); }
  // Whether a box up to the page scrolls or clips sideways, kept per element so deep nesting is walked once.
  var heldAt = new Map();
  function heldUp(el) {
    var de = document.documentElement;
    var chain = [];
    var held = false;
    for (var at = el; at && at !== document.body && at !== de; at = at.parentElement) {
      var known = heldAt.get(at);
      if (known !== undefined) { held = known; break; }
      chain.push(at);
    }
    for (var i = chain.length - 1; i >= 0; i--) {
      held = held || clipsX(getComputedStyle(chain[i]));
      heldAt.set(chain[i], held);
    }
    return held;
  }
  function checkSideways() {
    var de = document.documentElement;
    var view = de.clientWidth || window.innerWidth;
    var wide = Math.max(de.scrollWidth, document.body ? document.body.scrollWidth : 0);
    // A frame not laid out yet has no width to run past: that is not knowing, not a page that fits.
    if (!view) { partial = true; return; }
    if (wide <= view + 1) return;
    var all = (document.body || de).getElementsByTagName("*");
    var found = [];
    if (all.length > 6000) partial = true;
    for (var i = 0; i < all.length && i < 6000 && !late(); i++) {
      var el = all[i];
      if (isOurs(el) || /^(SCRIPT|STYLE|HEAD|META|LINK|TITLE)$/i.test(el.tagName)) continue;
      var r = el.getBoundingClientRect();
      var past = r.right + window.scrollX - view;
      if (past <= 1 || r.width === 0 || r.height === 0) continue;
      var cs = getComputedStyle(el);
      if (cs.display === "none" || cs.position === "fixed") continue;
      // Something between it and the page that scrolls or clips it keeps it from widening the page.
      if (!heldUp(el.parentElement)) found.push({ el: el, past: past });
    }
    // Only the furthest few are named, so the containment below is worked out among those and not among thousands.
    found.sort(function (a, b) { return b.past - a.past; });
    found = found.slice(0, 300);
    // The innermost element that sticks out is the culprit; the boxes around it only follow.
    var culprits = found.filter(function (a) {
      return !found.some(function (b) { return b !== a && a.el.contains(b.el) && b.past >= a.past - 1; });
    });
    culprits.sort(function (a, b) { return b.past - a.past; });
    if (!culprits.length) {
      add(100, { kind: "overflow-x", over: px(wide - view), page: px(wide), view: px(view), label: "" }, document.body || de);
      return;
    }
    for (var c = 0; c < culprits.length && c < 3; c++) {
      var shown = culprits[c];
      add(100 + Math.min(shown.past, 100), { kind: "overflow-x", over: px(shown.past), page: px(wide), view: px(view), label: label(shown.el.textContent, 40) || shown.el.tagName.toLowerCase() }, shown.el);
    }
  }
  function checkCutOff() {
    var all = (document.body || document.documentElement).getElementsByTagName("*");
    if (all.length > 6000) partial = true;
    for (var i = 0; i < all.length && i < 6000 && !late(); i++) {
      var el = all[i];
      if (isOurs(el) || el === document.body || /^(SCRIPT|STYLE|SVG|IMG|VIDEO|CANVAS|SELECT|TEXTAREA|INPUT)$/i.test(el.tagName)) continue;
      var cs = getComputedStyle(el);
      var hideX = /(hidden|clip)/.test(cs.overflowX);
      var hideY = /(hidden|clip)/.test(cs.overflowY);
      if (!hideX && !hideY) continue;
      if (!el.clientWidth || !el.clientHeight || !visible(el)) continue;
      var own = "";
      for (var c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3) own += c.data;
      if (!/\S/.test(own)) continue;
      // An ellipsis or a line clamp says the text is shortened on purpose.
      var lines = cs.webkitLineClamp || cs.getPropertyValue("-webkit-line-clamp");
      if (lines && lines !== "none") continue;
      var cutX = hideX && cs.textOverflow !== "ellipsis" ? el.scrollWidth - el.clientWidth : 0;
      var cutY = hideY ? el.scrollHeight - el.clientHeight : 0;
      if (cutX <= 1 && cutY <= 1) continue;
      var byX = cutX > 1 && cutX >= cutY;
      add(30 + Math.min(byX ? cutX : cutY, 20), { kind: "clipped", text: label(own, 60), cut: px(byX ? cutX : cutY), axis: byX ? "x" : "y" }, el);
    }
  }

  // The quick ones first, so a page that uses up the time still has them looked at.
  checkSideways();
  checkAlt();
  checkContrast();
  checkCutOff();
  out.sort(function (a, b) { return b.score - a.score; });
  return { findings: out.slice(0, MAX).map(function (f) { delete f.score; return f; }), partial: partial };
}`;
