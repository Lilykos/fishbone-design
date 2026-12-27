// Drives headless Chrome over its debugging port: opens a page at a size, waits until the page sets document.title to "ready", and saves a PNG.
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// `scale` is the device pixel ratio. Headless Chrome at 2x draws the panel's scaled thumbnails at a quarter of their box (1x fills it).
export async function shootWhenReady({ page, out, width, height, settleMs = 400, scale = 2 }) {
  const dir = mkdtempSync(join(tmpdir(), "shoot-"));
  const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const child = spawn(chrome, ["--headless=new", "--use-mock-keychain", "--password-store=basic", "--disable-gpu", "--hide-scrollbars", "--remote-debugging-port=0", `--user-data-dir=${join(dir, "profile")}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  const endpoint = await new Promise((done, fail) => {
    let seen = "";
    child.stderr.on("data", (chunk) => {
      seen += chunk;
      const found = /DevTools listening on (ws:\/\/\S+)/.exec(seen);
      if (found) done(found[1]);
    });
    setTimeout(() => fail(new Error("Chrome did not start")), 15000);
  });
  const target = await (await fetch(`http://127.0.0.1:${new URL(endpoint).port}/json/new?about:blank`, { method: "PUT" })).json();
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
    await send("Emulation.setDeviceMetricsOverride", { width: Number(width), height: Number(height), deviceScaleFactor: scale, mobile: false });
    await send("Page.navigate", { url: page });
    const deadline = Date.now() + 25000;
    for (;;) {
      const state = await send("Runtime.evaluate", { expression: "document.title" });
      if (state.result?.result?.value === "ready") break;
      if (Date.now() > deadline) throw new Error("The page never said it was ready");
      await new Promise((later) => setTimeout(later, 100));
    }
    await new Promise((later) => setTimeout(later, settleMs));
    const shot = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(out, Buffer.from(shot.result.data, "base64"));
  } finally {
    socket.close();
    child.kill();
  }
}
