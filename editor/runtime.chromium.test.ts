// N2 in a real browser: the artboard and preview documents load nothing from the network, whatever the
// agent's page starts with. One headless Chrome loads a page of iframes whose srcdoc is the real builders'
// output; a local server records every request. A control frame holds the raw page without our shell, so
// the test also proves the harness would see a request that got through.
// Needs Google Chrome (or CHROME_PATH); without it the test says so and passes.
import { assert, test } from 'orca/testing'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildPreviewSrcdoc, buildSrcdoc } from './runtime.ts'
import { CANVAS_CSS } from './styles.ts'

const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find((path): path is string => !!path && existsSync(path))

/** Pages that open with the re-review's tricks, each asking the server for `/<tag>` by image, script and stylesheet. */
const PAGES = (url: (tag: string) => string): Array<[string, string]> => {
  const loads = (tag: string) =>
    `<img src="${url(tag)}/img"><script src="${url(tag)}/js"></script><link rel="stylesheet" href="${url(tag)}/css">`
  return [
    ['quoted-doctype', `<!DOCTYPE html PUBLIC "x>">${loads('quoted-doctype')}`],
    ['single-quoted-doctype', `<!DOCTYPE html SYSTEM 'y>'>${loads('single-quoted-doctype')}`],
    ['uppercase', `<!DOCTYPE HTML><HTML><HEAD>${loads('uppercase')}</HEAD><BODY></BODY></HTML>`],
    ['leading-script', `<script>var a = 1</script><html><head>${loads('leading-script')}</head></html>`],
    ['comment-head', `<!doctype html><!-- <head> -->${loads('comment-head')}`],
    ['cdata', `<![CDATA[<head>]]>${loads('cdata')}`],
    ['early-comment', `<!-->${loads('early-comment')}-->`],
    ['bare', loads('bare')],
  ]
}

/** A local server that answers every request with an empty page (or `page`) and records the path asked for. */
async function recordingServer(page = ''): Promise<{ server: Server; seen: string[]; port: number }> {
  const seen: string[] = []
  const server = createServer((req, res) => {
    seen.push(req.url ?? '')
    // Closing each connection lets Chrome exit when the page is done; a kept-alive socket holds it open until its watchdog.
    res.writeHead(200, { 'content-type': page ? 'text/html' : 'text/plain', connection: 'close' }).end(page)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, seen, port: (server.address() as AddressInfo).port }
}

/**
 * Loads one HTML file in headless Chrome and waits for the page to settle, so every request it makes has been sent.
 * Chrome can be slow to start on a busy machine, so a launch that dumps no page is tried again (three times at most).
 * And Chrome can die in its own shutdown after it has dumped the page; the page is loaded by then, so that counts as done.
 */
async function loadInChrome(file: string, profile: string): Promise<void> {
  let failure: unknown = null
  for (let attempt = 0; attempt < 3; attempt++) {
    const dumped = await new Promise<string | null>((resolve) =>
      execFile(CHROME!, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--virtual-time-budget=3000', '--dump-dom', `file://${file}`], { timeout: 60_000, maxBuffer: 32 << 20 }, (error, stdout) => {
        if (!error || String(stdout).includes('<html')) return resolve(String(stdout))
        failure = error
        resolve(null)
      }),
    )
    if (dumped !== null) return
  }
  throw failure
}

/**
 * Opens one HTML file in headless Chrome in real time (not the virtual time of `loadInChrome`, which does not wait for a
 * server) until `done()` is true, then closes Chrome. For pages that navigate after they have loaded.
 */
async function runInChrome(file: string, profile: string, done: () => boolean): Promise<void> {
  const chrome = execFile(CHROME!, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, `file://${file}`])
  try {
    for (let waited = 0; !done() && waited < 30_000; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100))
  } finally {
    // Chrome writes its profile until it is gone, so the caller can remove the folder only after it has exited.
    const exited = new Promise((resolve) => chrome.once('exit', resolve))
    chrome.kill()
    await exited
  }
}

/**
 * Removes a test's temp folder. Chrome's helper processes can outlive the browser process and keep writing the profile
 * for a moment, on Linux most of all, so a removal that still fails after its retries leaves the folder to the system's
 * temp cleanup. Throwing here would fail a test whose checks passed, and hide the real error of one whose checks failed.
 */
function discard(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch {
    // Left for the system to clear.
  }
}

/** An iframe with the canvas's sandbox and the given document as its srcdoc. */
const sandboxed = (doc: string) => `<iframe sandbox="allow-scripts" srcdoc="${doc.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></iframe>`

test('N2: in Chrome, no artboard or preview loads from the network, whatever the page starts with', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the documents in (set CHROME_PATH)')
    return
  }
  const { server, seen, port } = await recordingServer()
  const dir = mkdtempSync(join(tmpdir(), 'dc-n2-'))
  try {
    const frames: string[] = []
    const frame = (doc: string) => frames.push(`<iframe srcdoc="${doc.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></iframe>`)
    for (const [, page] of PAGES((tag) => `http://127.0.0.1:${port}/board/${tag}`)) frame(buildSrcdoc(page))
    for (const [, page] of PAGES((tag) => `http://127.0.0.1:${port}/preview/${tag}`)) frame(buildPreviewSrcdoc(page))
    // The control: the same kind of page with no shell must reach the server.
    frame(`<img src="http://127.0.0.1:${port}/control/img">`)
    const file = join(dir, 'frames.html')
    writeFileSync(file, `<!doctype html><html><body>${frames.join('')}</body></html>`)
    await loadInChrome(file, join(dir, 'profile'))
    assert.ok(seen.includes('/control/img'), `the harness sees a request that is not blocked: ${JSON.stringify(seen)}`)
    assert.deepEqual(seen.filter((url) => !url.startsWith('/control/')), [], 'nothing from an artboard or a preview reached the network')
  } finally {
    server.close()
    discard(dir)
  }
})

test('N3: in Chrome, a link or a form in an artboard does not take the frame to another page', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the documents in (set CHROME_PATH)')
    return
  }
  const { server, seen, port } = await recordingServer()
  const dir = mkdtempSync(join(tmpdir(), 'dc-n3-'))
  try {
    const url = (tag: string) => `http://127.0.0.1:${port}/${tag}`
    // One frame per action, each clicked or submitted by its own page's script as the frame loads (the runtime is in its head),
    // so one frame's navigation cannot hide another's.
    const frames = [
      sandboxed(buildSrcdoc(`<a id="out" href="${url('external-link')}">out</a><script>document.getElementById('out').click()</script>`)),
      sandboxed(buildSrcdoc(`<form action="${url('external-form')}"><button>send</button></form><script>document.forms[0].requestSubmit()</script>`)),
      sandboxed(buildSrcdoc(`<svg width="40" height="20"><a id="out" xlink:href="${url('external-svg')}" xmlns:xlink="http://www.w3.org/1999/xlink"><rect width="40" height="20"/></a></svg><script>document.getElementById('out').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))</script>`)),
      // The control: the same link with no runtime must take its frame to the server, so the harness sees a navigation that gets through.
      sandboxed(`<a href="${url('control-link')}">out</a><script>document.querySelector('a').click()</script>`),
    ]
    const file = join(dir, 'links.html')
    writeFileSync(file, `<!doctype html><html><body>${frames.join('')}</body></html>`)
    await loadInChrome(file, join(dir, 'profile'))
    assert.ok(seen.includes('/control-link'), `the control link reaches the server: ${JSON.stringify(seen)}`)
    assert.deepEqual(seen.filter((path) => !path.startsWith('/control-')), [], 'the artboard\'s link and form went nowhere')
  } finally {
    server.close()
    discard(dir)
  }
})

test('N4: in Chrome, a meta refresh in an artboard goes nowhere; a page that navigates by script is told apart by its load and its token', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the documents in (set CHROME_PATH)')
    return
  }
  // The page a frame is taken to: it posts the key message for Undo, as a page that is not the design's would.
  const stranger = `<script>parent.postMessage({ mark: 'design-canvas/1', type: 'key', key: 'z', meta: true, shift: false }, '*')</script>`
  const { server, seen, port } = await recordingServer(stranger)
  const dir = mkdtempSync(join(tmpdir(), 'dc-n4-'))
  try {
    const url = (tag: string) => `http://127.0.0.1:${port}/${tag}`
    const token = 'tok123'
    const pages = [
      // Each of these is a refresh that would take the frame away: at once, after a wait, and added by script once the page has loaded.
      buildSrcdoc(`<meta http-equiv="refresh" content="0;url=${url('meta-now')}"><p>a</p>`, token),
      buildSrcdoc(`<meta http-equiv="refresh" content="1;url=${url('meta-later')}"><p>b</p>`, token),
      buildSrcdoc(`<p>c</p><script>setTimeout(function () { document.head.append(Object.assign(document.createElement('meta'), { httpEquiv: 'refresh', content: '0;url=${url('meta-added')}' })) }, 300)</script>`, token),
      // A script cannot be stopped: the canvas has to see it. At once, before the page has loaded; and after.
      buildSrcdoc(`<script>location.href = ${JSON.stringify(url('script-now'))}</script>`, token),
      buildSrcdoc(`<p>e</p><script>setTimeout(function () { location.href = ${JSON.stringify(url('script-later'))} }, 300)</script>`, token),
      // The control: the same refresh with no runtime must reach the server.
      `<meta http-equiv="refresh" content="0;url=${url('control-meta')}">`,
    ]
    // What the canvas sees of each frame: its loads, the messages that carry the token, and the ones that do not.
    const outer = `<!doctype html><html><body><script>
      var docs = ${JSON.stringify(pages).replace(/</g, '\\u003c')}, token = ${JSON.stringify(token)}, frames = [];
      var seen = docs.map(function () { return { loads: 0, ready: 0, loaded: 0, foreign: 0 } });
      addEventListener('message', function (e) {
        var i = frames.findIndex(function (f) { return f.contentWindow === e.source });
        if (i < 0 || !e.data || e.data.mark !== 'design-canvas/1') return;
        if (e.data.token !== token) seen[i].foreign++;
        else if (e.data.type === 'ready') seen[i].ready++;
        else if (e.data.type === 'loaded') seen[i].loaded++;
      });
      docs.forEach(function (doc, i) {
        var f = document.createElement('iframe');
        f.setAttribute('sandbox', 'allow-scripts');
        f.addEventListener('load', function () { seen[i].loads++ });
        f.srcdoc = doc;
        frames.push(f);
        document.body.append(f);
      });
      setTimeout(function () { fetch(${JSON.stringify(url('result?'))} + encodeURIComponent(JSON.stringify(seen)), { mode: 'no-cors' }) }, 3500);
    </script></body></html>`
    const file = join(dir, 'navigation.html')
    writeFileSync(file, outer)
    await runInChrome(file, join(dir, 'profile'), () => seen.some((path) => path.startsWith('/result?')))
    const hit = seen.find((path) => path.startsWith('/result?'))
    assert.ok(hit, `the page reported: ${JSON.stringify(seen)}`)
    const result = JSON.parse(decodeURIComponent(hit.slice('/result?'.length))) as Array<{ loads: number; ready: number; loaded: number; foreign: number }>
    assert.ok(seen.includes('/control-meta'), `the control refresh reaches the server: ${JSON.stringify(seen)}`)
    assert.deepEqual(seen.filter((path) => path.startsWith('/meta-')), [], 'no meta refresh in an artboard went anywhere, however it came or how long it waited')
    for (const i of [0, 1, 2]) assert.deepEqual(result[i], { loads: 1, ready: 1, loaded: 1, foreign: 0 }, `artboard ${i} stayed on its own page, loaded once`)
    // The canvas sees a navigation as a second load, or a load the page's own "loaded" does not answer; and the other page's message has no token.
    assert.deepEqual(result[3], { loads: 1, ready: 0, loaded: 0, foreign: 1 }, 'a page that navigates before it has loaded: a load with no "ready" and no "loaded", and a message without the token')
    assert.deepEqual(result[4], { loads: 2, ready: 1, loaded: 1, foreign: 1 }, 'a page that navigates later: a second load, and a message without the token')
  } finally {
    server.close()
    discard(dir)
  }
})

test('N5: in Chrome, a page shorter than its frame reports its own height, and a page that fills the frame reports more than it', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the documents in (set CHROME_PATH)')
    return
  }
  const { server, seen, port } = await recordingServer()
  const dir = mkdtempSync(join(tmpdir(), 'dc-n5-'))
  try {
    const token = 'tok456'
    const pages = [
      // 40 + 600 + 24 of body padding is 664, and the last paragraph's own margin is inside the 600.
      buildSrcdoc(`<body style="margin:0;padding:40px 0 24px"><div style="height:600px">content</div></body>`, token),
      // A body that is as tall as its frame, with a footer under it: the page is taller than the frame.
      buildSrcdoc(`<body style="margin:0"><div style="min-height:100vh">screen</div><footer style="height:100px">footer</footer></body>`, token),
      // The ordinary page with default margins.
      buildSrcdoc(`<body><h1>Title</h1><p>Text</p></body>`, token),
    ]
    const outer = `<!doctype html><html><body><script>
      var docs = ${JSON.stringify(pages).replace(/</g, '\\u003c')}, token = ${JSON.stringify(token)}, frames = [], heights = [];
      addEventListener('message', function (e) {
        var i = frames.findIndex(function (f) { return f.contentWindow === e.source });
        if (i >= 0 && e.data && e.data.token === token && (e.data.type === 'ready' || e.data.type === 'size')) heights[i] = e.data.height;
      });
      docs.forEach(function (doc) {
        var f = document.createElement('iframe');
        f.setAttribute('sandbox', 'allow-scripts');
        // On top of one another, so that every frame is in view: a frame out of view is not laid out, and reports nothing.
        f.style.cssText = 'position:absolute;left:0;top:0;width:600px;height:900px;border:0';
        f.srcdoc = doc;
        frames.push(f);
        document.body.append(f);
      });
      // A page reports its height once it has been laid out, which a slow run does later: report when all three have, or at the end.
      function report() { fetch(${JSON.stringify(`http://127.0.0.1:${port}/result?`)} + encodeURIComponent(JSON.stringify(heights)), { mode: 'no-cors' }) }
      var poll = setInterval(function () { if (heights.length === 3 && heights.every(function (h) { return h > 100 })) { clearInterval(poll); setTimeout(report, 300) } }, 100);
      setTimeout(report, 12000);
    </script></body></html>`
    const file = join(dir, 'heights.html')
    writeFileSync(file, outer)
    await runInChrome(file, join(dir, 'profile'), () => seen.some((path) => path.startsWith('/result?')))
    const hit = seen.find((path) => path.startsWith('/result?'))
    assert.ok(hit, `the page reported: ${JSON.stringify(seen)}`)
    const heights = JSON.parse(decodeURIComponent(hit.slice('/result?'.length))) as number[]
    assert.equal(heights[0], 664, 'a page in a taller frame is as tall as its content and its body padding, not as the frame (900)')
    assert.ok(heights[1]! > 900, `a page that fills the frame and has a footer is taller than the frame: ${heights[1]}`)
    assert.ok(heights[2]! < 200, `a short page with the default margins is far shorter than the frame: ${heights[2]}`)
  } finally {
    server.close()
    discard(dir)
  }
})

test('N6: in Chrome, a Space held in an artboard turns a drag on an element into a pan of the canvas, and moves nothing', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the documents in (set CHROME_PATH)')
    return
  }
  const { server, seen, port } = await recordingServer()
  const dir = mkdtempSync(join(tmpdir(), 'dc-n6-'))
  try {
    const token = 'tok789'
    // The page does what a person does once the Move tool is on: presses on the named element and drags it, with or without Space held.
    const drag = (withSpace: boolean) => buildSrcdoc(`<div data-dc-id="box" style="position:absolute;left:20px;top:20px;width:100px;height:60px;background:#ccc">box</div><script>
      addEventListener('message', function (e) {
        if (!e.data || e.data.type !== 'mode' || e.data.mode !== 'move') return;
        setTimeout(function () {
          var box = document.querySelector('[data-dc-id=box]');
          if (${withSpace}) document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
          var at = function (type, x) { return new PointerEvent(type, { pointerId: 1, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: 40, bubbles: true, cancelable: true }) };
          box.dispatchEvent(at('pointerdown', 50));
          box.dispatchEvent(at('pointermove', 70));
          box.dispatchEvent(at('pointermove', 90));
          box.dispatchEvent(at('pointerup', 90));
        }, 100);
      });
    </script>`, token)
    const pages = [drag(true), drag(false)]
    const outer = `<!doctype html><html><body><script>
      var docs = ${JSON.stringify(pages).replace(/</g, '\\u003c')}, token = ${JSON.stringify(token)}, frames = [];
      var seen = docs.map(function () { return { wheel: 0, moved: 0, space: 0 } });
      addEventListener('message', function (e) {
        var i = frames.findIndex(function (f) { return f.contentWindow === e.source });
        if (i >= 0 && e.data && e.data.token === token && e.data.type in seen[i]) seen[i][e.data.type]++;
      });
      docs.forEach(function (doc) {
        var f = document.createElement('iframe');
        f.setAttribute('sandbox', 'allow-scripts');
        f.style.cssText = 'width:300px;height:200px;border:0';
        f.addEventListener('load', function () { f.contentWindow.postMessage({ mark: 'design-canvas/1', type: 'mode', mode: 'move' }, '*') });
        f.srcdoc = doc;
        frames.push(f);
        document.body.append(f);
      });
      setTimeout(function () { fetch(${JSON.stringify(`http://127.0.0.1:${port}/result?`)} + encodeURIComponent(JSON.stringify(seen)), { mode: 'no-cors' }) }, 2000);
    </script></body></html>`
    const file = join(dir, 'space.html')
    writeFileSync(file, outer)
    await runInChrome(file, join(dir, 'profile'), () => seen.some((path) => path.startsWith('/result?')))
    const hit = seen.find((path) => path.startsWith('/result?'))
    assert.ok(hit, `the page reported: ${JSON.stringify(seen)}`)
    const [held, plain] = JSON.parse(decodeURIComponent(hit.slice('/result?'.length))) as Array<{ wheel: number; moved: number; space: number }>
    assert.ok(plain!.moved >= 1, `the control drag moves the element: ${JSON.stringify(plain)}`)
    assert.equal(held!.moved, 0, 'a drag with Space held writes no move')
    assert.ok(held!.wheel >= 1, `and it pans the canvas: ${JSON.stringify(held)}`)
    assert.equal(held!.space, 1, 'the canvas is told the Space is held')
  } finally {
    server.close()
    discard(dir)
  }
})

/** Opens one HTML file in headless Chrome for its virtual time to run out, and returns the DOM it dumps. */
function dumpInChrome(file: string, profile: string): Promise<string> {
  return new Promise<string>((resolve, reject) =>
    execFile(CHROME!, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--virtual-time-budget=3000', '--dump-dom', `file://${file}`], { timeout: 60_000, maxBuffer: 32 << 20 }, (error, stdout) =>
      // Chrome can die in its own shutdown after it has dumped the page: the page is complete then, as loadInChrome treats it.
      error && !String(stdout).includes('<html') ? reject(error) : resolve(stdout)),
  )
}

test('T25: in Chrome, the key that picks an IME candidate neither ends a text edit in an artboard nor cancels it', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the documents in (set CHROME_PATH)')
    return
  }
  const dir = mkdtempSync(join(tmpdir(), 'dc-t25-'))
  try {
    // The page is the artboard as the canvas builds it, with a script after it that drives the runtime like a person would:
    // it picks the title, starts the edit with Enter, then sends the keys an input method sends while composing.
    const driver = `<script>
      var posted = [];
      window.addEventListener('message', function (e) {
        if (e.source === window && e.data && e.data.mark === 'design-canvas/1') posted.push(e.data.type + (e.data.on === undefined ? '' : ':' + e.data.on));
      });
      function key(k, init) {
        var target = document.querySelector('[data-dc-id=title], [data-dc-editing]') || document.body;
        target.dispatchEvent(new KeyboardEvent('keydown', Object.assign({ key: k, bubbles: true, cancelable: true }, init)));
      }
      function editing() { return !!document.querySelector('[data-dc-editing]'); }
      setTimeout(function () {
        window.dispatchEvent(new MessageEvent('message', { data: { mark: 'design-canvas/1', type: 'mode', mode: 'move' }, source: window }));
        var title = document.querySelector('[data-dc-id=title]');
        var at = function (type) { return new PointerEvent(type, { pointerId: 1, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: 30, clientY: 30, bubbles: true, cancelable: true }) };
        title.dispatchEvent(at('pointerdown'));
        title.dispatchEvent(at('pointerup'));
        key('Enter');
      }, 100);
      setTimeout(function () {
        var started = editing();
        key('Enter', { isComposing: true });
        var afterComposing = editing();
        key('Enter', { keyCode: 229 });
        var afterSafari = editing();
        key('Escape', { isComposing: true });
        var afterEscape = editing();
        key('Enter');
        var afterEnter = editing();
        // A posted message arrives a turn later, so the list is written once the last one has come in.
        setTimeout(function () {
          document.body.insertAdjacentHTML('beforeend', '<pre id="result">' + JSON.stringify({ started: started, afterComposing: afterComposing, afterSafari: afterSafari, afterEscape: afterEscape, afterEnter: afterEnter, posted: posted }) + '</pre>');
        }, 100);
      }, 400);
    </script>`
    const file = join(dir, 'ime.html')
    writeFileSync(file, buildSrcdoc('<h1 data-dc-id="title">Welcome</h1>', 'tok') + driver)
    const dumped = await dumpInChrome(file, join(dir, 'profile'))
    // The dump also holds the script that writes the result, so only a block that starts with its JSON is the result.
    const hit = /<pre id="result">(\{[^<]*\})<\/pre>/.exec(dumped)
    assert.ok(hit, 'the page reported its result')
    const result = JSON.parse(hit[1]!) as { started: boolean; afterComposing: boolean; afterSafari: boolean; afterEscape: boolean; afterEnter: boolean; posted: string[] }
    assert.equal(result.started, true, 'Enter starts the edit')
    assert.equal(result.afterComposing, true, 'the Enter that picks an IME candidate keeps the edit open')
    assert.equal(result.afterSafari, true, 'the keyCode 229 key of a composition keeps it open too')
    assert.equal(result.afterEscape, true, 'the Escape that cancels a candidate keeps it open')
    assert.equal(result.afterEnter, false, 'a real Enter ends the edit')
    assert.ok(result.posted.includes('editing:false'), `and says so: ${result.posted.join(', ')}`)
  } finally {
    discard(dir)
  }
})

test('T28: in Chrome, a tool key typed on a Greek layout reaches the canvas as its Latin key, and Ctrl+Y is passed on', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the documents in (set CHROME_PATH)')
    return
  }
  const dir = mkdtempSync(join(tmpdir(), 'dc-t28-'))
  try {
    // The key in the V place types nu on a Greek layout; the artboard still tells the canvas v.
    const driver = `<script>
      var keys = [];
      window.addEventListener('message', function (e) {
        if (e.source === window && e.data && e.data.mark === 'design-canvas/1' && e.data.type === 'key') keys.push(e.data.key + (e.data.meta ? '+meta' : ''));
      });
      setTimeout(function () {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '\\u03bd', code: 'KeyV', bubbles: true, cancelable: true }));
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '\\u03c5', code: 'KeyY', ctrlKey: true, bubbles: true, cancelable: true }));
        setTimeout(function () {
          document.body.insertAdjacentHTML('beforeend', '<pre id="result">' + JSON.stringify({ keys: keys }) + '</pre>');
        }, 100);
      }, 100);
    </script>`
    const file = join(dir, 'keys.html')
    writeFileSync(file, buildSrcdoc('<h1 data-dc-id="title">Welcome</h1>', 'tok') + driver)
    const dumped = await dumpInChrome(file, join(dir, 'profile'))
    const hit = /<pre id="result">(\{[^<]*\})<\/pre>/.exec(dumped)
    assert.ok(hit, 'the page reported its result')
    const result = JSON.parse(hit[1]!) as { keys: string[] }
    assert.deepEqual(result.keys, ['v', 'y+meta'])
  } finally {
    discard(dir)
  }
})

test('T05: in Chrome, a drag in Comment mode reports the box in page px at any zoom, a click still picks the element, and Escape cancels the drag', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the documents in (set CHROME_PATH)')
    return
  }
  const dir = mkdtempSync(join(tmpdir(), 'dc-t05-'))
  try {
    // The page does what a person does with the Comment tool on: presses, drags and lets go on the page, in one step after another.
    const driver = `<script>
      var posted = [];
      window.addEventListener('message', function (e) {
        if (e.source !== window || !e.data || e.data.mark !== 'design-canvas/1') return;
        posted.push({ type: e.data.type, tag: e.data.picked && e.data.picked.tag, dcId: e.data.picked && e.data.picked.dcId, region: e.data.picked && e.data.picked.region, key: e.data.key });
      });
      function tell(message) { window.dispatchEvent(new MessageEvent('message', { data: Object.assign({ mark: 'design-canvas/1' }, message), source: window })) }
      function ptr(target, type, x, y) { target.dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true })) }
      function click(target, x, y) { target.dispatchEvent(new MouseEvent('click', { button: 0, clientX: x, clientY: y, bubbles: true, cancelable: true })) }
      function drag(target, from, to, then) {
        ptr(target, 'pointerdown', from[0], from[1]);
        ptr(target, 'pointermove', (from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
        ptr(target, 'pointermove', to[0], to[1]);
        if (then) then();
        ptr(target, 'pointerup', to[0], to[1]);
        click(target, to[0], to[1]);
      }
      var steps = [];
      var mid = function () { return document.getElementById('mid') };
      // Zoom 1: a box of 300 x 200 page px from (100, 50); the element under its centre (250, 150) is #mid.
      steps.push(function () { tell({ type: 'mode', mode: 'comment' }); tell({ type: 'zoom', zoom: 1 }); posted.length = 0; drag(mid(), [100, 50], [400, 250]) });
      // Backwards, from the bottom-right: the same box.
      steps.push(function () { posted.push({ type: 'next' }); drag(mid(), [400, 250], [100, 50]) });
      // Zoom 0.5: 6 screen px are 12 page px. A 10 px move is no box (the click picks), a 400 x 200 page px drag is.
      steps.push(function () { posted.push({ type: 'next' }); tell({ type: 'zoom', zoom: 0.5 }); drag(mid(), [100, 100], [110, 100]) });
      steps.push(function () { posted.push({ type: 'next' }); drag(mid(), [100, 50], [500, 250]) });
      // Zoom 2: 6 screen px are 3 page px, so a 5 px drag is a box; but under 8 x 8 page px it counts as a click.
      steps.push(function () { posted.push({ type: 'next' }); tell({ type: 'zoom', zoom: 2 }); drag(mid(), [100, 100], [105, 105]) });
      steps.push(function () { posted.push({ type: 'next' }); drag(mid(), [100, 100], [160, 130]) });
      // A plain click picks the element, as before.
      steps.push(function () { posted.push({ type: 'next' }); tell({ type: 'zoom', zoom: 1 }); ptr(mid(), 'pointerdown', 150, 100); ptr(mid(), 'pointerup', 150, 100); click(mid(), 150, 100) });
      // Escape during the drag: no pick, the canvas hears no key, and the click after the release picks nothing either.
      steps.push(function () { posted.push({ type: 'next' }); drag(mid(), [100, 50], [400, 250], function () { mid().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) }) });
      // And the tool still works afterwards.
      steps.push(function () { posted.push({ type: 'next' }); click(mid(), 150, 100) });
      // A press let go outside the frame (no pointerup here): moving back in with no button down draws no box.
      steps.push(function () { posted.push({ type: 'next' }); ptr(mid(), 'pointerdown', 100, 50); mid().dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 0, clientX: 400, clientY: 250, bubbles: true })); mid().dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, buttons: 0, clientX: 400, clientY: 250, bubbles: true })) });
      // The browser's own drag of an image or a link would cancel the box: in Comment mode it does not start.
      steps.push(function () { posted.push({ type: 'next' }); var start = new Event('dragstart', { bubbles: true, cancelable: true }); mid().dispatchEvent(start); posted.push({ type: 'dragstart', key: String(start.defaultPrevented) }) });
      // Not in Move: the same drag picks nothing.
      steps.push(function () { posted.push({ type: 'next' }); tell({ type: 'mode', mode: 'move' }); drag(mid(), [100, 50], [400, 250]) });
      var at = 0;
      var timer = setInterval(function () {
        if (at < steps.length) { steps[at++](); return; }
        clearInterval(timer);
        document.body.insertAdjacentHTML('beforeend', '<pre id="result">' + JSON.stringify(posted) + '</pre>');
      }, 100);
    </script>`
    const page = `<body style="margin:0"><div id="mid" data-dc-id="mid" style="position:absolute;left:0;top:0;width:700px;height:500px;background:#eee"><h1 style="margin:0">Hello</h1></div>${driver}</body>`
    const file = join(dir, 'area.html')
    writeFileSync(file, buildSrcdoc(page, 'tok'))
    const dumped = await dumpInChrome(file, join(dir, 'profile'))
    const hit = /<pre id="result">(\[[^<]*\])<\/pre>/.exec(dumped)
    assert.ok(hit, 'the page reported its result')
    type Posted = { type: string; tag?: string; dcId?: string; region?: { x: number; y: number; width: number; height: number }; key?: string }
    const all = JSON.parse(hit[1]!) as Posted[]
    // The messages of each step, between the markers.
    const steps: Posted[][] = [[]]
    for (const message of all) message.type === 'next' ? steps.push([]) : steps[steps.length - 1]!.push(message)
    const picks = (step: Posted[]) => step.filter((message) => message.type === 'pick')
    assert.deepEqual(picks(steps[0]!).map((p) => p.region), [{ x: 100, y: 50, width: 300, height: 200 }], 'zoom 1: the box in page px, and one pick (the click after the drag adds none)')
    assert.equal(picks(steps[0]!)[0]!.dcId, 'mid', 'the other fields are the element under the box centre')
    assert.deepEqual(picks(steps[1]!).map((p) => p.region), [{ x: 100, y: 50, width: 300, height: 200 }], 'dragged backwards: the same box')
    assert.deepEqual(picks(steps[2]!).map((p) => p.region), [undefined], 'zoom 0.5: 10 page px are 5 screen px, which is a click')
    assert.deepEqual(picks(steps[3]!).map((p) => p.region), [{ x: 100, y: 50, width: 400, height: 200 }], 'zoom 0.5: the box is in page px, not screen px')
    assert.deepEqual(picks(steps[4]!).map((p) => p.region), [undefined], 'a box under 8 x 8 page px is a click, at any zoom')
    assert.deepEqual(picks(steps[5]!).map((p) => p.region), [{ x: 100, y: 100, width: 60, height: 30 }], 'zoom 2: a short drag in page px is a box')
    assert.deepEqual(picks(steps[6]!).map((p) => [p.region, p.tag]), [[undefined, 'div']], 'a plain click picks the element, as before')
    assert.deepEqual(picks(steps[7]!), [], 'Escape cancels the drag: no pick, not even from the click that follows')
    assert.deepEqual(steps[7]!.filter((message) => message.type === 'key'), [], 'and the canvas does not hear the Escape')
    assert.equal(picks(steps[8]!).length, 1, 'the next click picks again')
    assert.deepEqual(picks(steps[9]!).map((p) => p.region), [], 'a press let go outside the frame leaves no box behind for the next move')
    assert.deepEqual(steps[10]!.filter((message) => message.type === 'dragstart').map((m) => m.key), ['true'], 'the browser drag of an image or link does not start in Comment mode')
    assert.deepEqual(picks(steps[11]!), [], 'in the Move tool a drag draws no box')
  } finally {
    discard(dir)
  }
})

test('in Chrome, a small button with a word is as wide as its word, two of them never overlap, and a small icon button stays a 22px square', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the documents in (set CHROME_PATH)')
    return
  }
  const dir = mkdtempSync(join(tmpdir(), 'dc-mini-'))
  try {
    // The markup canvas.ts builds for the delete question in the design menu, the load-error banner and a long comment's toggle.
    const page = `<!doctype html><html><head><style>${CANVAS_CSS}</style></head><body><div class="dc-root" style="width:320px">
      <div class="dc-menu" style="width:260px"><div class="dc-menu-item dc-asking"><span class="dc-menu-icon"></span><span class="dc-menu-title">Delete “Quiet Leaf landing page”?</span>
        <div class="dc-asking-actions"><button id="no" class="dc-btn dc-mini">Cancel</button><button id="yes" class="dc-btn dc-mini dc-mini-danger">Delete</button></div></div></div>
      <div class="dc-banner"><span class="dc-banner-text">Couldn't load the design.</span><button id="retry" class="dc-btn dc-mini">Try again</button><button id="close" class="dc-btn dc-icon dc-mini"><svg width="14" height="14"></svg></button></div>
      <button id="more" class="dc-btn dc-mini dc-item-more">Show more</button>
    </div><script>
      setTimeout(function () {
        var box = function (id) { var n = document.getElementById(id); var r = n.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, fits: n.scrollWidth <= n.clientWidth }; };
        document.body.insertAdjacentHTML('beforeend', '<pre id="result">' + JSON.stringify({ no: box('no'), yes: box('yes'), retry: box('retry'), close: box('close'), more: box('more') }) + '</pre>');
      }, 100);
    </script></body></html>`
    const file = join(dir, 'mini.html')
    writeFileSync(file, page)
    const dumped = await dumpInChrome(file, join(dir, 'profile'))
    const hit = /<pre id="result">(\{[^<]*\})<\/pre>/.exec(dumped)
    assert.ok(hit, 'the page reported its result')
    type Box = { left: number; right: number; width: number; fits: boolean }
    const result = JSON.parse(hit[1]!) as Record<'no' | 'yes' | 'retry' | 'close' | 'more', Box>
    for (const id of ['no', 'yes', 'retry', 'more'] as const) {
      assert.ok(result[id].fits, `${id}: the word fits inside its button: ${JSON.stringify(result[id])}`)
      assert.ok(result[id].width > 30, `${id}: wider than an icon square: ${result[id].width}`)
    }
    assert.ok(result.no.right <= result.yes.left, `Cancel ends before Delete starts: ${JSON.stringify([result.no, result.yes])}`)
    assert.ok(result.retry.right <= result.close.left, `Try again ends before the close button starts: ${JSON.stringify([result.retry, result.close])}`)
    assert.equal(result.close.width, 22, 'an icon button is still a 22px square')
  } finally {
    discard(dir)
  }
})
