// T09: the design as one self-contained HTML file.
import { Window } from 'happy-dom'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { makeRoot, workspaces } from '../tests/helpers.ts'
import * as main from './index.ts'
import { buildExportHtml, escapeAttribute } from './export-html.ts'
import { exportDesignHtml, saveTweaks } from './store.ts'
import { resetWorkspaceCache } from './workspace.ts'
import '../shared/protocol.ts'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

interface Board { id: string; title: string; width: number; height?: number; html: string }

/** A design in a fresh workspace: the given artboards, in order, and any extra files (paths under fishbone-design/). */
function makeDesign(title: string, boards: Board[], extra: Record<string, string | Buffer> = {}, tweaks?: unknown[]): { root: string; dir: string } {
  const root = makeRoot([])
  const dir = path.join(root, 'fishbone-design/shop')
  mkdirSync(dir, { recursive: true })
  const manifest = {
    version: 1, title, kind: 'prototype',
    artboards: boards.map((b) => ({ id: b.id, title: b.title, file: `${b.id}.html`, width: b.width, ...(b.height ? { height: b.height } : {}) })),
    ...(tweaks ? { tweaks } : {}),
  }
  writeFileSync(path.join(dir, 'design.json'), JSON.stringify(manifest, null, 2))
  for (const b of boards) writeFileSync(path.join(dir, `${b.id}.html`), b.html)
  for (const [file, data] of Object.entries(extra)) {
    const target = path.join(root, 'fishbone-design', file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, data)
  }
  return { root, dir }
}

const parse = (html: string) => {
  const win = new Window()
  win.document.write(html)
  return win.document
}

test('the HTML export has the title, then every artboard in order with its title, size and own width', async () => {
  const { root } = makeDesign('Quiet Leaf', [
    { id: 'home', title: 'Home <desktop>', width: 1440, html: '<h1>Home</h1>' },
    { id: 'phone', title: 'Phone', width: 390, height: 844, html: '<h1>Phone</h1>' },
    { id: 'tab', title: 'Tablet', width: 834, html: '<h1>Tablet</h1>' },
  ])
  const { fileName, html } = await exportDesignHtml(root, 'shop')
  assert.equal(fileName, 'Quiet Leaf.html')
  const doc = parse(html)
  assert.equal(doc.title, 'Quiet Leaf')
  assert.equal(doc.querySelector('h1')!.textContent, 'Quiet Leaf')
  const sections = [...doc.querySelectorAll('section.board')]
  assert.deepEqual(sections.map((s) => s.querySelector('h2')!.textContent), ['Home <desktop>', 'Phone', 'Tablet'])
  assert.deepEqual(sections.map((s) => s.querySelector('header p')!.textContent), ['1440 px', '390 × 844 px', '834 px'])
  const frames = [...doc.querySelectorAll('iframe')]
  assert.deepEqual(frames.map((f) => f.getAttribute('width')), ['1440', '390', '834'])
  assert.deepEqual(frames.map((f) => f.getAttribute('height')), ['900', '844', '900'])
  for (const frame of frames) assert.equal(frame.getAttribute('sandbox'), 'allow-scripts', 'scripts inside the frame and nothing else')
  assert.ok(frames[0]!.getAttribute('srcdoc')!.includes('<h1>Home</h1>'))
  assert.ok(!html.includes('<h1>Home</h1>'), 'a page appears only inside its srcdoc attribute')
})

test('the HTML export inlines a page\'s local files and applies the saved tweak values', async () => {
  const { root } = makeDesign('Shop', [
    { id: 'home', title: 'Home', width: 800, html: '<link rel="stylesheet" href="site.css"><img src="logo.png"><div class="hero"></div>' },
    { id: 'plain', title: 'Plain', width: 400, html: '<style>:root{--accent:#111111}</style><p style="color:var(--accent)">x</p>' },
  ], {
    'shop/site.css': '.hero{background:url(bg.png)}',
    'shop/logo.png': PNG,
    'shop/bg.png': PNG,
  }, [{ id: 'accent', label: 'Accent', type: 'color', var: '--accent', default: '#111111' }])
  await saveTweaks(root, 'shop', { accent: '#ff0000' })
  const { html } = await exportDesignHtml(root, 'shop')
  const [home, plain] = [...parse(html).querySelectorAll('iframe')].map((f) => f.getAttribute('srcdoc')!)
  const data = `data:image/png;base64,${PNG.toString('base64')}`
  assert.ok(home!.includes(`src="${data}"`), 'the image is inlined')
  assert.ok(home!.includes(`url("${data}")`), 'the stylesheet is inlined with its own image')
  assert.ok(!/<link/.test(home!), "no link is left")
  assert.ok(/--accent:\s*#ff0000/.test(plain!), 'the saved tweak value reaches a page that does not link tweaks.css')
  assert.ok(plain!.indexOf('#ff0000') > plain!.indexOf('#111111'), 'and comes after the page\'s own default, so it wins')
})

test('a page cannot break out of its srcdoc attribute or the file: </iframe, </script, quotes and entities stay inside', async () => {
  const evil = '</script></iframe></section><script>window.top.pwned=1</script>"><img src=x onerror=alert(1)> &amp; &quot; <!-- --> \'single\''
  const { root } = makeDesign('Evil </title><script>x</script>', [
    { id: 'a', title: 'A "</h2><script>x</script>', width: 500, html: `<p>one</p>${evil}` },
    { id: 'b', title: 'B', width: 500, html: '<p>two</p>' },
  ])
  const { html } = await exportDesignHtml(root, 'shop')
  const doc = parse(html)
  assert.equal(doc.querySelectorAll('iframe').length, 2)
  assert.equal(doc.querySelectorAll('section.board').length, 2)
  assert.equal(doc.querySelectorAll('script').length, 1, 'only the file\'s own script is a script of the file')
  assert.equal(doc.querySelectorAll('img').length, 0)
  const srcdoc = doc.querySelectorAll('iframe')[0]!.getAttribute('srcdoc')!
  assert.ok(srcdoc.includes(evil), 'the page is there to the character')
  assert.equal(doc.title, 'Evil </title><script>x</script>')
  assert.equal(doc.querySelectorAll('h2')[0]!.textContent, 'A "</h2><script>x</script>')
  // Nothing in the page appears as markup anywhere in the file text outside the attribute.
  assert.ok(!html.includes('</iframe></section><script>window.top'))
  assert.equal(escapeAttribute('a"<&'), 'a&quot;&lt;&amp;')
})

test('the HTML export reads only the design\'s own files', async () => {
  const secret = Buffer.from('SECRET-BYTES-OF-ANOTHER-DESIGN')
  const { root, dir } = makeDesign('Shop', [
    {
      id: 'home', title: 'Home', width: 600,
      html: '<img src="../other/secret.png"><img src="../systems/logo.png"><img src=".requests/r.png"><img src="../../outside.png"><img src="own.png">',
    },
  ], {
    'other/design.json': '{}',
    'other/secret.png': secret,
    'systems/logo.png': PNG,
    'shop/.requests/r.png': secret,
    'shop/own.png': PNG,
  })
  writeFileSync(path.join(root, 'outside.png'), secret)
  void dir
  const { html } = await exportDesignHtml(root, 'shop')
  const srcdoc = parse(html).querySelector('iframe')!.getAttribute('srcdoc')!
  assert.ok(!html.includes(secret.toString('base64')), 'no other file\'s bytes are in the export')
  for (const kept of ['../other/secret.png', '.requests/r.png', '../../outside.png']) assert.ok(srcdoc.includes(`src="${kept}"`), `${kept} is left as the page names it`)
  const data = `data:image/png;base64,${PNG.toString('base64')}`
  assert.equal(srcdoc.split(data).length - 1, 2, 'the design\'s own file and the shared folder\'s file are inlined')
})

test('the HTML export inlines the design\'s files when the workspace is reached through a link', async () => {
  const { root } = makeDesign('Shop', [{ id: 'home', title: 'Home', width: 600, html: '<img src="own.png"><img src="../systems/logo.png">' }], {
    'shop/own.png': PNG,
    'systems/logo.png': PNG,
  })
  const linked = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'dc-link-'))), 'ws')
  symlinkSync(root, linked)
  const srcdoc = parse((await exportDesignHtml(linked, 'shop')).html).querySelector('iframe')!.getAttribute('srcdoc')!
  assert.equal(srcdoc.split(`data:image/png;base64,${PNG.toString('base64')}`).length - 1, 2)
})

test('a link in a shared folder that leads into another design, or a dot-folder, is not followed', async () => {
  const secret = Buffer.from('SECRET-BYTES-OF-ANOTHER-DESIGN')
  const { root } = makeDesign('Shop', [{ id: 'home', title: 'Home', width: 600, html: '<img src="../systems/other/secret.png"><img src="../systems/req/r.png"><img src="../OTHER/secret.png">' }], {
    'other/design.json': '{}',
    'other/secret.png': secret,
    'shop/.requests/r.png': secret,
    'systems/keep.txt': 'x',
  })
  symlinkSync(path.join(root, 'fishbone-design/other'), path.join(root, 'fishbone-design/systems/other'))
  symlinkSync(path.join(root, 'fishbone-design/shop/.requests'), path.join(root, 'fishbone-design/systems/req'))
  const { html } = await exportDesignHtml(root, 'shop')
  assert.ok(!html.includes(secret.toString('base64')), 'no bytes of another design or a dot-folder are in the export')
})

test('a page that is missing is said so in its place and the others are still there, in order', async () => {
  const { root, dir } = makeDesign('Shop', [
    { id: 'a', title: 'A', width: 300, html: '<p>a</p>' },
    { id: 'b', title: 'B', width: 300, html: '<p>b</p>' },
    { id: 'c', title: 'C', width: 300, html: '<p>c</p>' },
  ])
  writeFileSync(path.join(dir, 'b.html'), '')
  const { rmSync } = await import('node:fs')
  rmSync(path.join(dir, 'b.html'))
  const doc = parse((await exportDesignHtml(root, 'shop')).html)
  assert.deepEqual([...doc.querySelectorAll('section.board h2')].map((n) => n.textContent), ['A', 'B', 'C'])
  assert.equal(doc.querySelectorAll('iframe').length, 2)
  assert.equal(doc.querySelector('.missing')!.textContent, 'b.html is missing.')
})

test('the file name comes from the title, cleaned for every platform', async () => {
  for (const [title, name] of [['Q3: plan / budget?', 'Q3- plan - budget.html'], ['CON', 'shop.html'], ['Café', 'Café.html']] as const) {
    const { root } = makeDesign(title, [{ id: 'a', title: 'A', width: 300, html: '<p>a</p>' }])
    assert.equal((await exportDesignHtml(root, 'shop')).fileName, name, title)
  }
})

test('a design with a big page still exports, in pieces that add up to the whole file (dc.exportHtml)', async () => {
  const big = randomBytes(700_000)
  const { root } = makeDesign('Big', [
    { id: 'a', title: 'A', width: 300, html: '<img src="big.png"><p>a</p>' },
    { id: 'b', title: 'B', width: 300, html: '<img src="big.png"><p>b</p>' },
  ], { 'shop/big.png': big })
  resetWorkspaceCache()
  const worker = await mountWorker(main, { host: mockHost({ results: workspaces({ w1: root }) }) })
  let text = ''
  let transfer: string | undefined
  let offset = 0
  let pieces = 0
  for (;;) {
    const piece = await worker.request('dc.exportHtml', { ws: 'w1', slug: 'shop', offset, ...(transfer ? { transfer } : {}) })
    pieces++
    text += piece.chunk
    transfer = piece.transfer
    offset = piece.offset
    assert.equal(piece.fileName, 'Big.html')
    if (piece.done) break
  }
  assert.ok(pieces > 4, `${pieces} pieces`)
  assert.equal(text, (await exportDesignHtml(root, 'shop')).html)
  assert.equal(parse(text).querySelectorAll('iframe').length, 2)
  await worker.deactivate()
})

test('buildExportHtml asks the network for nothing and has no link, form or import of its own', () => {
  const html = buildExportHtml('T', [{ title: 'A', width: 300, html: '<p>a</p>' }], '')
  const outside = html.replace(/srcdoc="[^"]*"/g, '')
  assert.ok(!/(https?:)?\/\/[a-z0-9-]+\./i.test(outside), 'no URL')
  assert.ok(!/<(link|form|img|object|embed)\b|@import|fetch\(|XMLHttpRequest|WebSocket/i.test(outside))
  assert.match(outside, /@media print/)
  assert.match(outside, /break-after: page/)
})
