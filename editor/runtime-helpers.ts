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
