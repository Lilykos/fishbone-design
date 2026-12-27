// Renders the canvas in headless Chrome at a size and theme, for comparing with the mockups.
//   node scripts/render-canvas.mjs <out.png> <width> <height> <theme> <scene> [virtual-time ms; "real" as the budget drives Chrome over its debugging port in real time instead, for frames that need real time to load (thumbnails)]
// scene: steps joined by "+" (more, picker, sendmenu, sheet, request (opens the exact request in the sheet), sendall, zoommenu, popover) and "revising" or "changed". A toast lasts about 3.5 s: stop earlier to catch it. Chrome's path: CHROME. The README images are kept under 300 KB by reducing the render to 256 colours (ffmpeg palettegen and paletteuse, no dither).
import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [out, width = "1440", height = "900", theme = "dark", scene = "wide", budget = "6000"] = process.argv.slice(2);
if (!out) throw new Error("usage: render-canvas.mjs <out.png> <width> <height> <theme> <scene>");
const real = budget === "real";
const dir = mkdtempSync(join(tmpdir(), "render-canvas-"));
await build({ entryPoints: [resolve("scripts/render-canvas-entry.ts")], bundle: true, format: "iife", outfile: join(dir, "bundle.js"), logLevel: "error", define: { "process.env.NODE_ENV": '"production"' } });
writeFileSync(join(dir, "index.html"), '<!doctype html><meta charset="utf-8"><body><script src="bundle.js"></script>');
if (real) {
  const { shootWhenReady } = await import("./shoot.mjs");
  await shootWhenReady({ page: `file://${join(dir, "index.html")}#theme=${theme}&scene=${encodeURIComponent(scene)}`, out: resolve(out), width, height });
  console.log(out);
  process.exit(0);
}
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
execFileSync(chrome, ["--headless=new", "--use-mock-keychain", "--password-store=basic", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2", `--window-size=${width},${height}`, `--virtual-time-budget=${budget}`, `--screenshot=${resolve(out)}`, `file://${join(dir, "index.html")}#theme=${theme}&scene=${encodeURIComponent(scene)}`], { stdio: "ignore" });
console.log(out);
