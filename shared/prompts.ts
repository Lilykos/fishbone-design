// Ported from paseo-design-canvas 0.4.1 (MIT, © 2026 961853266hyt).
import { BRIEFS_DIR, CLI_FILE, COMMENTS_DIR, type Comment, DESIGN_DIR, type DesignKind, type Manifest } from "./design";

/** How an agent runs the canvas CLI from the workspace root (Orca: Paseo gave agents tools instead). */
export const CLI = `node ${DESIGN_DIR}/${CLI_FILE}`;
/** The conventions agents follow; design/README.md may be a Paseo or hand-written file. */
export const GUIDE_PATH = `${DESIGN_DIR}/.canvas/GUIDE.md`;
import { cssValue, effectiveValue, prune, TWEAKS_CSS, type TweakValues } from "./tweaks";

/** The agent label that gives an agent the design tools even before its workspace uses the canvas. */
export const ENABLED_LABEL = "design-canvas/enabled";

/** Text on one line, at most `max` characters: a design's own text must not start a paragraph of the request (T04). */
function oneLine(text: string, max: number): string {
  const flat = text.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** One comment as the agent reads it: where it points, then what the user asked. */
export function formatComment(comment: Comment, manifest: Manifest | null, slug?: string): string {
  const { anchor } = comment;
  const artboard = manifest?.artboards.find((candidate) => candidate.id === anchor.artboardId);
  const where = artboard ? `${oneLine(artboard.title, 120)} (${oneLine(artboard.file, 200)})` : oneLine(anchor.artboardId, 63);
  const element = anchor.dcId ? `[data-dc-id="${oneLine(anchor.dcId, 120)}"]` : oneLine(anchor.path, 2000);
  const lines = [`#${comment.number} on ${where}`];
  if (anchor.region) {
    const { x, y, width, height } = anchor.region;
    lines.push(
      `  Area: a box the person drew, not one element. Left ${Math.round(x)}px, top ${Math.round(y)}px, width ${Math.round(width)}px, height ${Math.round(height)}px, from the page's top-left corner`,
      `  Element under its centre: <${oneLine(anchor.tag, 40)}> ${element}`,
    );
  } else lines.push(`  Element: <${oneLine(anchor.tag, 40)}> ${element}`);
  if (anchor.text) lines.push(`  Text: "${oneLine(anchor.text, 120)}"`);
  lines.push(`  Comment: ${comment.body.replace(/\n/g, "\n    ")}`);
  // Pictures the person attached: the path from the workspace root, so the agent can open each one.
  if (comment.images?.length && slug) {
    for (const image of comment.images) lines.push(`  Image: ${DESIGN_DIR}/${oneLine(slug, 63)}/${COMMENTS_DIR}/${oneLine(image, 64)}`);
    lines.push(`  Look at ${comment.images.length === 1 ? "that image" : "those images"} before you change anything: ${comment.images.length === 1 ? "it shows" : "they show"} what the person means.`);
  }
  // A reopened comment carries what was said so far, oldest first, so the agent does not start from nothing.
  if (comment.thread?.length) {
    lines.push("  Earlier exchange on this comment, oldest first:");
    for (const entry of comment.thread) lines.push(`    ${entry.by === "agent" ? "Agent" : "Person"}: ${oneLine(entry.text, 300)}`);
  }
  if (comment.status === "resolved" && comment.resolution) lines.push(`  Resolved: ${oneLine(comment.resolution, 200)}`);
  return lines.join("\n");
}

/** The message the canvas sends when the user hands over a batch of comments. */
export function commentsPrompt(slug: string, manifest: Manifest | null, comments: readonly Comment[]): string {
  const title = manifest ? `"${oneLine(manifest.title, 200)}" ` : "";
  return [
    `Please revise the design ${title}in ${DESIGN_DIR}/${slug}/ for ${comments.length === 1 ? "this comment" : `these ${comments.length} comments`} from fishbone Design:`,
    "",
    comments.map((comment) => formatComment(comment, manifest, slug)).join("\n\n"),
    "",
    `Keep existing data-dc-id attributes. When done, mark each comment you handled resolved, with one line on what you changed for it. The command names each comment by its id, so it resolves exactly the comments listed here:`,
    "",
    `${CLI} resolve ${slug} ${comments.map((comment) => `${comment.id} "<what you changed for #${comment.number}>"`).join(" ")}`,
    "",
    `A note with quotes in it: write it to a file and pass @file in its place, or pipe it to - (quoting breaks on Windows).`,
  ].join("\n");
}

/**
 * The comments a comments prompt carries, pin number to id, read back from its resolve command. The
 * worker records them beside the request, so they are the ones the prompt was made with, whatever
 * happened to the pins since. Empty for a prompt that names comments by number only (an older one).
 */
export function sentComments(text: string): Record<number, string> {
  const ids: Record<number, string> = {};
  for (const match of text.matchAll(/ (c-[0-9a-z]+) "<what you changed for #(\d+)>"/g)) ids[Number(match[2])] = match[1]!;
  return ids;
}

const KIND_NAMES: Record<DesignKind, string> = {
  prototype: "high-fidelity prototype",
  wireframe: "low-fidelity wireframe",
  "one-pager": "one-pager",
  slides: "slide deck, one artboard per slide",
  other: "design",
};

/** The command a new-design prompt gives for setting the design up. */
export const CREATE_COMMAND = `${CLI} create <slug> '<json>'`;

/**
 * The prompt with its create command carrying the request's mark (`--request <id>`), so the design it
 * creates says which request made it and is recorded as that request's agent's (review C8).
 */
export function markCreate(text: string, requestId: string): string {
  return text.replaceAll(CREATE_COMMAND, `${CREATE_COMMAND} --request ${requestId}`);
}

/** What a new design starts from besides the brief: a stored screenshot (its name in design/.briefs/) and/or a web address. */
export interface StartSource {
  image?: string;
  url?: string;
}

/** The lines that tell the agent about the screenshot and the web address. Both are untrusted, so each stays on one line. */
function sourceLines(source: StartSource, hasBrief: boolean): string[] {
  const lines: string[] = [];
  if (source.image) {
    lines.push(
      "",
      `Start from the screenshot at ${DESIGN_DIR}/${BRIEFS_DIR}/${oneLine(source.image, 80)}. Look at the image first and recreate what it shows as artboards${hasBrief ? ", then apply the brief above to it" : ""}.`,
    );
  }
  if (source.url) {
    lines.push(
      "",
      `Start from this web page: ${oneLine(source.url, 2000)}`,
      "Open that address yourself if you have a way to (a browser or fetch tool) and base the design on what you find there. If you can't reach it, say so and work from the brief alone.",
    );
  }
  return lines;
}

/** The message that starts a new design. */
export function newDesignPrompt(brief: string, kind?: DesignKind, source: StartSource = {}): string {
  const words = brief.trim();
  return [
    "Create a new design on fishbone Design:",
    ...(words ? ["", words] : []),
    ...(kind ? ["", `Make it a ${KIND_NAMES[kind]} (kind "${kind}").`] : []),
    ...sourceLines(source, words !== ""),
    "",
    `Read ${GUIDE_PATH} for the conventions, set the design up with \`${CREATE_COMMAND}\` (the guide shows the JSON; put it in a file and pass @file.json, or pipe it to -, rather than quoting it), then write each artboard as a complete, self-contained HTML page with local CSS and assets only. Give the elements I might comment on a data-dc-id. When the request leaves room for interpretation, show 2 or 3 variants as artboards in one group. Finish with \`${CLI} validate\`.`,
  ].join("\n");
}

/** The tweaks with their current values, one per line, for the agent. */
export function formatTweaks(manifest: Manifest, values: TweakValues): string {
  const tweaks = manifest.tweaks ?? [];
  if (tweaks.length === 0) return "No tweaks declared.";
  return tweaks
    .map((tweak) => {
      const value = effectiveValue(tweak, values);
      const changed = tweak.id in values ? ` (default ${oneLine(cssValue(tweak, tweak.default), 200)})` : "";
      return `- ${tweak.id} "${oneLine(tweak.label, 60)}": ${tweak.var} = ${oneLine(cssValue(tweak, value), 200)}${changed}`;
    })
    .join("\n");
}

/** Asks the agent to make the values set on the canvas the design's own, so it keeps its look without them. */
export function applyTweaksPrompt(slug: string, manifest: Manifest, values: TweakValues): string {
  const tweaks = manifest.tweaks ?? [];
  const changed = prune(tweaks, values);
  const lines = tweaks
    .filter((tweak) => tweak.id in changed)
    .map((tweak) => `- ${tweak.id} "${oneLine(tweak.label, 60)}": ${tweak.var} = ${oneLine(cssValue(tweak, changed[tweak.id]!), 200)} (now ${oneLine(cssValue(tweak, tweak.default), 200)})`);
  return [
    `Please make these tweak values from fishbone Design part of the design "${oneLine(manifest.title, 200)}" in ${DESIGN_DIR}/${slug}/:`,
    "",
    lines.join("\n"),
    "",
    `Set each variable to its new value in the pages' CSS and make it that tweak's default with \`${CLI} tweaks ${slug} <json list>\` (or in design.json), so the design looks the same without ${TWEAKS_CSS}. Change nothing else.`,
  ].join("\n");
}

/** Asks the agent to pick what is worth tuning in a design and expose it as tweaks. */
export function tweaksPrompt(slug: string, manifest: Manifest | null): string {
  const title = manifest ? `"${oneLine(manifest.title, 200)}" ` : "";
  const existing = manifest?.tweaks?.length ? ` It already has ${manifest.tweaks.map((tweak) => tweak.id).join(", ")}; keep those and add what is missing.` : "";
  return [
    `Please add tweaks to the design ${title}in ${DESIGN_DIR}/${slug}/: the 3 to 6 values most worth tuning by hand, such as the accent color, spacing, corner radius, type scale or a layout switch.${existing}`,
    "",
    `Make the pages read each one from a CSS custom property on :root, declare them with \`${CLI} tweaks ${slug} <json list>\` (as ${GUIDE_PATH} describes; the list can come from @file.json or stdin with -), keep each default equal to the value in the CSS, and link ${TWEAKS_CSS} last in each page's <head>. Don't change how the design looks at the defaults.`,
  ].join("\n");
}

/** The most variants one request asks for. */
export const MAX_VARIANTS = 3;
/** The longest "what to explore" line a request carries. */
export const EXPLORE_MAX = 500;

/** The group a variants request puts an artboard and its variants in: the one it has, else one named after its title. */
export function variantsGroup(artboard: { title: string; group?: string }): string {
  return artboard.group ?? oneLine(artboard.title, 120);
}

/** Asks the agent for `count` new artboards that are alternatives of one artboard, in the original's group. */
export function variantsPrompt(slug: string, manifest: Manifest, artboardId: string, count: number, explore: string): string {
  const board = manifest.artboards.find((candidate) => candidate.id === artboardId);
  const n = Math.min(MAX_VARIANTS, Math.max(2, Math.round(count)));
  const title = oneLine(board?.title ?? artboardId, 120);
  const group = board ? variantsGroup(board) : title;
  const size = board ? `${board.width} wide${board.height ? ` and ${board.height} high` : ", with no fixed height"}` : "the same size";
  const words = oneLine(explore, EXPLORE_MAX);
  return [
    `Please add ${n} variants of the artboard "${title}"${board ? ` (${oneLine(board.file, 200)})` : ""} to the design "${oneLine(manifest.title, 200)}" in ${DESIGN_DIR}/${slug}/ for fishbone Design.`,
    ...(words ? ["", `What to explore: ${words}`] : []),
    "",
    `Each variant is a complete alternative of "${title}": a whole page that does the same job, and clearly different from it and from the other variants (a different layout, hierarchy or idea, not a recolour). Add each one to design.json's artboards with:`,
    `- its own id and its own .html file next to design.json (read ${GUIDE_PATH} for how pages are written, and give the elements data-dc-id),`,
    `- the same width and height as "${title}" (${size}),`,
    `- a title that names its direction, such as "${title} · Dense", not "Variant 2",`,
    `- "group": ${JSON.stringify(group)}, the same group as "${title}".`,
    board?.group
      ? `"${title}" is already in that group; leave it there.`
      : `"${title}" has no group yet: give it "group": ${JSON.stringify(group)} too, so they sit side by side.`,
    "",
    `Do not change the page of "${title}" or any other artboard. Finish with \`${CLI} validate ${slug}\`.`,
  ].join("\n");
}

/** The most resolved comments a build request lists. */
export const BUILD_NOTES_MAX = 30;

/** The comments the agent resolved, newest first, as the decisions of the review: one line each, with the agent's own note and nothing else. */
export function decidedInReview(manifest: Manifest, comments: readonly Comment[], artboardId: string | null): string[] {
  return decisions(comments, artboardId)
    .sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0) || b.number - a.number)
    .slice(0, BUILD_NOTES_MAX)
    .map((comment) => {
      const board = manifest.artboards.find((candidate) => candidate.id === comment.anchor.artboardId);
      return `- #${comment.number} on ${oneLine(board?.title ?? comment.anchor.artboardId, 80)}: ${oneLine(comment.resolution!, 300)}`;
    });
}

/** The resolved comments a build request can list: those with the agent's note, on the artboard built (or any). */
function decisions(comments: readonly Comment[], artboardId: string | null): Comment[] {
  return comments.filter((comment) => comment.status === "resolved" && comment.resolution?.trim() && (artboardId === null || comment.anchor.artboardId === artboardId));
}

/**
 * Asks the agent to build an approved design (one artboard, or all) in the project's own code. It reads the pages and
 * tweaks.css but never changes anything under the design folder.
 */
export function buildPrompt(slug: string, manifest: Manifest, tweakValues: TweakValues, comments: readonly Comment[], artboardId: string | null): string {
  const boards = artboardId === null ? manifest.artboards : manifest.artboards.filter((artboard) => artboard.id === artboardId);
  const design = `"${oneLine(manifest.title, 200)}"`;
  const pages = boards.map((artboard) => `- ${DESIGN_DIR}/${slug}/${oneLine(artboard.file, 200)}: "${oneLine(artboard.title, 120)}", ${artboard.height ? `${artboard.width} × ${artboard.height} px` : `${artboard.width} px wide, as tall as its content`}`);
  const decided = decidedInReview(manifest, comments, artboardId);
  const only = boards.length === 1 && manifest.artboards.length > 1;
  return [
    `Please build ${only ? `the artboard "${oneLine(boards[0]!.title, 120)}" of the design ${design}` : `the design ${design}`} in this project's code. It was approved on fishbone Design.`,
    "",
    `Pages to build (each is a complete HTML page to read for the layout, content and behaviour):`,
    ...pages,
    "",
    `Tweak values in effect (${TWEAKS_CSS} in ${DESIGN_DIR}/${slug}/ holds them as CSS variables):`,
    formatTweaks(manifest, tweakValues),
    "",
    `Decided in review${decided.length ? ` (what was changed after the comments, newest first${decisions(comments, artboardId).length > BUILD_NOTES_MAX ? `, the latest ${BUILD_NOTES_MAX}` : ""})` : ""}:`,
    ...(decided.length ? decided : ["Nothing was resolved in review."]),
    "",
    `Follow this project's own framework, components, design tokens and conventions, and reuse what already exists rather than pasting the artboard's HTML. Where a value in the design has a counterpart in the project (a color, a spacing step, a type size), use that one. Do not change anything under ${DESIGN_DIR}/. When you are done, say what you built, where, and what you could not match.`,
  ].join("\n");
}

/** Asks the agent to repair a design.json the canvas can't read; `reason` is the plain-words cause. */
export function fixDesignPrompt(slug: string, reason: string): string {
  return [
    `The design in ${DESIGN_DIR}/${slug}/ can't be opened on fishbone Design: ${oneLine(reason, 500)}`,
    "",
    `Please fix ${DESIGN_DIR}/${slug}/design.json so it is valid again. Keep the design's content and its artboards as they are and change only what is needed. Read ${GUIDE_PATH} for the format, and finish with \`${CLI} validate\`.`,
  ].join("\n");
}
