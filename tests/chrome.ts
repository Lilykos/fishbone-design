// Headless Chrome driven over its debugging port, in real time, for the tests that need a real browser. Without Chrome
// (set CHROME_PATH to use another) those tests say so and pass.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find((path): path is string => !!path && existsSync(path))

export type Send = (method: string, params?: object) => Promise<any>

/** Runs `use` with a page of a fresh headless Chrome. Chrome is closed, and its profile removed, afterwards. */
export async function withChrome<T>(use: (send: Send) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'dc-chrome-'))
  const chrome = spawn(CHROME!, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${join(dir, 'profile')}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  try {
    const endpoint = await new Promise<string>((done, fail) => {
      let seen = ''
      chrome.stderr!.on('data', (chunk) => {
        seen += chunk
        const found = /DevTools listening on (ws:\/\/\S+)/.exec(seen)
        if (found) done(found[1]!)
      })
      setTimeout(() => fail(new Error('Chrome did not start')), 20_000)
    })
    const target = (await (await fetch(`http://127.0.0.1:${new URL(endpoint).port}/json/new?about:blank`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string }
    const socket = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((open) => (socket.onopen = open))
    let nextId = 0
    const waiting = new Map<number, (message: any) => void>()
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data))
      if (message.id && waiting.has(message.id)) waiting.get(message.id)!(message)
    }
    const send: Send = (method, params = {}) => new Promise((done) => { const id = ++nextId; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })) })
    await send('Runtime.enable')
    return await use(send)
  } finally {
    // Chrome writes its profile until it is gone, so the folder is removed only after it has exited.
    const exited = new Promise((resolve) => chrome.once('exit', resolve))
    chrome.kill()
    await exited
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch {
      // Left for the system to clear.
    }
  }
}

/** Evaluates an expression in the page until it gives something other than `undefined`, `null` or `false`, or the time is up. */
export async function until(send: Send, expression: string, ms = 30_000): Promise<any> {
  for (let waited = 0; waited < ms; waited += 150) {
    await new Promise((resolve) => setTimeout(resolve, 150))
    const state = await send('Runtime.evaluate', { expression, returnByValue: true })
    const value = state.result?.result?.value
    if (value !== undefined && value !== null && value !== false) return value
  }
  throw new Error(`The page never gave ${expression}`)
}
