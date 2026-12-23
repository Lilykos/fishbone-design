// T09: an artboard is drawn as a PNG from inside its own sandboxed iframe, in real Chrome. The page is the real artboard
// document (buildSrcdoc: CSP, runtime, then the page); an outer page asks for the capture the way the canvas does and decodes
// what comes back. Needs Google Chrome (or CHROME_PATH); without it the test says so and passes.
import { assert, test } from 'orca/testing'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { buildSrcdoc } from './runtime.ts'
import { CHROME, until, withChrome } from '../tests/chrome.ts'


function crc32(buffer: Buffer): number {
  let crc = ~0
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return ~crc >>> 0
}

/** A solid-colour PNG, to be the page's inlined image. */
function solidPng(size: number, [r, g, b]: [number, number, number]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header[8] = 8
  header[9] = 2
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat())])
  const raw = Buffer.concat(Array.from({ length: size }, () => row))
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const PIXELS = [
  ['bar', 20, 40], ['body', 770, 1500], ['image', 300, 300], ['bottom', 50, 2500],
] as const

/** The outer page: asks the artboard for a capture, decodes the PNG it gets and writes what it found into #out. */
function outerPage(page: string, size: { width: number; height: number }, ask: { width: number; height: number }): string {
  const doc = buildSrcdoc(page, 'abc123')
  const srcdoc = doc.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
  return `<!doctype html><body style="margin:0"><iframe id="f" sandbox="allow-scripts" style="border:0;width:${size.width}px;height:${size.height}px" srcdoc="${srcdoc}"></iframe><pre id="out">waiting</pre><script>
  var out = document.getElementById('out'), f = document.getElementById('f');
  function ask() { f.contentWindow.postMessage({ mark: 'design-canvas/1', type: 'capture', id: 'one', width: ${ask.width}, height: ${ask.height}, scale: 2 }, '*'); }
  window.addEventListener('message', function (event) {
    var d = event.data;
    if (!d || d.mark !== 'design-canvas/1' || d.token !== 'abc123') return;
    // The page says it has loaded; the capture is asked for then, as the canvas asks once a board is ready.
    if (d.type === 'loaded') { setTimeout(ask, 100); return; }
    if (d.type === 'capture-failed') { out.textContent = JSON.stringify({ failed: d.code, text: d.text }); return; }
    if (d.type !== 'captured') return;
    var head = Array.prototype.slice.call(new Uint8Array(d.bytes, 0, 8));
    createImageBitmap(new Blob([d.bytes], { type: 'image/png' })).then(function (bitmap) {
      var c = document.createElement('canvas'); c.width = bitmap.width; c.height = bitmap.height;
      var x = c.getContext('2d'); x.drawImage(bitmap, 0, 0);
      var pixels = {}, spots = ${JSON.stringify(PIXELS)};
      spots.forEach(function (s) { pixels[s[0]] = Array.prototype.slice.call(x.getImageData(s[1], s[2], 1, 1).data); });
      // Light pixels in the heading's box: the text is white on blue.
      var d2 = x.getImageData(100, 460, 620, 450).data, light = 0;
      for (var i = 0; i < d2.length; i += 4) if (d2[i] > 200 && d2[i + 1] > 200 && d2[i + 2] > 200) light++;
      out.textContent = JSON.stringify({ width: bitmap.width, height: bitmap.height, reported: [d.width, d.height], head: head, pixels: pixels, light: light, size: d.bytes.byteLength });
    });
  });
  </script>`
}

/** Opens the page and returns what it wrote into #out once it is no longer "waiting". */
async function runChrome(file: string): Promise<any> {
  return withChrome(async (send) => {
    await send('Page.navigate', { url: `file://${file}` })
    return JSON.parse(await until(send, "(function(){var t=(document.getElementById('out')||{}).textContent;return t==='waiting'?undefined:t})()", 40_000))
  })
}

const discard = (dir: string) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch {
    // Left for the system to clear.
  }
}

const near = (got: number[], want: number[], by = 6) => got.slice(0, 3).every((value, i) => Math.abs(value - want[i]!) <= by)

const PAGE = (image: string) => `<style>
@font-face { font-family: "Not Installed"; src: url(data:font/woff2;base64,AAAA) format("woff2"); }
html, body { margin: 0; }
body { background: #2040c0; height: 1300px; position: relative; overflow: hidden; font: 700 56px "Not Installed", Georgia, "Times New Roman", serif; color: #fff; }
.bar { position: absolute; left: 0; top: 0; width: 100%; height: 60px; background: #e03030; }
.pic { position: absolute; left: 100px; top: 100px; width: 100px; height: 100px; }
h1 { position: absolute; left: 50px; top: 220px; margin: 0; }
.end { position: absolute; left: 0; right: 0; top: 1200px; height: 100px; background: #20c040; }
</style><div class="bar"></div><img class="pic" src="${image}"><h1>Hello there</h1><div class="end"></div>
<script>document.body.dataset.ran = "yes"</script>`

test('T09: in Chrome, an artboard is drawn whole at 2x: its text, colours, inlined image and web-font fallback', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to draw the page in (set CHROME_PATH)')
    return
  }
  const dir = mkdtempSync(join(tmpdir(), 'dc-t09-'))
  try {
    const image = `data:image/png;base64,${solidPng(8, [255, 0, 255]).toString('base64')}`
    const file = join(dir, 'outer.html')
    writeFileSync(file, outerPage(PAGE(image), { width: 400, height: 1300 }, { width: 400, height: 1300 }))
    const result = await runChrome(file)
    assert.deepEqual(result.head, [137, 80, 78, 71, 13, 10, 26, 10], `a PNG: ${JSON.stringify(result)}`)
    assert.deepEqual([result.width, result.height], [800, 2600], '2x the artboard, its full height')
    assert.deepEqual(result.reported, [800, 2600])
    assert.ok(near(result.pixels.bar, [0xe0, 0x30, 0x30]), `the bar is red: ${result.pixels.bar}`)
    assert.ok(near(result.pixels.body, [0x20, 0x40, 0xc0]), `the page background is blue: ${result.pixels.body}`)
    assert.ok(near(result.pixels.image, [255, 0, 255]), `the inlined image is drawn: ${result.pixels.image}`)
    assert.ok(near(result.pixels.bottom, [0x20, 0xc0, 0x40]), `the bottom of the page, far below the first screen, is drawn: ${result.pixels.bottom}`)
    assert.ok(result.light > 500, `the heading's text is drawn in the fallback font: ${result.light} light pixels`)
  } finally {
    discard(dir)
  }
})

test('T09: in Chrome, a page that cannot be drawn whole says why and gives no picture', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to draw the page in (set CHROME_PATH)')
    return
  }
  const dir = mkdtempSync(join(tmpdir(), 'dc-t09-'))
  try {
    const cases: Array<[string, string, { width: number; height: number }, string]> = [
      ['a page with an iframe', '<p>Map</p><iframe src="about:blank" style="width:200px;height:100px"></iframe>', { width: 400, height: 300 }, 'unsupported'],
      ['a page too big for a canvas', '<p>Big</p>', { width: 400, height: 20000 }, 'too-large'],
    ]
    for (const [name, page, ask, code] of cases) {
      const file = join(dir, `${code}.html`)
      writeFileSync(file, outerPage(page, { width: 400, height: 300 }, ask))
      const result = await runChrome(file)
      assert.equal(result.failed, code, name)
      assert.equal(result.width, undefined, `${name}: no picture`)
    }
  } finally {
    discard(dir)
  }
})
