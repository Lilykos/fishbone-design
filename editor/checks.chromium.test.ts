// T14 in a real browser: the Checks tab's three checks, run by the injected runtime on real pages in headless Chrome.
// One outer page holds a sandboxed frame per case (the canvas's own sandbox and srcdoc), asks each to run its checks as
// the canvas does, and posts what came back to a local server; the answers are then read through the same schema the
// canvas uses. Needs Google Chrome (or CHROME_PATH); without it the test says so and passes.
import { assert, test } from 'orca/testing'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fromRuntimeSchema, type CheckFinding } from '../shared/runtime-protocol.ts'
import { buildSrcdoc } from './runtime.ts'

const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find((path): path is string => !!path && existsSync(path))

const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

type Report = { findings: CheckFinding[]; partial?: boolean; failed?: boolean }

/** Loads each page in a frame `width` px wide, runs its checks, and returns the findings the canvas would accept (or the raw message if it would not). */
async function checkPages(pages: Array<{ html: string; width?: number }>): Promise<Array<CheckFinding[] | 'rejected' | 'silent'>> {
  return (await checkReports(pages)).map((report) => (typeof report === 'string' ? report : report.findings))
}

/** The same, with the whole report: whether the page was checked in full, and whether a check went wrong. */
async function checkReports(pages: Array<{ html: string; width?: number }>): Promise<Array<Report | 'rejected' | 'silent'>> {
  const token = 'tok1'
  const docs = pages.map((page) => buildSrcdoc(page.html, token))
  // The answers come back to a local server as they arrive: Chrome runs in real time, so a page that is slow to start is
  // waited for (a --dump-dom in virtual time could be taken before the frames had answered).
  let answers: Array<Record<string, unknown> | null> = pages.map(() => null)
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      try {
        answers = JSON.parse(body)
      } catch {
        // A partial post; the next one has all of it.
      }
      response.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = (server.address() as AddressInfo).port
  const outer = `<!doctype html><html><body><script>
    var docs = ${JSON.stringify(docs).replace(/</g, '\\u003c')}, widths = ${JSON.stringify(pages.map((page) => page.width ?? 800))};
    var frames = [], answers = docs.map(function () { return null }), asked = [];
    addEventListener('message', function (e) {
      var i = frames.findIndex(function (f) { return f.contentWindow === e.source });
      if (i < 0 || !e.data || e.data.mark !== 'design-canvas/1') return;
      // As the canvas does: a page is asked once it has loaded, not at ready, when its body may not be all there yet.
      if (e.data.type === 'loaded') frames[i].contentWindow.postMessage({ mark: 'design-canvas/1', type: 'checks-run' }, '*');
      // Headless Chrome can load a frame before it has a width, and the page then says it was checked in part: asked
      // again a moment later, a few times, as the person's Check again would. A page too large to check stays partial.
      if (e.data.type === 'checks' && e.data.partial && (asked[i] = (asked[i] || 0) + 1) < 6) {
        setTimeout(function () { frames[i].contentWindow.postMessage({ mark: 'design-canvas/1', type: 'checks-run' }, '*') }, 200);
        return;
      }
      if (e.data.type === 'checks') {
        answers[i] = e.data;
        fetch('http://127.0.0.1:${port}/', { method: 'POST', mode: 'no-cors', body: JSON.stringify(answers) });
      }
    });
    docs.forEach(function (doc, i) {
      var f = document.createElement('iframe');
      f.setAttribute('sandbox', 'allow-scripts');
      f.style.cssText = 'width:' + widths[i] + 'px;height:600px;border:0';
      f.srcdoc = doc;
      frames.push(f);
      document.body.append(f);
    });
  </script></body></html>`
  const dir = mkdtempSync(join(tmpdir(), 'dc-checks-'))
  try {
    const file = join(dir, 'checks.html')
    writeFileSync(file, outer)
    const chrome = execFile(CHROME!, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${join(dir, 'profile')}`, `file://${file}`])
    try {
      for (let waited = 0; answers.some((answer) => !answer) && waited < 45_000; waited += 100) await new Promise((resolve) => setTimeout(resolve, 100))
    } finally {
      // Chrome writes its profile until it is gone, so the folder is removed only after it has exited.
      const exited = new Promise((resolve) => chrome.once('exit', resolve))
      chrome.kill()
      await exited
    }
    return pages.map((_, i) => {
      const answer = answers[i]
      if (!answer) return 'silent'
      const parsed = fromRuntimeSchema.safeParse({ mark: 'design-canvas/1', ...answer })
      if (!parsed.success && process.env.DEBUG_CHECKS) console.log(JSON.stringify(parsed.error.issues).slice(0, 1500))
      return parsed.success && parsed.data.type === 'checks' ? parsed.data : 'rejected'
    })
  } finally {
    server.close()
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch {
      // Left for the system to clear.
    }
  }
}

const words = (findings: CheckFinding[], kind: CheckFinding['kind']) => findings.filter((finding) => finding.kind === kind)

test('T14: contrast is checked on what the browser computed; large text, gradients, disabled controls and hidden text are judged fairly', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to run the checks in (set CHROME_PATH)')
    return
  }
  const [result] = await checkPages([
    {
      html: `<body style="margin:0;background:#fff;font:16px sans-serif">
        <p id="faint" style="color:#aaa">Sign up</p>
        <p style="color:#111">Fine text</p>
        <p id="large" style="color:#8c8c8c;font-size:28px">Big and quiet</p>
        <p style="color:#8c8c8c;font-size:16px">Small and quiet</p>
        <p id="bold-large" style="color:#8c8c8c;font-size:19px;font-weight:700">Bold enough to be large</p>
        <p style="color:#ccc;background:linear-gradient(#fff,#eee)">Over a gradient</p>
        <div style="background:#fff url(${PIXEL})"><p style="color:#ddd">Over an image</p></div>
        <button disabled style="color:#ccc;background:#fff;border:0">Disabled</button>
        <p style="color:#ccc;visibility:hidden">Hidden</p>
        <div style="background:#000"><p style="color:#222">Dark on dark</p></div>
        <div style="background:rgba(0,0,0,.5)"><p style="color:#fff">Blended: white on mid-grey</p></div>
        <div style="background:#ffd;"><div style="background:rgba(255,255,255,.5)"><p style="color:#bbb">Two layers</p></div></div>
        <div style="position:relative;height:60px"><img src="${PIXEL}" alt="" style="position:absolute;left:0;top:0;width:300px;height:60px"><p style="position:absolute;margin:0;color:#ddd">Over a picture behind</p></div>
      </body>`,
    },
  ])
  assert.ok(Array.isArray(result), `the page answered and its report passes the schema: ${String(result)}`)
  const found = words(result as CheckFinding[], 'contrast') as Extract<CheckFinding, { kind: 'contrast' }>[]
  const byText = (text: string) => found.find((finding) => finding.text === text)
  const faint = byText('Sign up')
  assert.ok(faint, 'the faint text is found')
  assert.equal(faint.needed, 4.5)
  assert.ok(faint.ratio > 2 && faint.ratio < 2.4, `#aaa on white is about 2.3 to 1, got ${faint.ratio}`)
  assert.ok(!byText('Fine text'), 'text that passes is not reported')
  assert.ok(!byText('Big and quiet'), 'large text at 3.4:1 passes the 3:1 it needs')
  assert.ok(!byText('Bold enough to be large'), '18.66px bold text counts as large')
  assert.equal(byText('Small and quiet')?.needed, 4.5, 'the same colour at body size fails 4.5:1')
  for (const skipped of ['Over a gradient', 'Over an image', 'Disabled', 'Hidden', 'Over a picture behind']) assert.ok(!byText(skipped), `${skipped} is skipped, not guessed`)
  assert.ok(byText('Dark on dark'), 'a background up the ancestors is the one used')
  const blended = byText('Blended: white on mid-grey')
  assert.ok(blended && blended.ratio > 3.9 && blended.ratio < 4.1, `half-black over white is mid grey (#808080), which gives white 3.95 to 1; got ${blended?.ratio}`)
  const layers = byText('Two layers')
  assert.ok(layers && layers.ratio > 1.5 && layers.ratio < 2, `a see-through layer over a tint is blended: ${layers?.ratio}`)
  assert.ok(found[0]!.ratio <= found[found.length - 1]!.ratio, 'the worst comes first')
})

test('T14: an image with no alt, an image button with no name and a role=img with no name are found; an empty alt and a given alt are fine', async () => {
  if (!CHROME) return
  const [result] = await checkPages([
    {
      html: `<body style="margin:0">
        <img id="a" src="${PIXEL}" width="40" height="40">
        <img src="${PIXEL}" width="40" height="40" alt="">
        <img src="${PIXEL}" width="40" height="40" alt="Company logo">
        <img src="${PIXEL}" width="40" height="40" aria-label="Named by aria">
        <input type="image" src="${PIXEL}" width="40" height="40">
        <input type="image" src="${PIXEL}" width="40" height="40" alt="Search">
        <div role="img" style="width:40px;height:40px;background:#ccc"></div>
        <div role="img" aria-label="A chart of sales" style="width:40px;height:40px;background:#ccc"></div>
        <svg role="img" width="40" height="40"><title>Logo mark</title><rect width="40" height="40"/></svg>
        <svg role="img" width="40" height="40"><rect width="40" height="40"/></svg>
      </body>`,
    },
  ])
  assert.ok(Array.isArray(result), `the report passes the schema: ${String(result)}`)
  const found = words(result as CheckFinding[], 'no-alt') as Extract<CheckFinding, { kind: 'no-alt' }>[]
  assert.deepEqual(found.map((finding) => finding.what).sort(), ['image', 'input', 'role', 'role'])
  assert.equal(found.find((finding) => finding.what === 'image')!.picked.tag, 'img')
  assert.equal(found.find((finding) => finding.what === 'image')!.picked.path.startsWith('#a'), true, 'the element is named so a comment can point at it')
})

test('T14: a page wider than its artboard names what sticks out furthest; text cut off by its box is found unless it ends in an ellipsis', async () => {
  if (!CHROME) return
  const [wide, fits, clipped] = await checkPages([
    { width: 600, html: `<body style="margin:0"><div style="width:700px;height:20px;background:#ccc"><p id="deep" style="width:900px;margin:0">Far reaching banner</p></div><p style="width:620px;margin:0">A little over</p></body>` },
    { width: 600, html: `<body style="margin:0"><div style="width:600px;overflow:hidden"><div style="width:2000px">carousel</div></div><div style="width:100%">Fits</div></body>` },
    {
      html: `<body style="margin:0;font:16px sans-serif">
        <div id="cut" style="width:100px;overflow:hidden;white-space:nowrap">A title that is much too long for its box</div>
        <div style="width:100px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">A title that is much too long for its box</div>
        <div style="width:200px;height:20px;overflow:hidden">Line one of the text<br>Line two of the text<br>Line three</div>
        <div style="width:100px;overflow:auto;white-space:nowrap">Scrolls instead of cutting off, which is fine</div>
        <div style="width:300px;overflow:hidden">Short</div>
      </body>`,
    },
  ])
  assert.ok(Array.isArray(wide) && Array.isArray(fits) && Array.isArray(clipped), 'all three pages answered with a valid report')
  const sticks = words(wide as CheckFinding[], 'overflow-x') as Extract<CheckFinding, { kind: 'overflow-x' }>[]
  assert.ok(sticks.length >= 2 && sticks.length <= 3, `the elements that stick out are named: ${sticks.length}`)
  assert.equal(sticks[0]!.over, 300, 'the furthest first: 900px from the left edge of a 600px artboard')
  assert.equal(sticks[0]!.label, 'Far reaching banner')
  assert.equal(sticks[0]!.view, 600)
  assert.ok(sticks[0]!.page >= 900)
  assert.deepEqual(words(fits as CheckFinding[], 'overflow-x'), [], 'content inside a box that scrolls or clips does not widen the page')
  const cut = words(clipped as CheckFinding[], 'clipped') as Extract<CheckFinding, { kind: 'clipped' }>[]
  assert.deepEqual(cut.map((finding) => finding.axis).sort(), ['x', 'y'], 'the nowrap title and the two hidden lines are cut; the ellipsis, the scroller and the short text are not')
  assert.ok(cut.find((finding) => finding.axis === 'x')!.cut > 100)
})

test('T14: at most 50 findings, and a page that goes wrong in a check still answers', async () => {
  if (!CHROME) return
  const [many] = await checkPages([{ html: `<body>${`<img src="${PIXEL}" width="9" height="9">`.repeat(80)}</body>` }])
  assert.ok(Array.isArray(many))
  assert.equal((many as CheckFinding[]).length, 50)
})

test('T14: the contrast arithmetic matches known pairs, and see-through text, backgrounds and faded boxes are blended as painted', async () => {
  if (!CHROME) return
  const [result] = await checkPages([
    {
      html: `<body style="margin:0;background:#fff;font:16px sans-serif">
        <p style="color:#777">Grey 777</p>
        <p style="color:#767676">Grey 767676</p>
        <p style="color:#8f8f8f;font-size:24px">Large at 3.2</p>
        <p style="color:#8f8f8f">Small at 3.2</p>
        <p style="color:rgba(0,0,0,.5)">Half-black text</p>
        <div style="opacity:.5"><p style="color:#000">Faded box</p></div>
        <p style="background:#000;color:#fff;opacity:.5">Faded dark card</p>
        <div style="background:#000;opacity:.5"><p style="color:#fff;background:#000">Inside a faded card</p></div>
      </body>`,
    },
  ])
  assert.ok(Array.isArray(result), `the report passes the schema: ${String(result)}`)
  const found = words(result as CheckFinding[], 'contrast') as Extract<CheckFinding, { kind: 'contrast' }>[]
  const byText = (text: string) => found.find((finding) => finding.text === text)
  const grey = byText('Grey 777')
  assert.ok(grey && grey.ratio >= 4.47 && grey.ratio < 4.49, `#777 on white is 4.48 to 1 and fails: ${grey?.ratio}`)
  assert.ok(!byText('Grey 767676'), '#767676 on white is 4.54 to 1 and passes')
  assert.ok(!byText('Large at 3.2'), 'large text at 3.2 to 1 passes the 3 to 1 it needs')
  assert.equal(byText('Small at 3.2')?.needed, 4.5)
  for (const faded of ['Half-black text', 'Faded box', 'Faded dark card', 'Inside a faded card']) {
    const finding = byText(faded)
    // Each reaches the screen as mid grey (#808080) and white: about 3.95 to 1. Fading only the text of the dark card would say 5.3 and pass it.
    assert.ok(finding, `${faded} is found`)
    assert.ok(finding.ratio > 3.9 && finding.ratio < 4, `${faded} is about 3.95 to 1: ${finding.ratio}`)
  }
})

test('T14: a huge page is checked for a short while only, answers, and says it was checked in part', async () => {
  if (!CHROME) return
  const deep = `${'<div>'.repeat(3000)}<span style="color:#ccc">Deep and faint</span>${'</div>'.repeat(3000)}`
  const [huge, nested] = await checkReports([
    // More texts than the checks look at (the time limit itself is not waited for here).
    { html: `<style>p{color:#ccc;width:100px;margin:0;overflow:hidden;white-space:nowrap}</style><body style="font:12px sans-serif">${Array.from({ length: 4500 }, (_, i) => `<p>Faint line ${i} that is too long</p>`).join('')}</body>` },
    { html: `<body>${deep}</body>` },
  ])
  assert.ok(typeof huge === 'object', `the huge page answered with a valid report: ${String(huge)}`)
  assert.equal(huge.partial, true, 'it says it was checked in part')
  assert.ok(!huge.failed)
  assert.equal(huge.findings.length, 50)
  assert.ok(typeof nested === 'object' && !nested.failed, `deep nesting answers and does not break a check: ${JSON.stringify(nested).slice(0, 200)}`)
})
