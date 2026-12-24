// Ported from paseo-design-canvas 0.4.1 (MIT, © 2026 961853266hyt).
import { CLI_FILE, DESIGN_DIR, SIZE_PRESETS } from "../shared/design";
import { TWEAKS_CSS, TWEAKS_FILE } from "../shared/tweaks";

const sizes = Object.entries(SIZE_PRESETS)
  .map(([name, size]) => `${name} ${size.width}x${size.height}`)
  .join(", ");

/** How every version of the guide since the rename starts, so an older copy can be told from a file someone wrote. */
export const GUIDE_START = "# Designs\n\nThis folder holds designs shown on fishbone Design in Orca.";
/** How the guide started under earlier names (Orcanvas; plugin id design-canvas before it): still an Orca guide, so refreshed. */
export const LEGACY_GUIDE_STARTS = [
  "# Designs\n\nThis folder holds designs shown on Orcanvas in Orca.",
  "# Designs\n\nThis folder holds designs shown on the Design canvas in Orca.",
];

/** Written to design/.canvas/GUIDE.md (always current) and design/README.md (when missing). */
export function DESIGN_GUIDE(folder = DESIGN_DIR): string {
  const CLI = `node ${folder}/${CLI_FILE}`;
  return `# Designs

This folder holds designs shown on fishbone Design in Orca. The user looks at them there,
points at elements and writes comments, and asks you to revise.

## The canvas CLI

Run these from the folder that contains \`${folder}/\`. When your workspace is the \`${folder}/\` folder itself,
drop the prefix and use \`node .canvas/dc.mjs\` instead. Each prints JSON and exits 0 (ok), 1 (usage) or 2 (invalid).

- \`${CLI} create <slug> <json>\`: makes \`${folder}/<slug>/\` with design.json and a placeholder page per
  artboard, which you then overwrite. The JSON is \`{"title", "kind", "description"?, "artboards": [{"id",
  "title", "width", "height"?, "group"?, "file"?}], "tweaks"?}\`; \`file\` defaults to \`<id>.html\`. Any other key is
  refused. Titles and labels are one line, with no line breaks. The JSON is the text itself, \`@file.json\` (a file), or
  \`-\` (stdin): write it to a file or pipe it, rather than quoting it, since quotes are lost on Windows. When your
  request's create command ends in \`--request <id>\`, keep it: it records that you made the design.
- \`${CLI} list\`: the designs, with artboard and open-comment counts.
- \`${CLI} read <slug> [--all]\`: the manifest, open comments (each with the element it points at) and
  the tweak values the user set.
- \`${CLI} resolve <slug> <id> "<what you changed>" [<id> "<what you changed>" ...]\`: marks
  comments resolved, one line each. A note can be \`@file.txt\` (its text) or \`-\` (stdin, once per command) in
  place of the quoted text. The canvas shows each note on its comment. Use the comment ids
  your request's resolve command names (\`read\` lists them too), so you resolve exactly those.
- \`${CLI} tweaks <slug> <json list>\`: replaces the design's tweaks (below). The list is the JSON itself,
  \`@file.json\`, or \`-\` (stdin).
- \`${CLI} validate [slug]\`: checks manifests, comments, tweak values and pages, including that the canvas can show each page (no placeholder left, no scripts or fonts from the web, local files present and within the size limits). Run it when you finish.

## Layout

- \`${folder}/<slug>/design.json\`: the design's manifest.
- \`${folder}/<slug>/<artboard>.html\`: one self-contained HTML page per artboard.
- \`${folder}/<slug>/comments.json\`: the user's comments, written by the canvas. Only mark comments resolved (below). Images attached to comments are in \`${folder}/<slug>/.comments/\`; read them, don't change them.
- \`${folder}/<slug>/${TWEAKS_FILE}\` and \`${TWEAKS_CSS}\`: the tweak values the user set, written by the canvas. Don't edit them.
- \`${folder}/canvas.design.json\`: opens the canvas in Orca. Leave it as it is.
- \`${folder}/<slug>/.requests/\`: what the canvas asked you, one file per request.

\`design.json\`:

\`\`\`json
{
  "version": 1,
  "title": "Pricing page",
  "kind": "prototype",
  "description": "What this design is for, in a sentence or two.",
  "artboards": [
    { "id": "desktop", "title": "Desktop", "file": "desktop.html", "width": 1440 },
    { "id": "mobile", "title": "Mobile", "file": "mobile.html", "width": 390, "height": 844 }
  ]
}
\`\`\`

- \`kind\` is one of prototype, wireframe, one-pager, slides, other.
- \`id\` uses lowercase letters, digits and dashes; \`file\` is an .html file in the same folder.
- \`width\` is the artboard width in CSS pixels. Presets: ${sizes}.
- \`height\` fixes a screen height; leave it out to show the whole page.
- An artboard without a \`height\` takes the page's own height, so do not size the page with \`vh\` (\`min-height: 100vh\`) there: a page that fills the screen it is drawn in grows with the artboard. Use a \`height\` on the artboard, or a fixed px height on the page.
- Artboards with the same \`group\` are variants of one screen and sit side by side.

## Writing pages

- Each page is complete HTML that works offline. Put CSS in \`<style>\` or in local .css files,
  and use local images and fonts. The canvas blocks loading from the network, CDNs included.
- Scripts run, so prototypes can be interactive. Keep them local too.
- Put \`data-dc-id="<short-name>"\` on every element the user may want to talk about: sections,
  cards, buttons, headings, images, form fields. Keep existing ids when you revise, so comments
  stay attached to their elements.
- Put values worth tuning (colors, spacing, radii, font sizes) in CSS custom properties on \`:root\`.
- When asked for options, add variants as new artboards in one group instead of overwriting.
- The user can drag elements on the canvas. A move adds \`translate\` (or \`left\`/\`top\` on positioned
  elements) to that element's inline style, a resize adds \`width\` and \`height\` in px, and a dragged
  artboard gets \`x\` and \`y\` in design.json.
  Treat these as the user's intent: keep them, or fold them into proper layout when you revise.
- The user can also fix text on the canvas; it writes straight into the page. Keep their wording.

## Variants

When the user asks for variants of an artboard, add that many new artboards to design.json, each a complete alternative page that is clearly different from the original and from the others. Give each its own \`id\` and \`.html\` file, the original's width and height, a title that names its direction, and the original's \`group\` (give the original a \`group\` named after its title when it has none). Do not change the original's page. The user then keeps one: the canvas removes the others and their comments (into the design's \`.trash/\` folder, so it can be undone), so never rely on a variant staying.

## Tweaks

Tweaks are controls the canvas shows beside a design, so the user can tune it without a round trip.
Each one drives a CSS custom property that the pages read. Declare them in design.json (or with the
\`tweaks\` command):

\`\`\`json
"tweaks": [
  { "id": "accent", "label": "Accent", "type": "color", "var": "--accent", "default": "#d97757" },
  { "id": "gap", "label": "Card gap", "type": "range", "var": "--card-gap", "min": 8, "max": 48, "step": 4, "unit": "px", "default": 24 },
  { "id": "badge", "label": "Show badge", "type": "toggle", "var": "--badge-display", "on": "inline-flex", "off": "none", "default": true },
  { "id": "hero", "label": "Hero", "type": "select", "var": "--hero-align",
    "options": [{ "label": "Left", "value": "start" }, { "label": "Center", "value": "center" }], "default": "start" }
]
\`\`\`

- Set each variable on \`:root\` in the page's CSS with the same value as \`default\`, and use it with
  \`var(--name)\`. Toggles and selects switch the variable between CSS values, e.g.
  \`display: var(--badge-display)\` or \`justify-content: var(--hero-align)\`.
- Link \`<link rel="stylesheet" href="${TWEAKS_CSS}">\` last in each page's \`<head>\`: it holds the user's
  values, so the page looks the same outside the canvas.
- When revising, keep the tweaks and the user's values; \`read\` lists them. Fold a value into
  the design (and its \`default\`) only when the user asks.

## Comments

Comments arrive as a message listing each comment's number, artboard, the element it points at
(its data-dc-id or CSS path, and a text excerpt) and what the user wants. Make the change, then
mark the comments resolved with \`${CLI} resolve\`, with one line per comment on what you changed
for it. A comment marked "Area" is on a box the user drew, which may hold several elements or none: it gives the
box's left, top, width and height in px from the page's top-left, and the element under the box's centre. Change what
is inside that box. A comment may come with images the person attached (each "Image:" line gives a path from the workspace root): open and look at them, they show what is meant.
A comment that lists an "Earlier exchange" was reopened by the user after you resolved it: the lines are
what you said and what they answered, oldest first, so fix what is still wrong rather than starting over. Don't edit comments.json by hand.
`;
}
