// Renders the fishbone Design panel in headless Chrome at a width and theme, for comparing with the mockups.
//   node scripts/render-panel.mjs <out.png> <width> <height> <theme> <scene>
// scene: steps joined by "+" (menu, new, stale, drawing; "drawing" is Claude drawing a design, the banner and Working card); theme: dark, light or glass (dark with see-through surface colours). Chrome's path: CHROME.
import { build } from "esbuild";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { shootWhenReady } from "./shoot.mjs";

const [out, width = "320", height = "800", theme = "dark", scene = "idle"] = process.argv.slice(2);
if (!out) throw new Error("usage: render-panel.mjs <out.png> <width> <height> <theme> <scene>");
const dir = mkdtempSync(join(tmpdir(), "render-panel-"));
await build({ entryPoints: [resolve("scripts/render-panel-entry.ts")], bundle: true, format: "esm", target: "es2022", outfile: join(dir, "bundle.js"), logLevel: "error", define: { "process.env.NODE_ENV": '"production"' } });
const code = readFileSync(join(dir, "bundle.js"), "utf8").replace(/<\/script/g, "<\\/script");
writeFileSync(join(dir, "index.html"), `<!doctype html><meta charset="utf-8"><body><script type="module">${code}</script>`);
await shootWhenReady({ page: `file://${join(dir, "index.html")}#theme=${theme}&scene=${encodeURIComponent(scene)}`, out: resolve(out), width, height, scale: 1 });
console.log(out);
