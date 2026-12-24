// The fishbone Design agent CLI: what Paseo gave agents as tools (design_create, design_list,
// design_read, design_resolve_comments, design_set_tweaks), as commands an agent runs from its
// shell. Orca plugins cannot add agent tools yet. Bundled to assets/dc.mjs and copied to
// fishbone-design/.canvas/dc.mjs by the canvas. Prints JSON; exits 0 ok, 1 usage, 2 invalid.
import { existsSync, readFileSync, statSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "../vendor/zod.js";
import { artboardSchema, caseClash, CLI_FILE, COMMENTS_DIR, designKindSchema, DESIGN_DIR, isOneLine, isOpen, LEGACY_DESIGN_DIRS, MANIFEST_FILE, type Manifest, manifestSchema, slugSchema } from "../shared/design";
import { formatComment, formatTweaks } from "../shared/prompts";
import { megabytes } from "../shared/page-budget";
import { TWEAKS_CSS, tweaksListSchema } from "../shared/tweaks";
import { inlineHtml, MAX_ASSET_BYTES, PageBudgetError, readPageSource } from "../worker/inline";
import { designDir, designRoot, PathError, resolveInside } from "../worker/paths";
import * as store from "../worker/store";

const USAGE = `node ${DESIGN_DIR}/${CLI_FILE} <command>
  A JSON or note argument is the text itself, @file (read that file) or - (read stdin). Put JSON in a file or pipe
  it, rather than quoting it: quotes inside single quotes are lost in cmd.exe and PowerShell 5.1.
  create <slug> <json> [--request <id>]
                                    {"title","kind","description"?,"artboards":[{"id","title","width","height"?,"group"?,"file"?}],"tweaks"?}
  list                              designs with artboard and open-comment counts
  read <slug> [--all]               manifest, open comments (--all: resolved too) and tweak values
  resolve <slug> <id|n> <note> ...  mark comments resolved, one note each (by the ids your request names)
  tweaks <slug> <json>              replace the design's tweaks (a JSON list)
  validate [slug]                   check manifests, comments, tweak values and pages, and that the canvas can show them`;

class Exit extends Error {
  constructor(public code: number, public payload: unknown) {
    super("exit");
  }
}

const usage = (message: string) => new Exit(1, { ok: false, error: message, usage: USAGE });
const invalid = (message: string, extra: Record<string, unknown> = {}) => new Exit(2, { ok: false, error: message, ...extra });

/**
 * The workspace root. An installed CLI sits at <root>/fishbone-design/.canvas/dc.mjs (or a legacy folder's), so that is tried first:
 * an agent that cd'd into a sub-folder with its own design/ still acts on this workspace. Otherwise
 * the nearest folder upward from here that has design/ (else here).
 */
function findRoot(from: string): string {
  const self = fileURLToPath(import.meta.url);
  if ([DESIGN_DIR, ...LEGACY_DESIGN_DIRS].some((folder) => self.endsWith(path.sep + path.join(folder, CLI_FILE)))) {
    return path.dirname(path.dirname(path.dirname(self)));
  }
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    if (existsSync(designRoot(dir))) return dir;
    if (path.dirname(dir) === dir) return path.resolve(from);
  }
}

/** Windows PowerShell 5.1 writes files and pipes with a byte-order mark, or as UTF-16; neither is valid JSON as it stands. */
function decode(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  return bytes.toString("utf8").replace(/^\uFEFF/, "");
}

/** Read on stdin at most once a command: a second `-` would read nothing. */
let stdinRead = false;

/**
 * An argument's text: the argument itself, the contents of `@file`, or stdin for `-`. Quoting JSON on the command
 * line loses its inner quotes in cmd.exe and PowerShell 5.1, so a file or a pipe is the way round that.
 */
async function textArg(arg: string | undefined, what: string, literalIfMissing = false): Promise<string> {
  if (!arg) throw usage(`Missing ${what}. Pass it as text, as @file, or pipe it to - .`);
  if (arg === "-") {
    if (stdinRead) throw usage(`${what}: - reads stdin, which a command reads once`);
    stdinRead = true;
    if (process.stdin.isTTY) throw usage(`${what}: nothing is piped to -. Pipe it in, or pass @file instead.`);
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return decode(Buffer.concat(chunks));
  }
  if (arg.startsWith("@")) {
    try {
      return decode(await readFile(arg.slice(1)));
    } catch (error) {
      // A note may begin with an @ that is no file ("@media rules fixed"); only a missing file reads as text.
      if (literalIfMissing && (error as NodeJS.ErrnoException).code === "ENOENT") return arg;
      throw usage(`${what}: can't read ${arg.slice(1)} (${(error as NodeJS.ErrnoException).code ?? (error as Error).message})`);
    }
  }
  return arg;
}

async function jsonArg(arg: string | undefined, what: string): Promise<unknown> {
  const text = await textArg(arg, what);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw invalid(`${what} is not valid JSON: ${(error as Error).message}. Pass it as @file.json, or pipe it to - , so it needs no quoting on the command line.`);
  }
}

function issues(error: z.ZodError): string {
  return error.issues.map((issue) => (issue.path.length ? `${issue.path.join(".")}: ${issue.message}` : issue.message)).join("; ");
}

function slugArg(value: string | undefined): string {
  const parsed = slugSchema.safeParse(value);
  if (!parsed.success) throw usage(`Give a design slug (lowercase letters, digits, dashes): ${value ?? "(none)"}`);
  return parsed.data;
}

/** The mark `create` leaves in each placeholder page. The canvas shows such a page as not drawn yet (worker/inbox.ts). */
const PLACEHOLDER_MARK = 'data-dc-id="placeholder"';

/**
 * The web addresses a page loads. The canvas blocks every network load, so these show as broken there. A
 * link a reader follows (`<a href>`) is not a load, and neither is a `<link>` that is not a stylesheet, icon or preload.
 */
function webLoads(html: string): string[] {
  const found: string[] = [];
  for (const tag of html.matchAll(/<(script|link|img|source|video|audio|track|iframe|embed|image|use|input)\b[^>]*>/gi)) {
    const text = tag[0];
    // srcset lists "url 2x" candidates, so each address in it is looked at.
    for (const set of text.matchAll(/\ssrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      for (const candidate of (set[1] ?? set[2] ?? "").split(",")) {
        const value = candidate.trim().split(/\s+/)[0] ?? "";
        if (/^(?:https?:)?\/\//i.test(value)) found.push(value);
      }
    }
    if (/^<link\b/i.test(text) && !/\brel\s*=\s*["']?[^"'>]*\b(?:stylesheet|icon|preload|prefetch|modulepreload)\b/i.test(text)) continue;
    for (const attr of text.matchAll(/\s(?:src|poster|href|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const value = (attr[1] ?? attr[2] ?? attr[3] ?? "").trim();
      if (/^(?:https?:)?\/\//i.test(value)) found.push(value);
    }
  }
  // CSS: @import and url() in a style block or attribute. Plain `url(` only, so `new URL(` in a script is not one.
  for (const css of html.matchAll(/@import\s+["']?\s*((?:https?:)?\/\/[^"'\s)]*)|(?<![\w$.-])url\(\s*["']?\s*((?:https?:)?\/\/[^"'\s)]*)/g)) {
    found.push((css[1] ?? css[2] ?? "").trim());
  }
  return [...new Set(found)];
}

function placeholderPage(title: string, artboardTitle: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · ${artboardTitle}</title>
<style>
  :root { --bg: #f6f5f1; --ink: #1f1e1c; --muted: #6b6963; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--ink); font: 16px/1.5 system-ui, sans-serif; }
  p { color: var(--muted); }
</style>
</head>
<body>
  <main data-dc-id="placeholder">
    <h1>${artboardTitle}</h1>
    <p>Placeholder: write this artboard's design here.</p>
  </main>
</body>
</html>
`;
}

/** A title the agent gives on the command line: one line, so no design text can start a paragraph of a request (T04). */
const lineText = (max: number) => z.string().min(1).max(max).refine(isOneLine, "Use one line, without control characters or line breaks");

/** Tweak labels are shown to the agent in its requests, so they are one line too (T04). */
const lineTweaks = tweaksListSchema.refine(
  (tweaks) => tweaks.every((tweak) => isOneLine(tweak.label)),
  "Use one line for each tweak label, without control characters or line breaks",
);

// Strict: a key this list does not name is refused, not dropped, so a design never lacks something the agent wrote (T17).
const createInput = z
  .object({
    title: lineText(200),
    kind: designKindSchema,
    description: z.string().max(4000).optional(),
    artboards: z
      .array(artboardSchema.extend({ title: lineText(120), file: artboardSchema.shape.file.optional() }).strict())
      .min(1)
      .max(48),
    tweaks: lineTweaks.optional(),
  })
  .strict();

async function create(root: string, args: string[]) {
  const slug = slugArg(args[0]);
  // --request <id>: the new-design request this design answers, so it is recorded as that agent's.
  const flag = args.indexOf("--request");
  const requestId = flag >= 2 ? args[flag + 1] : undefined;
  if (flag >= 0 && (flag < 2 || !requestId || !store.REQUEST_ID.test(requestId))) throw usage("--request takes the id your request gives, after the slug and the JSON");
  const input = createInput.safeParse(await jsonArg(args[1], "the design JSON"));
  if (!input.success) throw invalid(`Invalid design: ${issues(input.error)}`);
  const dir = designDir(root, slug);
  const folder = path.basename(designRoot(root));
  if (existsSync(dir)) throw invalid(`${folder}/${slug}/ already exists. Pick another slug, or edit that design.`);
  const manifest: Manifest = {
    version: 1,
    title: input.data.title,
    kind: input.data.kind,
    ...(input.data.description ? { description: input.data.description } : {}),
    artboards: input.data.artboards.map((artboard) => ({ ...artboard, file: artboard.file ?? `${artboard.id}.html` })),
    ...(input.data.tweaks?.length ? { tweaks: input.data.tweaks } : {}),
  };
  const checked = manifestSchema.safeParse(manifest);
  if (!checked.success) throw invalid(`Invalid design: ${issues(checked.error)}`);
  const clash = caseClash(checked.data.artboards.map((artboard) => artboard.file));
  if (clash) throw invalid(`${clash[0]} and ${clash[1]} are one file on macOS and Windows. Give the artboards file names that differ in more than case.`);
  await store.initCanvas(root);
  await store.mkdirInside(root, dir);
  // Before design.json, so the design never shows without it.
  if (requestId) await store.markCreated(root, slug, requestId);
  await store.writeManifest(root, slug, checked.data);
  for (const artboard of checked.data.artboards) {
    await writeFile(path.join(dir, artboard.file), placeholderPage(checked.data.title, artboard.title), "utf8");
  }
  return {
    ok: true,
    message: `Created ${folder}/${slug}/. It shows on fishbone Design now. Replace each placeholder page with the design; conventions are in ${folder}/README.md.`,
    files: checked.data.artboards.map((artboard) => `${folder}/${slug}/${artboard.file}`),
  };
}

async function list(root: string) {
  const slugs = await store.listSlugs(root);
  return { ok: true, designs: await Promise.all(slugs.map((slug) => store.summarize(root, slug))) };
}

async function read(root: string, args: string[]) {
  const slug = slugArg(args[0]);
  const all = args.includes("--all");
  const manifest = await store.readManifest(root, slug);
  if (!manifest.manifest) throw invalid(manifest.error);
  const comments = (await store.readComments(root, slug)).comments.filter((comment) => all || isOpen(comment));
  const listed = comments.map((comment) => ({ id: comment.id, number: comment.number, status: comment.status, text: formatComment(comment, manifest.manifest, slug), ...(comment.images?.length ? { images: comment.images.map((image) => `${DESIGN_DIR}/${slug}/${COMMENTS_DIR}/${image}`) } : {}) }));
  let values;
  try {
    values = await store.readTweakValues(root, slug);
  } catch (error) {
    // Saved values that can't be read are not the defaults (C9): say so, rather than report the defaults as what was saved.
    throw invalid(
      `${(error as Error).message}. The saved tweak values can't be read, so they are not shown as the defaults. Fix ${slug}/tweaks.json, or delete it to go back to the defaults.`,
      { manifest: manifest.manifest, comments: listed },
    );
  }
  return {
    ok: true,
    manifest: manifest.manifest,
    comments: listed,
    tweaks: manifest.manifest.tweaks?.length ? formatTweaks(manifest.manifest, values) : null,
  };
}

async function resolve(root: string, args: string[]) {
  const slug = slugArg(args[0]);
  const pairs = args.slice(1);
  if (pairs.length === 0 || pairs.length % 2 !== 0) throw usage("Give pairs of <comment number or id> <note>");
  const resolutions = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const ref = pairs[i]!;
    // A note may come from @file or stdin (-), trimmed of the line break a file or pipe ends with.
    const note = (await textArg(pairs[i + 1], `the note for ${ref}`, true)).trim();
    resolutions.push({ comment: /^\d+$/.test(ref) ? Number(ref) : ref, note });
  }
  const result = await store.resolveComments(root, slug, resolutions, Date.now());
  const problems: string[] = [];
  if (result.ambiguous.length) {
    problems.push(
      `${result.ambiguous.map((n) => `#${n}`).join(", ")} ${result.ambiguous.length === 1 ? "was" : "were"} sent as different comments in earlier requests, so the number alone could resolve the wrong one. Resolve by the comment's id instead: run \`read ${slug}\` to see each open comment's id, then \`resolve ${slug} <id> "<what you changed>"\`.`,
    );
  }
  if (result.unknown.length) problems.push(`No such comments: ${result.unknown.join(", ")}. A comment that was deleted can't be resolved.`);
  if (problems.length) throw invalid(problems.join(" "), { result });
  return { ok: true, ...result };
}

async function tweaks(root: string, args: string[]) {
  const slug = slugArg(args[0]);
  const parsed = lineTweaks.safeParse(await jsonArg(args[1], "the tweaks JSON"));
  if (!parsed.success) throw invalid(`Invalid tweaks: ${issues(parsed.error)}`);
  const manifest = await store.readManifest(root, slug);
  if (!manifest.manifest) throw invalid(manifest.error);
  const { unused } = await store.setTweaks(root, slug, parsed.data);
  return { ok: true, message: `Set ${parsed.data.length} tweaks on ${slug}.`, unused };
}

async function validate(root: string, args: string[]) {
  const slugs = args[0] ? [slugArg(args[0])] : await store.listSlugs(root);
  const problems: string[] = [];
  for (const slug of slugs) {
    const manifest = await store.readManifest(root, slug);
    if (!manifest.manifest) {
      problems.push(manifest.error);
      continue;
    }
    const clash = caseClash(manifest.manifest.artboards.map((artboard) => artboard.file));
    if (clash) problems.push(`${slug}: ${clash[0]} and ${clash[1]} are one file on macOS and Windows; rename one of them`);
    try {
      const { comments } = await store.readComments(root, slug);
      // A picture a comment lists must still be there; .comments/ itself is the canvas's, and is not checked as design material.
      for (const comment of comments) {
        for (const image of comment.images ?? []) {
          if (!statSync(path.join(designDir(root, slug), COMMENTS_DIR, image), { throwIfNoEntry: false })?.isFile()) {
            problems.push(`${slug}/comments.json: ${comment.id} lists the image ${image}, which is not in ${slug}/${COMMENTS_DIR}/`);
          }
        }
      }
    } catch (error) {
      problems.push(`${slug}/comments.json: ${(error as Error).message}`);
    }
    // The tweak values the canvas shows with the design; a file that can't be read is a problem here too (RR2-5).
    try {
      await store.readTweakValues(root, slug);
    } catch (error) {
      problems.push((error as Error).message);
    }
    const dir = designDir(root, slug);
    for (const artboard of manifest.manifest.artboards) {
      const name = `${slug}/${artboard.file}`;
      let file: string;
      let html: string;
      try {
        // Pages are read only inside the design's folder, which readManifest found inside the canvas folder, and only
        // within the canvas's size limit, checked before the page is read (RR2-2).
        file = await resolveInside(dir, dir, artboard.file);
        html = await readPageSource(file);
      } catch (error) {
        if (error instanceof PathError) problems.push(`${name}: ${error.message}`);
        else if (error instanceof PageBudgetError) problems.push(`${slug}/${error.message.replace(/^\[\w+\] /, "")}, so the canvas can't show it. Make the page smaller or split it into more artboards.`);
        else problems.push(`${name} is missing (artboard ${artboard.id})`);
        continue;
      }
      if (!/data-dc-id\s*=/.test(html)) problems.push(`${name} has no data-dc-id, so comments can only point at positions`);
      if (html.includes(PLACEHOLDER_MARK)) problems.push(`${name} is still the placeholder from create, so the canvas shows it as not drawn yet. Write the artboard's page there.`);
      for (const url of webLoads(html)) problems.push(`${name} loads ${url} from the web, which the canvas blocks. Use a local copy in the design folder, or drop it.`);
      // The canvas's own loader, with the same limits and the same files, checked the way it shows the page.
      let inlined;
      try {
        inlined = await inlineHtml(html, file, designRoot(root));
      } catch (error) {
        if (error instanceof PageBudgetError) {
          problems.push(`${slug}/${error.message.replace(/^\[\w+\] /, "")}, so the canvas can't show it. Make the page smaller or split it into more artboards.`);
          continue;
        }
        throw error;
      }
      for (const used of inlined.files) {
        // tweaks.css is written when the user first moves a tweak; a page that links it before then is right to.
        if (used === path.join(dir, TWEAKS_CSS)) continue;
        const reference = path.relative(dir, used);
        if (!existsSync(used)) problems.push(`${name} refers to ${reference}, which is missing`);
        else if (statSync(used).size > MAX_ASSET_BYTES) problems.push(`${name} refers to ${reference}, which is over ${megabytes(MAX_ASSET_BYTES)}, so the canvas can't show it`);
      }
    }
  }
  if (!existsSync(designRoot(root))) problems.push(`No ${DESIGN_DIR}/ folder here`);
  if (problems.length) throw invalid(`${problems.length} problem${problems.length === 1 ? "" : "s"}`, { problems });
  return { ok: true, checked: slugs };
}

async function main(argv: string[]): Promise<number> {
  const [command, ...args] = argv;
  const root = findRoot(process.cwd());
  try {
    let out: unknown;
    if (command === "create") out = await create(root, args);
    else if (command === "list") out = await list(root);
    else if (command === "read") out = await read(root, args);
    else if (command === "resolve") out = await resolve(root, args);
    else if (command === "tweaks") out = await tweaks(root, args);
    else if (command === "validate") out = await validate(root, args);
    else throw usage(command ? `Unknown command ${command}` : "Give a command");
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof Exit) {
      process.stdout.write(`${JSON.stringify(error.payload, null, 2)}\n`);
      return error.code;
    }
    process.stdout.write(`${JSON.stringify({ ok: false, error: (error as Error).message }, null, 2)}\n`);
    return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
void MANIFEST_FILE;
