// #79 in a real browser: Chromium blurs a focused element when it, or an ancestor, is taken out of the page and put back, and
// happy-dom does not, so the focus checks in home-banner.dom.test.ts cannot see it. This bundles the real panel over a fake `orca`,
// loads it in headless Chrome, focuses the brief and then the Stop button, pushes a status update each time and reads back what
// has focus. Needs Google Chrome (or CHROME_PATH); without it the test says so and passes.
import { assert, test } from 'orca/testing'
import { build } from 'esbuild'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find((path): path is string => !!path && existsSync(path))

// The page: a workspace with no designs (the first run, where the composer card is shown), then the agent drawing with Stop offered.
const DRIVER = `
const listeners = new Map();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const idle = { state: 'idle', agent: 'claude', name: 'Claude', terminalId: 't1', since: null };
const facts = { kind: 'facts', tone: 'neutral', text: 'No designs yet', short: 'fishbone Design', slug: null, round: null };
const status = (over) => ({ ws: 'w1', agent: idle, drawing: null, counts: { designs: 0, toSend: 0, needsYou: 0, working: 0 }, banner: facts, designs: [], ...over });
const working = { ...idle, state: 'working', since: Date.now() };
const drawing = { slug: 'x', title: 'X', mode: 'creating', comments: null, position: 1, total: 1, artboards: [{ id: 'a', title: 'A', state: 'active', width: 100, height: 100 }] };
globalThis.orca = {
  storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  settings: { get: async () => ({}), set: async () => {}, onDidChange: () => {} },
  plugin: {
    request: async (name) => {
      if (name === 'dc.home') return { worker: 'run-1', workspaces: [{ ws: 'w1', name: 'main', project: 'shop', status: status({}) }], designs: [] };
      if (name === 'dc.ping') return { worker: 'run-1' };
      if (name === 'dc.focused') return { ws: 'w1' };
      if (name === 'dc.agents') return { rows: [] };
      return {};
    },
    on: (event, listener) => void listeners.set(event, listener),
  },
  on: () => {},
};
const push = async (next) => { listeners.get('dc.status')({ ws: 'w1', status: next }); await wait(100); };
const result = {};
try {
  await import('PANEL');
  await wait(500);
  const brief = document.querySelector('.composercard textarea');
  brief.focus();
  result.briefFocusedFirst = document.activeElement === brief;
  await push(status({}));
  await push(status({ banner: { ...facts, text: 'Claude is idle' } }));
  result.briefKeepsFocus = document.activeElement === brief;
  await push(status({ agent: working, drawing, canStop: true }));
  const stop = [...document.querySelectorAll('.bannerhost button')].find((b) => b.textContent.trim() === 'Stop');
  result.stopShown = !!stop;
  stop.focus();
  result.stopFocusedFirst = document.activeElement === stop;
  await push(status({ agent: working, drawing, canStop: true }));
  result.stopKeepsFocus = document.activeElement === stop;
} catch (error) {
  result.error = String(error && error.stack || error);
}
document.title = JSON.stringify(result);
`

test('#79: in Chrome, a status update leaves focus on the brief and on the Stop button', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the panel in (set CHROME_PATH)')
    return
  }
  const dir = mkdtempSync(join(tmpdir(), 'dc-focus-'))
  try {
    await build({
      stdin: { contents: DRIVER.replace('PANEL', resolve('panel/home.ts')), resolveDir: resolve('.'), loader: 'js' },
      bundle: true, format: 'esm', target: 'es2022', outfile: join(dir, 'bundle.js'), logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
    })
    const code = readFileSync(join(dir, 'bundle.js'), 'utf8').replace(/<\/script/g, '<\\/script')
    const file = join(dir, 'index.html')
    writeFileSync(file, `<!doctype html><meta charset="utf-8"><body><script type="module">${code}</script>`)
    const dom = await new Promise<string>((done, fail) =>
      execFile(CHROME, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${join(dir, 'profile')}`, '--virtual-time-budget=8000', '--dump-dom', `file://${file}`], { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }, (error, out) =>
        // Chrome sometimes dies in its own teardown after the page has been dumped: the dump is what counts.
        error && !out.includes('</html>') ? fail(error) : done(out)),
    )
    const title = /<title>([\s\S]*?)<\/title>/.exec(dom)?.[1]?.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    assert.ok(title, 'the page ran to its end and reported')
    const result = JSON.parse(title!)
    assert.equal(result.error, undefined, 'the page ran without an error')
    assert.deepEqual(result, { briefFocusedFirst: true, briefKeepsFocus: true, stopShown: true, stopFocusedFirst: true, stopKeepsFocus: true })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
