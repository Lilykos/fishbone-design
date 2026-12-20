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

/** A local server that answers every request with an empty page and records the path asked for. */
async function recordingServer(): Promise<{ server: Server; seen: string[]; port: number }> {
  const seen: string[] = []
  const server = createServer((req, res) => {
    seen.push(req.url ?? '')
    // Closing each connection lets Chrome exit when the page is done; a kept-alive socket holds it open until its watchdog.
    res.writeHead(200, { 'content-type': 'text/plain', connection: 'close' }).end('')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, seen, port: (server.address() as AddressInfo).port }
}

/** Loads one HTML file in headless Chrome and waits for the page to settle, so every request it makes has been sent. */
function loadInChrome(file: string, profile: string): Promise<void> {
  return new Promise<void>((resolve, reject) =>
    execFile(CHROME!, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, '--virtual-time-budget=3000', '--dump-dom', `file://${file}`], { timeout: 60_000 }, (error) =>
      error ? reject(error) : resolve()),
  )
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
    rmSync(dir, { recursive: true, force: true })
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
    rmSync(dir, { recursive: true, force: true })
  }
})

test('N4: in Chrome, an artboard reports the height of its page, not the frame it is shown in', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the documents in (set CHROME_PATH)')
    return
  }
  const dir = mkdtempSync(join(tmpdir(), 'dc-n4-'))
  try {
    // The artboard's frame is 900 px tall. A 700 px page reports 700; a page taller than the frame reports its full height.
    const outer = (name: string, page: string) =>
      `<iframe sandbox="allow-scripts" style="width:400px;height:900px" srcdoc="${page.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}" data-name="${name}"></iframe>`
    const short = buildSrcdoc('<body style="margin:0"><div style="height:700px"></div></body>')
    const tall = buildSrcdoc('<body style="margin:0"><div style="height:1300px"></div></body>')
    const file = join(dir, 'heights.html')
    // Each frame is resized once after it has laid out: the runtime measures again on the window's resize, as it does when the canvas resizes a frame.
    writeFileSync(file, `<!doctype html><html><body><script>addEventListener('message',function(e){var f=[].find.call(document.querySelectorAll('iframe'),function(x){return x.contentWindow===e.source});if(f&&e.data&&(e.data.type==='ready'||e.data.type==='size'))document.body.append(' '+f.dataset.name+':'+e.data.height)});setTimeout(function(){document.querySelectorAll('iframe').forEach(function(f){f.style.height='901px'})},300)</script>${outer('short', short)}${outer('tall', tall)}</body></html>`)
    const out = await new Promise<string>((resolve, reject) =>
      execFile(CHROME!, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${join(dir, 'profile')}`, '--virtual-time-budget=8000', '--dump-dom', `file://${file}`], { timeout: 60_000 }, (error, stdout) =>
        error ? reject(error) : resolve(stdout)),
    )
    // The page reports when it starts and again when its size settles: the last report of each frame is its height.
    const last = (name: string) => [...out.matchAll(new RegExp(` ${name}:(\\d+)`, 'g'))].map((m) => Number(m[1])).at(-1)
    assert.deepEqual([last('short'), last('tall')], [700, 1300], `the short page reports its own height, and the tall one its full height: ${out}`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
