// Ported from paseo-design-canvas 0.4.1 (MIT, © 2026 961853266hyt).
import { PROTOCOL_MARK } from "../shared/runtime-protocol";
import { PIN_COLORS } from "../shared/pin-colors";
import { COMMENT_CURSOR } from "./cursors";
import { CHECKS_SRC, FAN_OUT_PINS_SRC, JOIN_TEXTS_SRC, PIN_POSITION_SRC } from "./runtime-helpers";
import { CAPTURE_SRC } from "./runtime-capture";

/**
 * Runs inside every artboard's iframe. Plain JavaScript in a string, not a compiled function: a
 * bundler's helpers (such as esbuild's __name) would not exist inside the iframe.
 *
 * It draws hover and selection boxes, numbered comment pins and layout guides in a shadow root,
 * reports picked elements, moves elements and edits text in the Move tool, applies tweak values and
 * shows which elements a tweak drives, runs the Checks tab's checks and outlines what one found, forwards zoom and pan gestures, and reports the page height.
 * It only ever talks to its parent window.
 */
export const RUNTIME_SOURCE = String.raw`(function () {
  ${JOIN_TEXTS_SRC}
  ${PIN_POSITION_SRC}
  ${FAN_OUT_PINS_SRC}
  ${CAPTURE_SRC}
  ${CHECKS_SRC}
  "use strict";
  var MARK = ${JSON.stringify(PROTOCOL_MARK)};
  // Told by the canvas for each load (see buildSrcdoc): every message carries it, so the canvas can tell this page from
  // another one that took its frame, which does not have it.
  var TOKEN = "";
  var COMMENT_CURSOR = ${JSON.stringify(COMMENT_CURSOR)};
  var mode = "preview";
  var pins = [];
  var selectedId = null;
  var wholeBoard = false, openBoard = false;
  var guides = false;
  var scale = 1;
  var hovered = null;
  var picked = null;
  // The element a Checks finding points at, outlined for a moment
  var checkShown = null;
  var checkTimer = null;
  var host = null;
  var layer = null;
  var hoverBox = null;
  var pickBox = null;
  // Comment mode: a press that may become a dragged box, and the box a pick came with (page px)
  var areaDrag = null;
  var pickRegion = null;
  // The click that ends a drag, or follows an Escape that cancelled one, picks nothing
  var clickSuppressed = false;
  var grid = null;
  var selBox = null;
  var selChip = null;
  // The Move tool's selection and the drag in progress
  var selected = null;
  var drag = null;
  // Space is held here (the canvas pans while it is): a drag then pans the canvas, and moves nothing
  var spaceHeld = false;
  var panDrag = null;
  // The text being edited: { span, before, target }
  var editing = null;
  var frameQueued = false;
  var lastHeight = -1;
  // Tweaks: the variables the open Tweaks panel lists, the one being shown, and the drawing of it
  var tweakNames = [];
  /** The tweaks' labels by variable, for the chip on the page. */
  var tweakLabels = {};
  var tweakShown = null;
  var tweakLayer = null;
  var scanCache = null;
  var lastTweakHover = "";
  // Elements whose style the runtime touched itself, so the mutation it causes is not a page change
  var touched = [];
  var COLORS = ${JSON.stringify(PIN_COLORS)};
  // Pins by comment id, so a frame updates them in place; ids seen so far, so only new ones pop in
  var pinEls = {};
  var pinsKnown = null;
  var pinScale = 0;
  var PX = /^-?\d+(?:\.\d+)?px$/;
  // A link to a sibling page: the canvas opens that page for the person (see the click handler).
  var SIBLING_PAGE = /^(?:\.\/)?([A-Za-z0-9][A-Za-z0-9._-]*\.html)(?:[?#].*)?$/;

  function post(message) {
    message.mark = MARK;
    message.token = TOKEN;
    try { window.parent.postMessage(message, "*"); } catch (e) {}
  }

  function pageHeight() {
    var d = document.documentElement;
    var b = document.body;
    var full = Math.max(d ? d.scrollHeight : 0, b ? b.scrollHeight : 0, d ? d.offsetHeight : 0);
    // The root is never shorter than the frame it is shown in, so a page that fits would report the frame's height.
    // When the page fits, its own height is the bottom of what it draws.
    if (!window.innerHeight || full > window.innerHeight || !b) return full;
    // Space the body keeps below its last element is part of the page too.
    var bottom = 0;
    var all = b.getElementsByTagName("*");
    for (var i = 0; i < all.length; i++) {
      var r = all[i].getBoundingClientRect();
      if (r.bottom > bottom) bottom = r.bottom;
    }
    var style = window.getComputedStyle(b);
    bottom += (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.marginBottom) || 0) + window.scrollY;
    // A root that is shorter than the frame is as tall as its content (and its margins): that is the page's height too.
    var root = d && d.offsetHeight < window.innerHeight ? d.offsetHeight : 0;
    return Math.ceil(Math.max(bottom, root));
  }

  function reportSize() {
    var height = pageHeight();
    if (Math.abs(height - lastHeight) < 1) return;
    lastHeight = height;
    post({ type: "size", height: height });
  }

  function isOurs(el) {
    return el === host || (host && host.contains(el));
  }

  function pageRect(el) {
    var r = el.getBoundingClientRect();
    return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
  }

  function viewRect(el) {
    var r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  }

  function cssPath(el) {
    var parts = [];
    var node = el;
    while (node && node.nodeType === 1 && node !== document.body && node !== document.documentElement) {
      if (node.id && document.querySelectorAll("#" + CSS.escape(node.id)).length === 1) {
        parts.unshift("#" + CSS.escape(node.id));
        return parts.join(" > ");
      }
      var tag = node.tagName.toLowerCase();
      var index = 1;
      var sibling = node.previousElementSibling;
      while (sibling) {
        if (sibling.tagName === node.tagName) index++;
        sibling = sibling.previousElementSibling;
      }
      parts.unshift(tag + ":nth-of-type(" + index + ")");
      node = node.parentElement;
    }
    parts.unshift("body");
    return parts.join(" > ");
  }

  function clip(text, max) {
    var flat = String(text || "").replace(/\s+/g, " ").trim();
    return flat.length > max ? flat.slice(0, max) : flat;
  }

  /** Snaps to the nearest element the agent named with data-dc-id, unless Alt picks the exact one. */
  function target(el, exact) {
    if (!el || el.nodeType !== 1 || isOurs(el)) return null;
    if (el === document.documentElement) return null;
    if (!exact && el.closest) {
      var named = el.closest("[data-dc-id]");
      if (named && named !== document.documentElement) return named;
    }
    return el;
  }

  /** The Move tool only moves elements the agent named, since a move is written back by data-dc-id. */
  function movable(el) {
    if (!el || el.nodeType !== 1 || isOurs(el) || !el.closest) return null;
    var named = el.closest("[data-dc-id]");
    return named && named !== document.documentElement && named !== document.body ? named : null;
  }

  function positioned(el) {
    var position = getComputedStyle(el).position;
    return position === "absolute" || position === "fixed";
  }

  /** Where the element sits now: left/top for positioned elements, translate for the rest. */
  function baseOf(el) {
    var cs = getComputedStyle(el);
    if (positioned(el)) {
      var left = parseFloat(cs.left), top = parseFloat(cs.top);
      return { kind: "position", x: isNaN(left) ? el.offsetLeft : left, y: isNaN(top) ? el.offsetTop : top };
    }
    var value = cs.translate && cs.translate !== "none" ? cs.translate.split(/\s+/) : [];
    if (value.some(function (part) { return part.indexOf("%") >= 0; })) return null;
    return { kind: "translate", x: parseFloat(value[0] || "0") || 0, y: parseFloat(value[1] || "0") || 0 };
  }

  function styleFor(base, dx, dy) {
    var x = Math.round(base.x + dx), y = Math.round(base.y + dy);
    return base.kind === "position" ? { left: x + "px", top: y + "px" } : { translate: x + "px " + y + "px" };
  }

  /** The element's own inline values for the properties a move writes, for undo. */
  function inlineOf(el, keys) {
    var out = {};
    keys.forEach(function (key) {
      var value = el.style[key] || "";
      if (key === "translate" && value) {
        var parts = value.split(/\s+/);
        value = PX.test(parts[0]) && (!parts[1] || PX.test(parts[1])) ? parts[0] + " " + (parts[1] || "0px") : "";
      } else if (value && !PX.test(value)) value = "";
      out[key] = value;
    });
    return out;
  }

  function applyStyle(el, style) {
    Object.keys(style).forEach(function (key) { el.style[key] = style[key]; });
  }

  function reportMove(el, before, after) {
    post({ type: "moved", dcId: el.getAttribute("data-dc-id"), before: before, after: after });
  }

  function reportResized(el, before, after) {
    post({ type: "resized", dcId: el.getAttribute("data-dc-id"), before: before, after: after });
  }

  /** The corner handle of the selection. Its bottom-right corner moves; the top-left stays where it is. */
  function startResize(event) {
    var el = selected;
    if (mode !== "move" || event.button !== 0 || !el || !el.isConnected) return;
    var cs = getComputedStyle(el);
    var w = parseFloat(cs.width), h = parseFloat(cs.height);
    // An inline element ignores width and height, so there is nothing to resize.
    if (!(w > 0 && h > 0)) return;
    // The press must not start a text selection; the drag itself is kept from selecting text in pointermove.
    event.preventDefault();
    // A width or height in % or em would not survive undo, since only px is written back.
    var units = (el.style.width && !PX.test(el.style.width)) || (el.style.height && !PX.test(el.style.height));
    try { window.focus(); } catch (e) {}
    drag = {
      el: el, resize: true, x: event.clientX, y: event.clientY, moved: false, w: w, h: h,
      before: inlineOf(el, ["width", "height"]), refuse: units ? "resize" : null, select: document.documentElement.style.userSelect
    };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch (e) {}
  }

  /** The size a resize drag has reached. Shift keeps the ratio, following the side the pointer moved further. */
  function sizeFor(start, dx, dy, keepRatio) {
    var w = start.w + dx, h = start.h + dy;
    if (keepRatio) {
      var factor = Math.abs(dx) / start.w >= Math.abs(dy) / start.h ? w / start.w : h / start.h;
      w = start.w * factor;
      h = start.h * factor;
    }
    return { width: Math.max(1, Math.round(w)) + "px", height: Math.max(1, Math.round(h)) + "px" };
  }

  /** Where a drag has got to: the element's size for a resize, its position for a move. */
  function dragStyle(drag, event) {
    var dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    return drag.resize ? sizeFor(drag, dx, dy, event.shiftKey) : styleFor(drag.base, dx, dy);
  }

  // ---- Text editing ----

  /** How the canvas finds a text node in the page's source; see textTargetSchema. */
  function locateText(node) {
    var el = node.parentNode;
    if (!el || el.nodeType !== 1 || !document.body || !document.body.contains(el)) return null;
    var index = 0;
    for (var c = el.firstChild; c && c !== node; c = c.nextSibling) if (c.nodeType === 3) index++;
    var path = [];
    var cur = el;
    while (cur !== document.body) {
      var id = cur.getAttribute("data-dc-id");
      if (id && id.length <= 120 && document.querySelectorAll('[data-dc-id="' + CSS.escape(id) + '"]').length === 1) {
        return { dcId: id, path: path, index: index };
      }
      var parent = cur.parentElement;
      if (!parent || path.length >= 64) return null;
      path.unshift(Array.prototype.indexOf.call(parent.children, cur));
      cur = parent;
    }
    return { path: path, index: index };
  }

  function findText(target) {
    var el = null;
    try {
      el = target.dcId ? document.querySelector('[data-dc-id="' + CSS.escape(target.dcId) + '"]') : document.body;
    } catch (e) { return null; }
    for (var i = 0; el && i < target.path.length; i++) el = el.children[target.path[i]];
    if (!el) return null;
    var n = 0;
    for (var c = el.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== 3) continue;
      if (n === target.index) return c;
      n++;
    }
    return null;
  }

  function directTexts(el) {
    var out = [];
    for (var c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3 && /\S/.test(c.data)) out.push(c);
    return out;
  }

  function hitsText(node, x, y) {
    var range = document.createRange();
    range.selectNodeContents(node);
    var rects = range.getClientRects();
    for (var i = 0; i < rects.length; i++) {
      var r = rects[i];
      if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) return true;
    }
    return false;
  }

  /** The text node under the pointer, else the one run of text of the element (or a parent) there. */
  function textAt(event) {
    var node = null;
    if (document.caretPositionFromPoint) {
      var position = document.caretPositionFromPoint(event.clientX, event.clientY);
      if (position) node = position.offsetNode;
    } else if (document.caretRangeFromPoint) {
      var range = document.caretRangeFromPoint(event.clientX, event.clientY);
      if (range) node = range.startContainer;
    }
    if (node && node.nodeType === 3 && /\S/.test(node.data) && hitsText(node, event.clientX, event.clientY)) return node;
    for (var el = event.target; el && el.nodeType === 1 && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      var texts = directTexts(el);
      if (texts.length === 1) return texts[0];
      if (texts.length > 1) break;
    }
    return null;
  }

  function firstText(el) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (var node = walker.nextNode(); node; node = walker.nextNode()) {
      if (/\S/.test(node.data) && editableText(node) === true) return node;
    }
    return null;
  }

  /** true, or why the text can't be edited in place. */
  function editableText(node) {
    var parent = node.parentNode;
    if (!parent || parent.nodeType !== 1 || isOurs(parent)) return "no-text";
    if (parent.namespaceURI !== "http://www.w3.org/1999/xhtml") return "svg";
    if (parent.closest("script,style,textarea,select,option,title,noscript")) return "no-text";
    return true;
  }

  function startEdit(node) {
    var why = editableText(node);
    if (why !== true) { post({ type: "uneditable", reason: why }); return; }
    var target = locateText(node);
    if (!target) { post({ type: "uneditable", reason: "no-text" }); return; }
    var span = document.createElement("span");
    span.setAttribute("data-dc-editing", "");
    try { span.contentEditable = "plaintext-only"; } catch (e) {}
    if (span.contentEditable !== "plaintext-only") span.contentEditable = "true";
    span.style.cssText = "outline:none;user-select:text;-webkit-user-select:text;";
    span.setAttribute("spellcheck", "false");
    node.parentNode.replaceChild(span, node);
    span.appendChild(node);
    editing = { span: span, before: node.data, target: target };
    selected = null;
    hovered = null;
    span.addEventListener("blur", function () { endEdit(true); });
    span.addEventListener("paste", function (event) {
      event.preventDefault();
      var text = (event.clipboardData && event.clipboardData.getData("text/plain")) || "";
      document.execCommand("insertText", false, text.replace(/\s*[\r\n]+\s*/g, " "));
    });
    span.addEventListener("beforeinput", function (event) {
      if (event.inputType === "insertParagraph" || event.inputType === "insertLineBreak") event.preventDefault();
    });
    post({ type: "editing", on: true });
    try { window.focus(); } catch (e) {}
    span.focus();
    var selection = window.getSelection();
    if (selection) {
      var all = document.createRange();
      all.selectNodeContents(span);
      selection.removeAllRanges();
      selection.addRange(all);
    }
    schedule();
  }

  function endEdit(commit) {
    var done = editing;
    if (!done) return;
    editing = null;
    var text = commit ? done.span.textContent : done.before;
    // The browser types non-breaking spaces where a plain one would collapse.
    if (commit && done.before.indexOf("\u00a0") < 0) text = text.replace(/\u00a0/g, " ");
    var node = document.createTextNode(text);
    if (done.span.parentNode) done.span.parentNode.replaceChild(node, done.span);
    var selection = window.getSelection();
    if (selection) selection.removeAllRanges();
    // The text first: the canvas starts writing it before it hears the typing is over, so it can wait for the write.
    if (commit && text !== done.before) post({ type: "text-edited", target: done.target, before: done.before, after: text });
    post({ type: "editing", on: false });
    schedule();
  }

  function inEditor(el) {
    return !!(editing && el && (el === editing.span || editing.span.contains(el)));
  }

  /** Tweak values: custom properties on the root, which beat the page's own :root rules. */
  function applyTweaks(vars) {
    var root = document.documentElement;
    if (!root || !vars) return;
    Object.keys(vars).forEach(function (name) {
      if (!/^--[A-Za-z0-9_-]{1,60}$/.test(name)) return;
      var value = String(vars[name] || "");
      if (value) root.style.setProperty(name, value);
      else root.style.removeProperty(name);
    });
  }

  /** Each visible text piece of the element, for joinTexts. */
  function textOf(el) {
    var pieces = [];
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    var node;
    while ((node = walker.nextNode()) && pieces.length < 80) {
      var parent = node.parentElement;
      if (parent && /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(parent.tagName)) continue;
      pieces.push(node.data);
    }
    return joinTexts(pieces);
  }

  /** Up to three tags from the outermost to the element; the canvas names them for a designer. */
  function crumbsOf(el) {
    var out = [];
    for (var at = el; at && at !== document.body && at !== document.documentElement && out.length < 3; at = at.parentElement) {
      out.unshift(at.tagName.toLowerCase());
    }
    return out;
  }

  /** The picked element's children the person stepped up from, so ↓ can go back down. */
  var pickTrail = [];

  function postPick(el, region) {
    picked = el;
    pickRegion = region || null;
    schedule();
    var info = describe(el);
    if (region) {
      info.region = region;
      // The popover opens beside the box the person drew, not beside the element under its centre
      var view = { x: region.x - window.scrollX, y: region.y - window.scrollY, width: region.width, height: region.height };
      post({ type: "pick", picked: info, viewport: view, crumbs: crumbsOf(el) });
      return;
    }
    post({ type: "pick", picked: info, viewport: viewRect(el), crumbs: crumbsOf(el) });
  }

  function describe(el) {
    var info = {
      path: cssPath(el),
      tag: el.tagName.toLowerCase(),
      text: textOf(el),
      html: String(el.outerHTML || "").slice(0, 1200),
      rect: pageRect(el)
    };
    var dcId = el.getAttribute("data-dc-id");
    if (dcId) info.dcId = dcId.slice(0, 120);
    return info;
  }

  function find(pin) {
    var el = null;
    try {
      if (pin.dcId) el = document.querySelector('[data-dc-id="' + CSS.escape(pin.dcId) + '"]');
      if (!el && pin.path) el = document.querySelector(pin.path);
    } catch (e) { el = null; }
    return el;
  }

  // ---- What a tweak drives ----

  var VAR_REF = /var\(\s*(--[A-Za-z0-9_-]+)/g;
  var PSEUDO_ELEMENT = /::?(?:before|after|first-line|first-letter|marker|placeholder|selection|backdrop|file-selector-button)\b/g;
  var DYNAMIC = /:(?:hover|focus|focus-visible|focus-within|active|visited|target)\b/g;

  /** "a: b; c: url(x;y)" as [{prop, value}], keeping semicolons inside parentheses and quotes. */
  function declarations(text) {
    var out = [], depth = 0, quote = "", cur = "";
    function push() {
      var i = cur.indexOf(":");
      if (i > 0) out.push({ prop: cur.slice(0, i).trim().toLowerCase(), value: cur.slice(i + 1) });
      cur = "";
    }
    for (var k = 0; k < text.length; k++) {
      var ch = text[k];
      if (quote) { if (ch === quote) quote = ""; }
      else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "(") depth++;
      else if (ch === ")") depth = Math.max(0, depth - 1);
      else if (ch === ";" && depth === 0) { push(); continue; }
      cur += ch;
    }
    push();
    return out;
  }

  /**
   * Every place the page's CSS reads a variable: the rules (and inline styles) that use it, with the
   * properties, and which custom properties are themselves made from other variables.
   */
  function scan() {
    if (scanCache && Date.now() - scanCache.at < 800) return scanCache;
    var direct = {}, derived = {};
    function note(target, text) {
      declarations(text || "").forEach(function (d) {
        VAR_REF.lastIndex = 0;
        var m;
        while ((m = VAR_REF.exec(d.value))) {
          if (d.prop.indexOf("--") === 0) (derived[d.prop] = derived[d.prop] || []).push(m[1]);
          else (direct[m[1]] = direct[m[1]] || []).push({ target: target, prop: d.prop });
        }
      });
    }
    function walk(rules) {
      for (var i = 0; i < rules.length; i++) {
        var rule = rules[i];
        if (rule.selectorText !== undefined && rule.style) note(rule.selectorText, rule.style.cssText);
        if (rule.cssRules) walk(rule.cssRules);
      }
    }
    for (var i = 0; i < document.styleSheets.length; i++) {
      try { walk(document.styleSheets[i].cssRules); } catch (e) {}
    }
    var styled = document.querySelectorAll("[style]");
    for (var j = 0; j < styled.length; j++) if (!isOurs(styled[j])) note(styled[j], styled[j].getAttribute("style"));
    scanCache = { at: Date.now(), direct: direct, derived: derived, uses: {} };
    return scanCache;
  }

  function elementsFor(target) {
    if (typeof target !== "string") return [target];
    var parts = target.split(",").map(function (part) { return part.replace(PSEUDO_ELEMENT, "").replace(DYNAMIC, "").trim(); })
      .filter(function (part) { return part && !/[>+~]$/.test(part); });
    if (!parts.length) return [];
    try { return [].slice.call(document.querySelectorAll(parts.join(","))); } catch (e) { return []; }
  }

  /** The elements a variable reaches, each with the properties that read it. */
  function usesOf(name) {
    var s = scan();
    if (s.uses[name]) return s.uses[name];
    var names = [name], seen = {};
    seen[name] = true;
    for (var i = 0; i < names.length; i++) {
      for (var prop in s.derived) {
        if (!seen[prop] && s.derived[prop].indexOf(names[i]) >= 0) { seen[prop] = true; names.push(prop); }
      }
    }
    var found = [], props = [];
    names.forEach(function (n) {
      (s.direct[n] || []).forEach(function (use) {
        elementsFor(use.target).forEach(function (el) {
          if (isOurs(el) || !(el === document.documentElement || (document.body && document.body.contains(el)))) return;
          var at = found.indexOf(el);
          if (at < 0) { found.push(el); props.push([use.prop]); }
          else if (props[at].indexOf(use.prop) < 0) props[at].push(use.prop);
        });
      });
    });
    s.uses[name] = { elements: found, props: props };
    return s.uses[name];
  }

  function reportTweakUses() {
    if (!tweakNames.length) return;
    scanCache = null;
    var counts = {};
    tweakNames.forEach(function (name) { counts[name] = usesOf(name).elements.length; });
    post({ type: "tweak-uses", counts: counts });
  }

  /** The listed tweaks that drive the element under the pointer, or one of its parents below <body>. */
  function tweaksAt(el) {
    var out = [];
    tweakNames.forEach(function (name) {
      var found = usesOf(name).elements;
      for (var x = el; x && x.nodeType === 1 && x !== document.body && x !== document.documentElement; x = x.parentElement) {
        if (found.indexOf(x) >= 0) { out.push(name); break; }
      }
    });
    return out;
  }

  function hoverTweaks(el) {
    var names = el && tweakNames.length ? tweaksAt(el) : [];
    var key = names.join(" ");
    if (key === lastTweakHover) return;
    lastTweakHover = key;
    post({ type: "tweak-hover", names: names });
  }

  /**
   * A box for an element, measured where it would be when the tweak currently hides it. The page's
   * own inline style is put back exactly, within the same task, so nothing is ever drawn shown.
   */
  function measure(el) {
    var cs = getComputedStyle(el);
    var hidden = cs.display === "none";
    var saved = null;
    if (hidden) {
      saved = {
        attr: el.getAttribute("style"),
        display: [el.style.getPropertyValue("display"), el.style.getPropertyPriority("display")],
        visibility: [el.style.getPropertyValue("visibility"), el.style.getPropertyPriority("visibility")]
      };
      touched.push(el);
      el.style.setProperty("display", "block", "important");
      el.style.setProperty("visibility", "hidden", "important");
    }
    var r = el.getBoundingClientRect();
    var radius = cs.borderTopLeftRadius || "0";
    var px = /%$/.test(radius) ? (parseFloat(radius) / 100) * r.width : parseFloat(radius) || 0;
    if (saved) {
      if (saved.attr === null) el.removeAttribute("style");
      else {
        if (saved.display[0]) el.style.setProperty("display", saved.display[0], saved.display[1]); else el.style.removeProperty("display");
        if (saved.visibility[0]) el.style.setProperty("visibility", saved.visibility[0], saved.visibility[1]); else el.style.removeProperty("visibility");
      }
    }
    return { r: r, radius: px, hidden: hidden };
  }

  /** Outlines what the shown tweak drives; the rest of the page is left as it is. */
  function drawTweak() {
    while (tweakLayer.firstChild) tweakLayer.removeChild(tweakLayer.firstChild);
    if (!tweakShown) return;
    var use = usesOf(tweakShown);
    var pad = 3 * scale;
    var tagged = false;
    use.elements.forEach(function (el, i) {
      var m = measure(el);
      // Inside something hidden there is nowhere to point at.
      if (m.r.width === 0 && m.r.height === 0) return;
      var box = document.createElement("div");
      box.className = "tw" + (m.hidden ? " hidden" : "");
      box.style.left = m.r.left + window.scrollX - pad + "px";
      box.style.top = m.r.top + window.scrollY - pad + "px";
      box.style.width = m.r.width + pad * 2 + "px";
      box.style.height = m.r.height + pad * 2 + "px";
      box.style.borderRadius = m.radius + pad + "px";
      box.style.borderWidth = 1.5 * scale + "px";
      if (!tagged) {
        tagged = true;
        // One tag per artboard names what the tweak sets.
        var tag = document.createElement("span");
        tag.className = "tag";
        // The tweak's own label ("Accent"), not the CSS property it sets.
        tag.textContent = (tweakLabels[tweakShown] || tweakShown) + (m.hidden ? " (hidden)" : "");
        tag.style.transform = "scale(" + scale + ")";
        // The chip sits outside the element, never over its content: above it when the page has room, else below.
        var chipH = 19 * scale;
        if (m.r.top + window.scrollY - pad >= chipH) { tag.style.margin = "0 0 " + 2 * scale + "px"; }
        else { tag.style.bottom = "auto"; tag.style.top = "100%"; tag.style.margin = 2 * scale + "px 0 0"; tag.style.borderRadius = "0 4px 4px 4px"; tag.style.transformOrigin = "0 0"; }
        box.appendChild(tag);
      }
      tweakLayer.appendChild(box);
    });
  }

  function ensureLayer() {
    if (layer || !document.documentElement) return;
    host = document.createElement("design-canvas-overlay");
    host.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none;";
    var root = host.attachShadow ? host.attachShadow({ mode: "closed" }) : host;
    // No scrollbar drawn inside an artboard: the page still scrolls, and the canvas reports its height.
    document.documentElement.style.scrollbarWidth = "none";
    var style = document.createElement("style");
    style.textContent = [
      ".box{position:absolute;pointer-events:none;border-radius:3px;box-sizing:border-box;display:none}",
      ":host{--sel:#0d99ff}",
      ".hover{border:1.5px solid #d97757;background:rgba(217,119,87,.08)}",
      ".pick{border:2px solid #d97757;background:rgba(217,119,87,.12)}",
      ".hover.move{border-color:var(--sel);background:transparent}",
      ".sel{border:1.5px solid var(--sel);border-radius:0}",
      ".hover,.pick,.sel,.tw{box-shadow:0 0 0 1px rgba(255,255,255,.85),inset 0 0 0 1px rgba(0,0,0,.18)}",
      ".sel i{position:absolute;width:10px;height:10px;margin:-5px 0 0 -5px;background:#fff;border:1.5px solid var(--sel);box-sizing:border-box}",
      ".sel.text{border-radius:2px}.sel.text i{display:none}",
      ".sel i:nth-child(-n+3){display:none}.sel i:nth-child(4){left:100%;top:100%;pointer-events:auto;cursor:nwse-resize}",
      ".sel.tiny i:nth-child(4){display:none}",
      ".sel i:nth-child(4)::before{content:'';position:absolute;left:-8.5px;top:-8.5px;width:24px;height:24px}",
      ".sel .chip{position:absolute;left:0;height:17px;padding:0 5px;border-radius:4px;background:var(--sel);color:#fff;",
      "font:600 10.5px/17px ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;transform-origin:0 0;pointer-events:none}",
      ".sel .chip.above{transform-origin:0 100%}",
      ".pin{position:absolute;min-width:20px;height:20px;padding:0 5px;margin:-10px 0 0 -10px;border-radius:10px 10px 10px 2px;--s:1;--k:1;z-index:1;",
      "transform:scale(calc(var(--s) * var(--k)));transition:transform 120ms cubic-bezier(.23,1,.32,1),background-color 200ms ease,opacity 200ms ease;",
      "color:#fff;font:600 11px/17px system-ui,sans-serif;text-align:center;pointer-events:auto;cursor:pointer;",
      "box-shadow:0 1px 3px rgba(0,0,0,.35);border:1.5px solid #fff;box-sizing:border-box;user-select:none;white-space:nowrap}",
      ".pin.big{font-size:9.5px}",
      ".still .pin{transition:background-color 200ms ease,opacity 200ms ease}",
      ".pin.selected,.pin:hover{z-index:2}.pin.selected{--k:1.25}",
      ".pin.pending{background:var(--pin-pending," + COLORS.pending + ")}.pin.sent{background:" + COLORS.sent + "}",
      ".pin.resolved{background:#fff;color:" + COLORS.resolved + ";border-color:" + COLORS.resolved + "}",
      ".pin.resolved.resolving{background:" + COLORS.resolved + ";color:#fff;border-color:#fff}",
      ".pin.leaving{opacity:0;--k:.8;pointer-events:none}",
      ".pin.pop{animation:pin-in 160ms cubic-bezier(.23,1,.32,1) both}",
      "@keyframes pin-in{from{opacity:0;transform:scale(calc(var(--s) * .6))}}",
      "@media (prefers-reduced-motion:reduce){.pin{transition:opacity 120ms,background-color 120ms}.pin.leaving{--k:1}.pin.pop{animation-name:pin-fade}",
      "@keyframes pin-fade{from{opacity:0}}}",
      ".tw{position:absolute;box-sizing:border-box;border:1.5px solid var(--sel);background:transparent;pointer-events:none}",
      ".tw.hidden{border-style:dashed;background:transparent}",
      ".tw .tag{position:absolute;left:0;bottom:100%;margin-bottom:2px;padding:0 5px;height:17px;border-radius:4px 4px 4px 0;background:var(--sel);",
      "color:#fff;font:600 10.5px/17px ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;transform-origin:0 100%}",
      ".grid{position:fixed;inset:0;pointer-events:none;display:none;",
      "background-image:linear-gradient(to right,rgba(120,120,255,.3) 1px,transparent 1px),linear-gradient(to bottom,rgba(120,120,255,.3) 1px,transparent 1px),",
      "linear-gradient(to right,rgba(120,120,255,.16) 1px,transparent 1px),linear-gradient(to bottom,rgba(120,120,255,.16) 1px,transparent 1px);",
      "background-size:64px 64px,64px 64px,8px 8px,8px 8px}"
    ].join("");
    root.appendChild(style);
    grid = document.createElement("div");
    grid.className = "grid";
    hoverBox = document.createElement("div");
    hoverBox.className = "box hover";
    pickBox = document.createElement("div");
    pickBox.className = "box pick";
    selBox = document.createElement("div");
    selBox.className = "box sel";
    for (var h = 0; h < 4; h++) selBox.appendChild(document.createElement("i"));
    selChip = document.createElement("span");
    selChip.className = "chip";
    selBox.appendChild(selChip);
    selBox.children[3].addEventListener("pointerdown", startResize);
    layer = document.createElement("div");
    tweakLayer = document.createElement("div");
    root.appendChild(tweakLayer);
    root.appendChild(grid);
    root.appendChild(selBox);
    root.appendChild(hoverBox);
    root.appendChild(pickBox);
    root.appendChild(layer);
    document.documentElement.appendChild(host);
  }

  function place(box, rect, border) {
    if (!rect) { box.style.display = "none"; return; }
    box.style.display = "block";
    box.style.borderWidth = border * scale + "px";
    box.style.left = rect.x + "px";
    box.style.top = rect.y + "px";
    box.style.width = rect.width + "px";
    box.style.height = rect.height + "px";
  }

  function pinClasses(pin, el) {
    var status = COLORS[pin.status] ? pin.status : "pending";
    return "pin " + status + (pin.id === selectedId ? " selected" : "") + (el.classList.contains("pop") ? " pop" : "") +
      (el.classList.contains("resolving") ? " resolving" : "") + (pin.number >= 100 ? " big" : "");
  }

  /** Pins are kept by comment id and updated in place; only new and removed ones touch the DOM. */
  function renderPins(maxX) {
    var live = {};
    // A zoom change must not animate the pins' scale: the transform transition is for select only
    if (scale !== pinScale) {
      pinScale = scale;
      layer.classList.add("still");
      requestAnimationFrame(function () { layer.classList.remove("still"); });
    }
    var list = pins.slice().sort(function (a, b) { return a.number - b.number; });
    var spots = list.map(function (pin) {
      // An area comment's pin sits on its box's top-left corner, wherever the page's elements are
      if (pin.region) {
        var half = 10 * scale;
        return { x: Math.min(Math.max(pin.region.x, half), Math.max(maxX - half, half)), y: Math.max(pin.region.y, half) };
      }
      var el = find(pin);
      return pinPosition(el ? pageRect(el) : pin.rect, maxX, scale);
    });
    spots = fanOutPins(spots, scale, maxX);
    list.forEach(function (pin, i) {
      live[pin.id] = true;
      var dot = pinEls[pin.id];
      var fresh = !dot;
      if (fresh) {
        dot = document.createElement("div");
        dot.className = "pin";
        // The first list after load is not animated, so a full set of pins does not all pop at once
        if (pinsKnown && !pinsKnown[pin.id]) dot.classList.add("pop");
        dot.addEventListener("animationend", function () { dot.classList.remove("pop"); });
        dot.addEventListener("click", function (event) {
          event.preventDefault();
          event.stopPropagation();
          post({ type: "pin", id: dot._pin.id, viewport: viewRect(dot) });
        });
        pinEls[pin.id] = dot;
        layer.appendChild(dot);
      }
      var wasStatus = dot._pin && dot._pin.status;
      dot._pin = pin;
      if (!fresh && wasStatus !== "resolved" && pin.status === "resolved") {
        // Turn green and hold a moment, so Resolve shows its result, then settle to the hollow pin
        dot.classList.add("resolving");
        clearTimeout(dot._hold);
        dot._hold = setTimeout(function () { dot.classList.remove("resolving"); schedule(); }, 350);
      }
      dot.className = pinClasses(pin, dot);
      var text = pin.status === "resolved" ? "\u2713" : String(pin.number);
      var sizeKey = text + (pin.number >= 100 ? "b" : "");
      if (dot._key !== sizeKey) {
        dot.textContent = text;
        dot._key = sizeKey;
        // Auto width: keep the centre on the anchor
        dot.style.marginLeft = -(dot.offsetWidth / 2) + "px";
      }
      dot.title = "#" + pin.number;
      dot.style.setProperty("--s", String(scale));
      dot.style.left = spots[i].x + "px";
      dot.style.top = spots[i].y + "px";
    });
    // Ones that left the list (resolved and hidden, or deleted) fade out, then go
    Object.keys(pinEls).forEach(function (id) {
      if (live[id]) return;
      var gone = pinEls[id];
      delete pinEls[id];
      clearTimeout(gone._hold);
      gone.classList.remove("pop");
      gone.classList.add("leaving");
      var drop = function () { if (gone.parentNode) gone.parentNode.removeChild(gone); };
      gone.addEventListener("transitionend", drop);
      setTimeout(drop, 300);
    });
    // Known only once there is a first real list, so pins arriving after an empty one do not all pop
    if (pins.length) {
      pinsKnown = pinsKnown || {};
      pins.forEach(function (pin) { pinsKnown[pin.id] = true; });
    }
  }

  /** Guides at any zoom: lines stay about one screen px wide, and the spacing widens until it is readable. */
  function drawGrid() {
    var key = String(scale);
    if (grid._key === key) return;
    grid._key = key;
    var major = 64;
    while (major / scale < 12) major *= 2;
    var minor = 8 / scale >= 6 ? 8 : major;
    var lw = Math.max(1, scale) + "px";
    function lines(color, dir) { return "linear-gradient(to " + dir + "," + color + " " + lw + ",transparent " + lw + ")"; }
    var strong = "rgba(120,120,255,.3)", faint = "rgba(120,120,255,.16)";
    grid.style.backgroundImage = [lines(strong, "right"), lines(strong, "bottom"), lines(faint, "right"), lines(faint, "bottom")].join(",");
    grid.style.backgroundSize = [major, major, minor, minor].map(function (n) { return n + "px " + n + "px"; }).join(",");
  }

  function render() {
    frameQueued = false;
    ensureLayer();
    if (!layer) return;
    // Under 50% zoom an 8px grid turns to moire
    grid.style.display = guides ? "block" : "none";
    if (guides) drawGrid();
    var areaOn = !!(areaDrag && areaDrag.on);
    var hovering = (mode === "comment" || mode === "move") && hovered && hovered.isConnected && hovered !== selected && !drag && !editing && !areaOn;
    hoverBox.className = "box hover" + (mode === "move" ? " move" : "");
    place(hoverBox, hovering ? pageRect(hovered) : null, 1.5);
    // The box being dragged, then the box of the area picked, then the picked element, then the selected comment's area
    var outline = null;
    if (areaOn) outline = areaDrag.rect;
    else if (picked && pickRegion) outline = pickRegion;
    else if (picked && picked.isConnected) outline = pageRect(picked);
    else if (checkShown && checkShown.isConnected) outline = pageRect(checkShown);
    else if (mode !== "preview" && selectedId) {
      for (var p = 0; p < pins.length; p++) if (pins[p].id === selectedId && pins[p].region) outline = pins[p].region;
    }
    place(pickBox, outline, 2);
    var boxed = editing ? editing.span : mode === "move" && selected && selected.isConnected ? selected : null;
    var selRect = boxed ? pageRect(boxed) : null;
    var maxX = document.documentElement.clientWidth || window.innerWidth;
    var maxY = pageHeight();
    var tiny = !!selRect && (selRect.width / scale < 28 || selRect.height / scale < 28);
    selBox.className = "box sel" + (editing ? " text" : "") + (tiny ? " tiny" : "");
    place(selBox, selRect, 1.5);
    for (var c = 0; c < selBox.children.length; c++) selBox.children[c].style.transform = "scale(" + scale + ")";
    if (selRect) {
      // Keep the handle inside the page: half of it would be cut off at the edge
      var handle = selBox.children[3];
      var inX = selRect.x + selRect.width > maxX - 5 * scale;
      var inY = selRect.y + selRect.height > maxY - 5 * scale;
      handle.style.translate = (inX ? -5 * scale : 0) + "px " + (inY ? -5 * scale : 0) + "px";
      // The chip names the selection: its size while resizing, its position while moving, else its id
      var chipText = "";
      if (editing) chipText = "";
      else if (drag && drag.moved && drag.resize) chipText = Math.round(selRect.width) + " × " + Math.round(selRect.height) + (drag.shift ? "" : "  ⇧ keeps ratio");
      else if (drag && drag.moved) chipText = Math.round(selRect.x) + ", " + Math.round(selRect.y);
      else if (mode === "move" && boxed === selected && boxed.getAttribute("data-dc-id")) chipText = boxed.getAttribute("data-dc-id");
      selChip.style.display = chipText ? "block" : "none";
      selChip.textContent = chipText;
      // Above the selection when there is room, else below, else inside its top-left corner
      var above = selRect.y - 26 * scale >= 0;
      var inside = !above && selRect.y + selRect.height + 26 * scale > maxY;
      selChip.className = "chip" + (above ? " above" : "");
      // Keep the chip inside the page: pull it left of the right edge, never past the left one
      var chipW = selChip.offsetWidth * scale;
      selChip.style.left = Math.max(-selRect.x, Math.min(0, maxX - selRect.x - chipW)) + "px";
      selChip.style.top = inside ? "2px" : above ? "auto" : "calc(100% + " + 4 * scale + "px)";
      selChip.style.bottom = above ? "calc(100% + " + 4 * scale + "px)" : "auto";
    }
    drawTweak();
    // Preview shows the page as it is, without the pins
    layer.style.display = mode === "preview" ? "none" : "block";
    renderPins(maxX);
    reportSize();
  }

  /**
   * The tool's cursor over the whole page, the page's own cursors included: a comment bubble in
   * Comment, a plain arrow in Move (the page's buttons do nothing there). Preview keeps the page's.
   */
  function showToolCursor() {
    var html = document.documentElement;
    if (!html) return;
    if (!document.querySelector("style[data-dc-cursor]")) {
      var style = document.createElement("style");
      style.setAttribute("data-dc-cursor", "");
      style.textContent = 'html[data-dc-tool="comment"], html[data-dc-tool="comment"] * { cursor: ' + COMMENT_CURSOR + ' !important; }' +
        'html[data-dc-tool="move"], html[data-dc-tool="move"] * { cursor: default !important; }' +
        'html[data-dc-tool] [data-dc-editing], html[data-dc-tool] [data-dc-editing] * { cursor: text !important; }';
      (document.head || html).appendChild(style);
    }
    html.setAttribute("data-dc-tool", mode);
  }

  function schedule() {
    if (frameQueued) return;
    frameQueued = true;
    requestAnimationFrame(render);
  }

  function editable(el) {
    return !!(el && el.closest && el.closest("input,textarea,select,[contenteditable=''],[contenteditable='true']"));
  }

  function canScroll(el, dx, dy) {
    for (var node = el; node && node.nodeType === 1; node = node.parentElement) {
      if (isOurs(node)) return false;
      var style = getComputedStyle(node);
      var scroller = node === document.documentElement || node === document.body;
      var y = scroller || /(auto|scroll|overlay)/.test(style.overflowY);
      var x = scroller || /(auto|scroll|overlay)/.test(style.overflowX);
      if (y && dy > 0 && node.scrollTop + node.clientHeight < node.scrollHeight - 1) return true;
      if (y && dy < 0 && node.scrollTop > 0) return true;
      if (x && dx > 0 && node.scrollLeft + node.clientWidth < node.scrollWidth - 1) return true;
      if (x && dx < 0 && node.scrollLeft > 0) return true;
    }
    var se = document.scrollingElement || document.documentElement;
    if (dy > 0 && window.scrollY + window.innerHeight < se.scrollHeight - 1) return true;
    if (dy < 0 && window.scrollY > 0) return true;
    return false;
  }

  window.addEventListener("message", function (event) {
    if (event.source !== window.parent) return;
    var data = event.data;
    if (!data || data.mark !== MARK) return;
    if (data.type === "mode") {
      mode = ["move", "hand", "comment", "preview"].indexOf(data.mode) >= 0 ? data.mode : "preview";
      hovered = null;
      areaDrag = null;
      if (mode !== "move") { selected = null; drag = null; endEdit(true); }
      showToolCursor();
    } else if (data.type === "set-style") {
      var styled = data.dcId ? document.querySelector('[data-dc-id="' + CSS.escape(data.dcId) + '"]') : null;
      if (styled && data.style) applyStyle(styled, data.style);
    } else if (data.type === "set-text") {
      var textNode = data.target ? findText(data.target) : null;
      if (textNode && typeof data.text === "string") textNode.data = data.text;
    } else if (data.type === "tweaks") {
      applyTweaks(data.vars);
    } else if (data.type === "tweak-scan") {
      tweakLabels = data.labels && typeof data.labels === "object" ? data.labels : {};
      tweakNames = Array.isArray(data.names) ? data.names.filter(function (n) { return /^--[A-Za-z0-9_-]{1,60}$/.test(n); }) : [];
      if (!tweakNames.length) { tweakShown = null; hoverTweaks(null); }
      reportTweakUses();
    } else if (data.type === "tweak-show") {
      tweakShown = typeof data.name === "string" && /^--[A-Za-z0-9_-]{1,60}$/.test(data.name) ? data.name : null;
    } else if (data.type === "checks-run") {
      // A check that throws says so: an empty report would tell the person the page is fine when nobody looked.
      var result;
      try { result = runChecks(); } catch (e) { result = { findings: [], partial: true, failed: true }; }
      post({ type: "checks", findings: result.findings, partial: result.partial, failed: !!result.failed });
    } else if (data.type === "checks-show") {
      var shownEl = find({ dcId: typeof data.dcId === "string" ? data.dcId : "", path: typeof data.path === "string" ? data.path : "" });
      if (checkTimer) clearTimeout(checkTimer);
      checkShown = shownEl && !isOurs(shownEl) ? shownEl : null;
      checkTimer = setTimeout(function () { checkShown = null; schedule(); }, 2600);
    } else if (data.type === "pins") {
      pins = Array.isArray(data.pins) ? data.pins : [];
      selectedId = data.selectedId || null;
      if (host && typeof data.pendingColor === "string" && /^#[0-9a-fA-F]{3,8}$/.test(data.pendingColor)) host.style.setProperty("--pin-pending", data.pendingColor);
    } else if (data.type === "guides") {
      guides = !!data.on;
    } else if (data.type === "zoom") {
      scale = data.zoom > 0 ? 1 / data.zoom : 1;
      wholeBoard = !!data.whole;
      openBoard = !!data.open;
    } else if (data.type === "pick-step") {
      if (!picked || !picked.isConnected || pickRegion) return;
      if (data.dir === "parent") {
        var up = picked.parentElement;
        if (!up || up === document.documentElement || isOurs(up)) return;
        pickTrail.push(picked);
        postPick(up);
      } else if (data.dir === "child" && pickTrail.length) {
        var down = pickTrail.pop();
        if (down && down.isConnected) postPick(down);
      }
    } else if (data.type === "clear-selection") {
      picked = null;
      pickRegion = null;
      selected = null;
      hovered = null;
      endEdit(true);
    } else if (data.type === "capture") {
      var captureId = typeof data.id === "string" ? data.id.slice(0, 80) : "";
      capturePage(Number(data.width), Number(data.height), Number(data.scale) > 0 && Number(data.scale) <= 4 ? Number(data.scale) : 2, isOurs).then(
        function (done) { post({ type: "captured", id: captureId, width: done.width, height: done.height, bytes: done.bytes }); },
        function (error) { post({ type: "capture-failed", id: captureId, code: error && error.code ? error.code : "failed", text: String(error && error.message || error).slice(0, 300) }); }
      );
    } else if (data.type === "clear-hover") {
      hoverTweaks(null);
      if (!hovered) return;
      hovered = null;
    }
    schedule();
  });

  document.addEventListener("mousemove", function (event) {
    if (tweakNames.length && mode !== "hand" && !isOurs(event.target)) hoverTweaks(event.target);
    if ((mode !== "comment" && mode !== "move") || editing) return;
    var next = mode === "move" ? movable(event.target) : target(event.target, event.altKey);
    if (next !== hovered) { hovered = next; schedule(); }
  }, true);

  // The pointer left the page (into the canvas or another artboard).
  document.documentElement.addEventListener("mouseleave", function () {
    if (hovered) { hovered = null; schedule(); }
  });
  document.addEventListener("mouseout", function (event) {
    if (!event.relatedTarget) hoverTweaks(null);
    if (!event.relatedTarget && hovered) { hovered = null; schedule(); }
  });

  // Comment and Move own the pointer: the page's own buttons, links and forms do nothing.
  ["mousedown", "mouseup", "pointerdown", "pointerup", "dblclick", "submit", "touchstart"].forEach(function (type) {
    document.addEventListener(type, function (event) {
      if ((mode !== "comment" && mode !== "move") || isOurs(event.target)) return;
      // The text being edited takes the pointer like any text field: caret, selection, double click.
      if (inEditor(event.target)) { event.stopPropagation(); return; }
      if (type === "dblclick" && mode === "move" && (wholeBoard || openBoard)) {
        post({ type: "board-open" });
      } else if (type === "dblclick" && mode === "move") {
        var node = textAt(event);
        if (node) startEdit(node);
        else post({ type: "uneditable", reason: "no-text" });
      }
      event.preventDefault();
      event.stopPropagation();
    }, true);
  });

  // Comment: a press that moves more than 6 screen px draws a box, which is the comment's area. A press that does not is a click.
  function cancelArea() {
    if (!areaDrag) return;
    if (areaDrag.on) document.documentElement.style.userSelect = areaDrag.select;
    areaDrag = null;
    clickSuppressed = true;
    schedule();
  }

  window.addEventListener("pointerdown", function (event) {
    if (mode !== "comment" || event.button !== 0 || spaceHeld || isOurs(event.target) || inEditor(event.target)) return;
    clickSuppressed = false;
    try { window.focus(); } catch (e) {}
    areaDrag = {
      id: event.pointerId, clientX: event.clientX, clientY: event.clientY,
      x: event.clientX + window.scrollX, y: event.clientY + window.scrollY,
      el: event.target, alt: event.altKey, on: false, rect: null, select: ""
    };
  }, true);

  window.addEventListener("pointermove", function (event) {
    if (!areaDrag || event.pointerId !== areaDrag.id) return;
    // The button was let go where the page could not hear it (outside the frame, before the box began): no box.
    if (!(event.buttons & 1)) {
      if (areaDrag.on) document.documentElement.style.userSelect = areaDrag.select;
      areaDrag = null;
      schedule();
      return;
    }
    if (!areaDrag.on) {
      if (Math.hypot(event.clientX - areaDrag.clientX, event.clientY - areaDrag.clientY) <= 6 * scale) return;
      areaDrag.on = true;
      hovered = null;
      areaDrag.select = document.documentElement.style.userSelect;
      document.documentElement.style.userSelect = "none";
      // Keeps the drag while the pointer leaves the page: the box ends at the page's edge
      try { document.documentElement.setPointerCapture(event.pointerId); } catch (e) {}
    }
    var maxX = document.documentElement.clientWidth || window.innerWidth;
    var x1 = Math.min(Math.max(event.clientX + window.scrollX, 0), maxX);
    var y1 = Math.min(Math.max(event.clientY + window.scrollY, 0), pageHeight());
    var x0 = Math.min(Math.max(areaDrag.x, 0), maxX);
    var y0 = Math.min(Math.max(areaDrag.y, 0), pageHeight());
    areaDrag.rect = { x: Math.min(x0, x1), y: Math.min(y0, y1), width: Math.abs(x1 - x0), height: Math.abs(y1 - y0) };
    schedule();
  }, true);

  window.addEventListener("pointerup", function (event) {
    var done = areaDrag;
    if (!done || event.pointerId !== done.id) return;
    areaDrag = null;
    if (!done.on) return;
    document.documentElement.style.userSelect = done.select;
    // The click that follows the release must not pick as well
    clickSuppressed = true;
    schedule();
    var box = done.rect;
    // Under 8 x 8 page px the person meant a click
    if (box.width < 8 && box.height < 8) {
      var small = target(done.el, done.alt);
      if (small) { pickTrail = []; postPick(small); }
      return;
    }
    var region = { x: Math.round(box.x), y: Math.round(box.y), width: Math.max(1, Math.round(box.width)), height: Math.max(1, Math.round(box.height)) };
    // The smallest element that contains the box's centre stands for the area wherever an element is read
    var centre = document.elementFromPoint(region.x + region.width / 2 - window.scrollX, region.y + region.height / 2 - window.scrollY);
    if (!centre || isOurs(centre) || centre === document.documentElement) centre = document.body;
    if (!centre) return;
    pickTrail = [];
    postPick(centre, region);
  }, true);
  window.addEventListener("pointercancel", cancelArea, true);
  // A press on an image or a link would start the browser's own drag, which cancels the pointer and so the box.
  window.addEventListener("dragstart", function (event) {
    if (mode === "comment" && !inEditor(event.target)) event.preventDefault();
  }, true);

  // Move: press selects the named element under the pointer, dragging moves it.
  window.addEventListener("pointerdown", function (event) {
    // Space held: the press pans the canvas, so the page gets no press and no element moves.
    if (spaceHeld && event.button === 0 && !isOurs(event.target)) {
      event.preventDefault();
      event.stopPropagation();
      panDrag = { x: event.clientX, y: event.clientY };
      return;
    }
    if (mode !== "move" || event.button !== 0 || isOurs(event.target)) return;
    if (inEditor(event.target)) return;
    endEdit(true);
    // Far out the page is a thumbnail: a press picks the whole board, not an element inside it.
    if (wholeBoard) { selected = null; hovered = null; post({ type: "board-press" }); schedule(); return; }
    var el = movable(event.target);
    // Pressing was cancelled so the page does nothing, which also kept focus away: take it, so the
    // arrow keys reach this page. The canvas shortcuts still work, since keys are forwarded.
    try { window.focus(); } catch (e) {}
    selected = el;
    hovered = null;
    if (el) post({ type: "selected" });
    schedule();
    // What can't move only says so once dragged, so a double click to edit text stays quiet.
    var page = event.target === document.documentElement || event.target === document.body;
    var base = el ? baseOf(el) : null;
    var keys = base && base.kind === "position" ? ["left", "top"] : ["translate"];
    drag = {
      el: el, base: base, x: event.clientX, y: event.clientY, moved: false,
      before: el && base ? inlineOf(el, keys) : null,
      refuse: !el ? (page ? "quiet" : "no-id") : !base ? "unit" : null
    };
    if (el && base) try { el.setPointerCapture(event.pointerId); } catch (e) {}
  }, true);

  window.addEventListener("pointermove", function (event) {
    if (panDrag) {
      var pan = { x: event.clientX - panDrag.x, y: event.clientY - panDrag.y };
      panDrag = { x: event.clientX, y: event.clientY };
      // The canvas pans by a wheel: the content moves with the pointer, so the wheel moves the other way.
      if (pan.x || pan.y) post({ type: "wheel", deltaX: -pan.x, deltaY: -pan.y, zoom: false, x: event.clientX, y: event.clientY });
      return;
    }
    if (!drag) return;
    var dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    if (drag.refuse) {
      if (drag.refuse !== "quiet") post({ type: "unmovable", reason: drag.refuse });
      drag = null;
      return;
    }
    drag.moved = true;
    if (drag.resize) document.documentElement.style.userSelect = "none";
    drag.shift = event.shiftKey;
    drag.last = dragStyle(drag, event);
    applyStyle(drag.el, drag.last);
    schedule();
  }, true);

  /** Ends a drag and commits the style it last previewed. */
  function endDrag() {
    if (!drag) return;
    var done = drag;
    drag = null;
    if (done.resize) document.documentElement.style.userSelect = done.select;
    if (done.moved) {
      if (done.resize) reportResized(done.el, done.before, done.last);
      else reportMove(done.el, done.before, done.last);
    }
    schedule();
  }
  window.addEventListener("pointerup", endDrag, true);
  window.addEventListener("pointercancel", endDrag, true);
  window.addEventListener("pointerup", function () { panDrag = null; }, true);
  window.addEventListener("pointercancel", function () { panDrag = null; }, true);
  // The canvas holds the same state: a Space that is let go, or lost with the window, must not leave the canvas panning.
  function setSpace(held) {
    if (spaceHeld === held) return;
    spaceHeld = held;
    post({ type: "space", held: held });
  }
  window.addEventListener("blur", function () { panDrag = null; setSpace(false); });

  document.addEventListener("click", function (event) {
    if (isOurs(event.target)) return;
    if (inEditor(event.target)) { event.stopPropagation(); return; }
    if (mode === "move") {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (mode === "comment") {
      event.preventDefault();
      event.stopPropagation();
      if (clickSuppressed) { clickSuppressed = false; return; }
      var el = target(event.target, event.altKey);
      if (!el) return;
      pickTrail = [];
      postPick(el);
      return;
    }
    var link = event.target && event.target.closest ? event.target.closest("a[href],area[href]") : null;
    if (!link) return;
    var href = link.getAttribute("href") || "";
    var match = SIBLING_PAGE.exec(href);
    if (match) {
      event.preventDefault();
      post({ type: "navigate", file: match[1] });
    }
  }, true);

  // Every other link is cancelled, whatever its target: a link to another site or another path would take the frame
  // away from the design, and the board would go on showing the other page. The same-page fragments are left alone.
  window.addEventListener("click", function (event) {
    // An SVG link may carry its address as xlink:href, which a browser follows just the same.
    var link = event.target && event.target.closest ? event.target.closest("a[*|href],area[href]") : null;
    if (!link) return;
    var href = link.getAttribute("href") || link.getAttributeNS("http://www.w3.org/1999/xlink", "href") || "";
    if (href.charAt(0) === "#" || SIBLING_PAGE.test(href)) return;
    event.preventDefault();
  }, true);
  // A form submit would load a page in place of the design too (the design's policy refuses the request as well).
  window.addEventListener("submit", function (event) {
    event.preventDefault();
  }, true);

  // A right-click outside Preview asks the canvas for the artboard's menu, where the pointer is: the page's own menu means
  // nothing while the page is being pointed at rather than used.
  window.addEventListener("contextmenu", function (event) {
    if (mode === "preview") return;
    event.preventDefault();
    post({ type: "board-menu", x: event.clientX, y: event.clientY });
  }, true);

  window.addEventListener("wheel", function (event) {
    var zoom = event.ctrlKey || event.metaKey;
    if (!zoom && canScroll(event.target, event.deltaX, event.deltaY)) return;
    event.preventDefault();
    post({ type: "wheel", deltaX: event.deltaX, deltaY: event.deltaY, zoom: zoom, x: event.clientX, y: event.clientY });
  }, { passive: false });

  window.addEventListener("keyup", function (event) {
    if (event.key === " ") setSpace(false);
  }, true);

  // The key by its place on a US layout, as the canvas reads it: the tool keys work on a Greek or Cyrillic keyboard.
  function layoutKey(event) {
    // Option on a Mac (and AltGr) types a different character on purpose, which is not the tool key.
    if (event.altKey || event.key.length !== 1 || event.key.charCodeAt(0) < 128) return event.key;
    var letter = /^Key([A-Z])$/.exec(event.code || "");
    if (letter) return event.shiftKey ? letter[1] : letter[1].toLowerCase();
    var digit = /^Digit([0-9])$/.exec(event.code || "");
    if (digit) return digit[1];
    if (event.code === "Equal") return "=";
    if (event.code === "Minus") return "-";
    return event.key;
  }

  window.addEventListener("keydown", function (event) {
    var meta = event.metaKey || event.ctrlKey;
    var key = layoutKey(event);
    // A key that ends an IME composition (Enter picks a candidate) is the input method's: it changes nothing here.
    var composing = event.isComposing || event.keyCode === 229;
    // Escape during a box drag drops the box and nothing else: the canvas does not hear it.
    if (areaDrag && key === "Escape") {
      event.preventDefault();
      cancelArea();
      return;
    }
    // Editing text: Enter keeps it, Escape puts it back, everything else is typing.
    if (editing) {
      event.stopPropagation();
      if (!composing && (key === "Enter" || key === "Escape")) {
        event.preventDefault();
        endEdit(key === "Enter");
      }
      return;
    }
    if (composing) return;
    // Space on a focused button or link activates it, and in a field it is typed; elsewhere it holds the pan.
    var control = event.target && event.target.closest ? event.target.closest("button, a, summary") : null;
    if (key === " " && !control && !editable(event.target)) {
      event.preventDefault();
      setSpace(true);
      return;
    }
    if (editable(event.target) && mode === "preview") return;
    if (mode === "move" && selected && key === "Enter" && !meta && !event.shiftKey) {
      var first = firstText(selected);
      if (first) { event.preventDefault(); startEdit(first); return; }
    }
    // Move: the arrow keys nudge the selection 1px, 10px with Shift
    var arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (mode === "move" && selected && arrows[key] && !meta) {
      event.preventDefault();
      var base = baseOf(selected);
      if (!base) return;
      var step = event.shiftKey ? 10 : 1;
      var keys = base.kind === "position" ? ["left", "top"] : ["translate"];
      var before = inlineOf(selected, keys);
      var after = styleFor(base, arrows[key][0] * step, arrows[key][1] * step);
      applyStyle(selected, after);
      reportMove(selected, before, after);
      schedule();
      return;
    }
    if (key === "Escape" && selected) { selected = null; schedule(); }
    // The zoom keys also arrive bare, but not when they are typed into a field in the design.
    var zoomKey = key === "=" || key === "+" || key === "-" || key === "0" || key === "1";
    var wanted = key === "Escape" || (event.shiftKey && (key === "G" || key === "g")) ||
      (meta && (key === "z" || key === "Z" || key === "y" || key === "Y")) || (zoomKey && (meta || !editable(event.target))) ||
      (!meta && !event.shiftKey && (key === "c" || key === "v" || key === "h" || key === "p"));
    if (!wanted) return;
    if (meta) event.preventDefault();
    post({ type: "key", key: key, meta: meta, shift: event.shiftKey });
  }, true);

  window.addEventListener("scroll", schedule, true);
  window.addEventListener("resize", schedule);

  function start() {
    ensureLayer();
    showToolCursor();
    if (window.ResizeObserver) {
      var observer = new ResizeObserver(schedule);
      observer.observe(document.documentElement);
      if (document.body) observer.observe(document.body);
    }
    if (window.MutationObserver && document.body) {
      new MutationObserver(function (records) {
        // Measuring a hidden element touches its style; that is not the page changing.
        var ours = touched;
        touched = [];
        if (records.every(function (r) { return r.type === "attributes" && r.attributeName === "style" && ours.indexOf(r.target) >= 0; })) return;
        scanCache = null;
        schedule();
      }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    }
    window.addEventListener("load", function () { post({ type: "loaded" }); reportTweakUses(); schedule(); });
    // A meta refresh would take the frame to another page with no click and no script. Stopping the window once the
    // page has loaded cancels the refresh that is waiting (one added later is stopped as it appears).
    function stopRefresh() {
      if (document.readyState === "complete" && document.querySelector('meta[http-equiv="refresh" i]')) {
        try { window.stop(); } catch (e) {}
      }
    }
    window.addEventListener("load", stopRefresh);
    if (window.MutationObserver) new MutationObserver(function (records) {
      if (document.readyState !== "complete") return;
      for (var r = 0; r < records.length; r++) {
        for (var n = 0; n < records[r].addedNodes.length; n++) {
          var added = records[r].addedNodes[n];
          if (added.nodeType === 1 && (added.localName === "meta" || added.querySelector("meta"))) { stopRefresh(); return; }
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
    setInterval(schedule, 1000);
    lastHeight = pageHeight();
    post({ type: "ready", height: lastHeight });
    schedule();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();`;

/**
 * Blocks loading from the network: designs may use inline and data: resources only. It comes before
 * all of the page (see `inShell`). It does not stop a page from navigating itself; the overviews say so.
 */
export const DESIGN_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "style-src 'unsafe-inline' data:",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

function escapeScript(code: string): string {
  return code.replace(/<\/script/gi, "<\\/script");
}

/** The same policy as a design, with no script at all: a preview is drawn, never run. Nothing loads from the network either. */
export const PREVIEW_CSP = [
  "default-src 'none'",
  "style-src 'unsafe-inline' data:",
  "img-src data: blob:",
  "font-src data:",
  "media-src data: blob:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/**
 * Every artboard and preview is a document of our own: our doctype (standards mode), <html> and <head>, with
 * `trusted` (the policy first) as the head's first children. Nothing of the agent's page is searched or
 * rewritten: its markup follows, and the browser's own HTML parser places it. A second doctype is ignored, the
 * page's <html> and <body> attributes are kept, its <head> tag is ignored and what it put in its head still goes
 * there. However the page begins (a quoted doctype, comments, a script, no tags at all), it comes after the policy.
 */
function inShell(html: string, trusted: string): string {
  // A byte-order mark would be text in our head, which ends the head early.
  const page = html.charCodeAt(0) === 0xfeff ? html.slice(1) : html;
  return `<!DOCTYPE html><html><head>${trusted}${page}`;
}

/** The artboard document: the CSP first, then the runtime (which signs its messages with `token`), then the design's own page. */
export function buildSrcdoc(html: string, token = ""): string {
  // The token is letters and digits only, so it cannot end the script or the string.
  const runtime = RUNTIME_SOURCE.replace('var TOKEN = "";', `var TOKEN = "${token.replace(/[^A-Za-z0-9]/g, "")}";`);
  return inShell(html, `<meta http-equiv="Content-Security-Policy" content="${DESIGN_CSP}"><script>${escapeScript(runtime)}</script>`);
}

/** A preview of an artboard for the panel: no runtime, no script, and no scrolling. Load it in an iframe with an empty sandbox. */
export function buildPreviewSrcdoc(html: string): string {
  return inShell(html, `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><style>html,body{overflow:hidden!important}</style>`);
}
