// N2 in a real browser: the artboard and preview documents load nothing from the network, whatever the
// agent's page starts with. One headless Chrome loads a page of iframes whose srcdoc is the real builders'
// output; a local server records every request. A control frame holds the raw page without our shell, so
// the test also proves the harness would see a request that got through.
// Needs Google Chrome (or CHROME_PATH); without it the test says so and passes.
import { assert, test } from 'orca/testing'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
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

test('N2: in Chrome, no artboard or preview loads from the network, whatever the page starts with', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the documents in (set CHROME_PATH)')
    return
  }
  const seen: string[] = []
  const server = createServer((req, res) => {
    seen.push(req.url ?? '')
    res.writeHead(200, { 'content-type': 'text/plain' }).end('')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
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
    await new Promise<void>((resolve, reject) =>
      execFile(CHROME, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${join(dir, 'profile')}`, '--virtual-time-budget=3000', '--dump-dom', `file://${file}`], { timeout: 60_000 }, (error) =>
        error ? reject(error) : resolve()),
    )
    assert.ok(seen.includes('/control/img'), `the harness sees a request that is not blocked: ${JSON.stringify(seen)}`)
    assert.deepEqual(seen.filter((url) => !url.startsWith('/control/')), [], 'nothing from an artboard or a preview reached the network')
  } finally {
    server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
