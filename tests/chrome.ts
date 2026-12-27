// Headless Chrome driven over its debugging port, in real time, for the tests that need a real browser. Without Chrome
// (set CHROME_PATH to use another) those tests say so and pass.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const CHROME = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find((path): path is string => !!path && existsSync(path))

export type Send = (method: string, params?: object) => Promise<any>

/** One DevTools call may take this long; a Chrome that stopped answering fails the test instead of hanging it. */
const SEND_MS = 60_000

/** Runs `use` with a page of a fresh headless Chrome. Chrome is closed, and its profile removed, afterwards. */
export async function withChrome<T>(use: (send: Send) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'dc-chrome-'))
  const chrome = spawn(CHROME!, ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${join(dir, 'profile')}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const exited = new Promise<void>((resolve) => {
    chrome.once('exit', () => resolve())
    // A Chrome that could not start reports it here, not as an exit; it ends the test as a failure below.
    chrome.once('error', () => resolve())
  })
  let socket: WebSocket | null = null
  try {
    const endpoint = await new Promise<string>((done, fail) => {
      let seen = ''
      const timer = setTimeout(() => fail(new Error('Chrome did not start')), 20_000)
      chrome.once('error', (error) => (clearTimeout(timer), fail(error)))
      chrome.stderr!.on('data', (chunk) => {
        seen += chunk
        const found = /DevTools listening on (ws:\/\/\S+)/.exec(seen)
        if (found) {
          clearTimeout(timer)
          done(found[1]!)
        }
      })
    })
    const target = (await (await fetch(`http://127.0.0.1:${new URL(endpoint).port}/json/new?about:blank`, { method: 'PUT' })).json()) as { webSocketDebuggerUrl: string }
    const open = new WebSocket(target.webSocketDebuggerUrl)
    socket = open
    await new Promise((resolve, reject) => ((open.onopen = resolve), (open.onerror = () => reject(new Error('No connection to Chrome')))))
    let nextId = 0
    const waiting = new Map<number, (message: any) => void>()
    open.onmessage = ({ data }) => {
      const message = JSON.parse(String(data))
      if (message.id && waiting.has(message.id)) waiting.get(message.id)!(message)
    }
    const send: Send = (method, params = {}) =>
      new Promise((done, fail) => {
        const id = ++nextId
        const timer = setTimeout(() => (waiting.delete(id), fail(new Error(`Chrome did not answer ${method}`))), SEND_MS)
        waiting.set(id, (message) => (clearTimeout(timer), waiting.delete(id), done(message)))
        open.send(JSON.stringify({ id, method, params }))
      })
    await send('Runtime.enable')
    return await use(send)
  } finally {
    socket?.close()
    // Chrome writes its profile until it is gone, so the folder is removed only after it has exited. One that is gone already
    // is not waited for, and one that does not stop is killed outright.
    if (chrome.exitCode === null && chrome.signalCode === null && chrome.pid !== undefined) {
      chrome.kill()
      const force = setTimeout(() => chrome.kill('SIGKILL'), 5_000)
      await exited
      clearTimeout(force)
    }
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    } catch {
      // Left for the system to clear: a folder that cannot be removed never fails the test that used it.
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
