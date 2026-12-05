// Renders the fishbone Design panel in headless Chrome at a width and theme, for comparing with the mockups.
//   node scripts/render-panel.mjs <out.png> <width> <height> <theme> <scene>
// scene: steps joined by "+" (menu, new, stale). Chrome's path: CHROME. It drives Chrome over its debugging port and waits for the page to say it is ready.
import { build } from "esbuild";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [out, width = "320", height = "800", theme = "dark", scene = "idle"] = process.argv.slice(2);
if (!out) throw new Error("usage: render-panel.mjs <out.png> <width> <height> <theme> <scene>");
const dir = mkdtempSync(join(tmpdir(), "render-panel-"));
await build({ entryPoints: [resolve("scripts/render-panel-entry.ts")], bundle: true, format: "esm", target: "es2022", outfile: join(dir, "bundle.js"), logLevel: "error", define: { "process.env.NODE_ENV": '"production"' } });
const code = readFileSync(join(dir, "bundle.js"), "utf8").replace(/<\/script/g, "<\\/script");
writeFileSync(join(dir, "index.html"), `<!doctype html><meta charset="utf-8"><body><script type="module">${code}</script>`);
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const child = spawn(chrome, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--remote-debugging-port=0", `--user-data-dir=${join(dir, "profile")}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const endpoint = await new Promise((done, fail) => {
  let seen = "";
  child.stderr.on("data", (chunk) => {
    seen += chunk;
    const found = /DevTools listening on (ws:\/\/\S+)/.exec(seen);
    if (found) done(found[1]);
  });
  setTimeout(() => fail(new Error("Chrome did not start")), 15000);
});
const port = new URL(endpoint).port;
const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((open) => (socket.onopen = open));
let nextId = 0;
const waiting = new Map();
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  if (message.id && waiting.has(message.id)) waiting.get(message.id)(message);
  else if (message.method === "Runtime.consoleAPICalled" && process.env.DEBUG) console.log(message.params.args.map((a) => a.value ?? a.description).join(" "));
};
const send = (method, params = {}) => new Promise((done) => { const id = ++nextId; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })); });
try {
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: Number(width), height: Number(height), deviceScaleFactor: 2, mobile: false });
  await send("Page.navigate", { url: `file://${join(dir, "index.html")}#theme=${theme}&scene=${encodeURIComponent(scene)}` });
  const deadline = Date.now() + 20000;
  for (;;) {
    const state = await send("Runtime.evaluate", { expression: "document.title" });
    if (state.result?.result?.value === "ready") break;
    if (Date.now() > deadline) throw new Error("The panel never said it was ready");
    await new Promise((later) => setTimeout(later, 100));
  }
  await new Promise((later) => setTimeout(later, 400));
  const shot = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(resolve(out), Buffer.from(shot.result.data, "base64"));
  console.log(out);
} finally {
  socket.close();
  child.kill();
}
