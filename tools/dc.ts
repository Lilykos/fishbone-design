// The fishbone Design agent CLI: what Paseo gave agents as tools (design_create, design_list,
// design_read, design_resolve_comments, design_set_tweaks), as commands an agent runs from its
// shell. Orca plugins cannot add agent tools yet. Bundled to assets/dc.mjs and copied to
// design/.canvas/dc.mjs by the canvas. Prints JSON; exits 0 ok, 1 usage, 2 invalid.
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "../vendor/zod.js";
import { artboardSchema, CLI_FILE, designKindSchema, DESIGN_DIR, isOneLine, isOpen, LEGACY_DESIGN_DIRS, MANIFEST_FILE, type Manifest, manifestSchema, slugSchema } from "../shared/design";
import { formatComment, formatTweaks } from "../shared/prompts";
import { tweaksListSchema } from "../shared/tweaks";
import { PageBudgetError, readPageSource } from "../worker/inline";
import { designDir, designRoot, PathError, resolveInside } from "../worker/paths";
import * as store from "../worker/store";

const USAGE = `node ${DESIGN_DIR}/${CLI_FILE} <command>
  create <slug> '<json>' [--request <id>]
                                    {"title","kind","description"?,"artboards":[{"id","title","width","height"?,"group"?,"file"?}]}
  list                              designs with artboard and open-comment counts
  read <slug> [--all]               manifest, open comments (--all: resolved too) and tweak values
  resolve <slug> <id|n> <note> ...  mark comments resolved, one note each (by the ids your request names)
  tweaks <slug> '<json>'            replace the design's tweaks (a JSON list, or @file.json)
  validate [slug]                   check manifests, comments and pages`;

class Exit extends Error {
  constructor(public code: number, public payload: unknown) {
    super("exit");
  }
}

const usage = (message: string) => new Exit(1, { ok: false, error: message, usage: USAGE });
const invalid = (message: string, extra: Record<string, unknown> = {}) => new Exit(2, { ok: false, error: message, ...extra });

/**
 * The workspace root. An installed CLI sits at <root>/design/.canvas/dc.mjs, so that is tried first:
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

function parseJson(arg: string | undefined, what: string): unknown {
  if (!arg) throw usage(`Missing ${what}`);
  const text = arg.startsWith("@") ? readFileSync(arg.slice(1), "utf8") : arg;
  try {
    return JSON.parse(text);
  } catch (error) {
    throw invalid(`${what} is not valid JSON: ${(error as Error).message}`);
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

const createInput = z.object({
  title: lineText(200),
  kind: designKindSchema,
  description: z.string().max(4000).optional(),
  artboards: z.array(artboardSchema.extend({ title: lineText(120), file: artboardSchema.shape.file.optional() })).min(1).max(48),
});

/** Tweak labels are shown to the agent in its requests, so they are one line too (T04). */
const lineTweaks = tweaksListSchema.refine(
  (tweaks) => tweaks.every((tweak) => isOneLine(tweak.label)),
  "Use one line for each tweak label, without control characters or line breaks",
);

async function create(root: string, args: string[]) {
  const slug = slugArg(args[0]);
  // --request <id>: the new-design request this design answers, so it is recorded as that agent's.
  const flag = args.indexOf("--request");
  const requestId = flag >= 2 ? args[flag + 1] : undefined;
  if (flag >= 0 && (flag < 2 || !requestId || !store.REQUEST_ID.test(requestId))) throw usage("--request takes the id your request gives, after the slug and the JSON");
  const input = createInput.safeParse(parseJson(args[1], "the design JSON"));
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
  };
  const checked = manifestSchema.safeParse(manifest);
  if (!checked.success) throw invalid(`Invalid design: ${issues(checked.error)}`);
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
  const listed = comments.map((comment) => ({ id: comment.id, number: comment.number, status: comment.status, text: formatComment(comment, manifest.manifest) }));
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
    resolutions.push({ comment: /^\d+$/.test(ref) ? Number(ref) : ref, note: pairs[i + 1]! });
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
  const parsed = lineTweaks.safeParse(parseJson(args[1], "the tweaks JSON"));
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
    try {
      await store.readComments(root, slug);
    } catch (error) {
      problems.push(`${slug}/comments.json: ${(error as Error).message}`);
    }
    for (const artboard of manifest.manifest.artboards) {
      let html: string;
      try {
        // Pages are read only inside the design's folder, which readManifest found inside the canvas folder, and only
        // within the canvas's size limit, checked before the page is read (RR2-2).
        html = await readPageSource(await resolveInside(designDir(root, slug), designDir(root, slug), artboard.file));
      } catch (error) {
        if (error instanceof PathError) problems.push(`${slug}/${artboard.file}: ${error.message}`);
        else if (error instanceof PageBudgetError) problems.push(`${slug}/${error.message.replace(/^\[\w+\] /, "")}, so the canvas can't show it. Make the page smaller or split it into more artboards.`);
        else problems.push(`${slug}/${artboard.file} is missing (artboard ${artboard.id})`);
        continue;
      }
      if (!/data-dc-id\s*=/.test(html)) problems.push(`${slug}/${artboard.file} has no data-dc-id, so comments can only point at positions`);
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
