// The starters at the panel's narrowest width (280 px) in real Chrome, where layout is real: nothing overflows the card sideways, no
// word on a starter or a template is cut off, and the screenshot's name and the address's message stay inside the box. Needs Google
// Chrome (or CHROME_PATH); without it the test says so and passes. The page is the real panel over a fake `orca`, as in home.chromium.test.ts.
import { assert, test } from 'orca/testing'
import { build } from 'esbuild'
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find((path): path is string => !!path && existsSync(path))

const DRIVER = `
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const idle = { state: 'idle', agent: 'claude', name: 'Claude', terminalId: 't1', since: null };
const facts = { kind: 'facts', tone: 'neutral', text: 'No designs yet', short: 'fishbone Design', slug: null, round: null };
globalThis.orca = {
  storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  settings: { get: async () => ({}), set: async () => {}, onDidChange: () => {} },
  plugin: {
    request: async (name) => {
      if (name === 'dc.home') return { worker: 'run-1', workspaces: [{ ws: 'w1', name: 'main', project: 'shop', status: { ws: 'w1', agent: idle, drawing: null, counts: { designs: 0, toSend: 0, needsYou: 0, working: 0 }, banner: facts, designs: [] } }], designs: [] };
      if (name === 'dc.ping') return { worker: 'run-1' };
      if (name === 'dc.focused') return { ws: 'w1' };
      if (name === 'dc.agents') return { rows: [] };
      return {};
    },
    on: () => {},
  },
  on: () => {},
};
const result = {};
try {
  document.documentElement.style.width = '280px';
  document.body.style.width = '280px';
  await import('PANEL');
  await wait(500);
  const composer = document.querySelector('.composercard');
  const row = [...document.querySelectorAll('.composer .sx-row .sx-btn')];
  row[0].click();
  const box = document.querySelector('#f-brief');
  box.value = 'A pricing page';
  box.dispatchEvent(new Event('input', { bubbles: true }));
  const canvas = document.createElement('canvas');
  canvas.width = 8; canvas.height = 8;
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
  const transfer = new DataTransfer();
  transfer.items.add(new File([blob], 'a-very-long-name-for-a-screenshot-of-the-checkout-page-before-the-redesign-v12-final-final.png', { type: 'image/png' }));
  const picker = document.querySelector('.composer .sx input[type="file"]');
  picker.files = transfer.files;
  picker.dispatchEvent(new Event('change', { bubbles: true }));
  row[2].click();
  const field = document.querySelector('.composer .sx-input');
  field.value = 'https://user:secret@example.com/a/very/long/address/that/keeps/going/and/going/and/going/on/and/on';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('blur'));
  await wait(300);
  const card = composer.getBoundingClientRect();
  const inside = (node) => { const r = node.getBoundingClientRect(); return r.left >= card.left - 0.5 && r.right <= card.right + 0.5; };
  const clipped = (node) => node.scrollWidth > node.clientWidth + 1;
  const buttons = [...document.querySelectorAll('.composer .sx-btn')].filter((node) => node.offsetParent !== null);
  result.pageOverflows = document.body.scrollWidth > 280;
  result.cardOverflows = clipped(composer) && composer.scrollWidth > composer.clientWidth + 1;
  result.buttonsInside = buttons.every(inside);
  result.itemWords = [...document.querySelectorAll('.composer .sx-item')].map((node) => [node.textContent, clipped(node)]).filter(([, cut]) => cut).map(([text]) => text);
  result.starterWords = row.filter(clipped).map((node) => node.textContent);
  result.templateCount = document.querySelectorAll('.composer .sx-item').length;
  result.templatesVisible = [...document.querySelectorAll('.composer .sx-item')].every((node) => node.offsetParent !== null && inside(node));
  result.shotInside = inside(document.querySelector('.composer .sx-shot')) && inside(document.querySelector('.composer .sx-x'));
  result.removeSize = Math.round(document.querySelector('.composer .sx-x').getBoundingClientRect().width);
  result.messageInside = inside(document.querySelector('.composer .sx-url .sx-msg')) && !clipped(document.querySelector('.composer .sx-url .sx-msg'));
  result.messageText = document.querySelector('.composer .sx-url .sx-msg').textContent;
  result.inputInside = inside(field);
  result.createInside = inside(document.querySelector('.composer .cta .btn'));
} catch (error) {
  result.error = String(error && error.stack || error);
}
document.title = JSON.stringify(result);
`

test('the starters fit the panel at 280 px: nothing overflows, no word is cut off', async () => {
  if (!CHROME) {
    console.log('skipped: no Chrome to load the panel in (set CHROME_PATH)')
    return
  }
  const dir = mkdtempSync(join(tmpdir(), 'dc-starters-'))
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
        error && !out.includes('</html>') ? fail(error) : done(out)),
    )
    const title = /<title>([\s\S]*?)<\/title>/.exec(dom)?.[1]?.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    assert.ok(title, 'the page ran to its end and reported')
    const result = JSON.parse(title!)
    assert.equal(result.error, undefined, 'the page ran without an error')
    assert.deepEqual(result, {
      pageOverflows: false, cardOverflows: false, buttonsInside: true, itemWords: [], starterWords: [], templateCount: 8, templatesVisible: true,
      shotInside: true, removeSize: 28, messageInside: true, messageText: 'Leave the user name and password out of the address.', inputInside: true, createInside: true,
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
