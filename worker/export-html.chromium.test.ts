// T09: the exported HTML file opens in Chrome, its pages run in their frames at their own widths, and printing it puts one
// artboard on each page. Needs Google Chrome (or CHROME_PATH); without it the test says so and passes.
import { assert, test } from 'orca/testing'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { makeRoot } from '../tests/helpers.ts'
import { CHROME, until, withChrome } from '../tests/chrome.ts'
import { exportDesignHtml } from './store.ts'

test('T09: the exported HTML opens in Chrome with each page at its width, and prints one artboard per page', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to open the file in (set CHROME_PATH)')
    return
  }
  const root = makeRoot([])
  const dir = path.join(root, 'fishbone-design/shop')
  mkdirSync(dir, { recursive: true })
  const boards = [
    { id: 'wide', title: 'Wide', width: 1440, html: '<body style="margin:0"><div style="height:1500px;background:#2040c0"><script>document.body.dataset.ran="yes"</script></div>' },
    { id: 'phone', title: 'Phone', width: 390, height: 844, html: '<body style="margin:0"><div style="height:2000px;background:#e03030"></div>' },
    { id: 'mid', title: 'Mid', width: 834, html: '<body style="margin:0"><div style="height:600px;background:#20c040"></div>' },
  ]
  writeFileSync(path.join(dir, 'design.json'), JSON.stringify({ version: 1, title: 'Print me', kind: 'prototype', artboards: boards.map((b) => ({ id: b.id, title: b.title, file: `${b.id}.html`, width: b.width, ...('height' in b ? { height: b.height } : {}) })) }))
  for (const b of boards) writeFileSync(path.join(dir, `${b.id}.html`), b.html)
  const out = mkdtempSync(path.join(tmpdir(), 'dc-t09-html-'))
  try {
    const file = path.join(out, 'Print me.html')
    writeFileSync(file, (await exportDesignHtml(root, 'shop')).html)
    await withChrome(async (send) => {
      await send('Page.navigate', { url: `file://${file}` })
      // The pages run in their frames: each reports its height, which the file applies (the fixed one keeps its own).
      // Waited for until both measured pages have their own height: a frame may report before its page has laid out.
      const heights = await until(send, "(function(){var h=[].map.call(document.querySelectorAll('iframe'),function(f){return f.style.height});return parseInt(h[0])>=1500&&parseInt(h[2])>=600&&parseInt(h[2])<900?h:undefined})()")
      assert.ok(parseInt(heights[0]) >= 1500, `the wide page's height: ${heights[0]}`)
      assert.equal(heights[1], '844px', 'a fixed height stays')
      assert.ok(parseInt(heights[2]) >= 600 && parseInt(heights[2]) < 900, `the short page's height: ${heights[2]}`)
      const widths = await until(send, "[].map.call(document.querySelectorAll('iframe'),function(f){return Math.round(f.getBoundingClientRect().width)})")
      assert.deepEqual(widths, [1440, 390, 834])
      const printed = await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true })
      const pdf = Buffer.from(printed.result.data, 'base64').toString('latin1')
      const pages = (pdf.match(/\/Type\s*\/Page[^s]/g) ?? []).length
      assert.equal(pages, 3, 'one page for each artboard')
    })
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})
