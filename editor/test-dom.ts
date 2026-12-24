// Test helper (not a test): a happy-dom window installed as globals for one test, and a fake
// CanvasApi serving an in-memory design while it records what the UI asks of it.
import type { Window } from 'happy-dom'
import type { Comment, DesignKind } from '../shared/design.ts'
import type { CommentRounds, DesignState } from '../shared/inbox.ts'
import type { SnapshotView } from '../shared/protocol.ts'
import type { SnapshotInfo } from '../shared/snapshots.ts'
import type { Tweak } from '../shared/tweaks.ts'
import type { ArtboardView, DesignList, DesignView } from '../shared/views.ts'
import type { CanvasApi, CanvasHandle } from './canvas.ts'
import { mountCanvas } from './canvas.ts'
import { t } from './i18n.ts'
import type { ThemeColors } from './styles.ts'

// The plugin loader only lets *.test.ts files import happy-dom, so tests pass its Window class in.
export type WindowClass = new (options?: Record<string, unknown>) => Window

// What the code under test reads off `globalThis`. Set while a test runs, and put back afterwards.
const NAMES = [
  'window', 'document', 'navigator', 'HTMLElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'Element', 'Node',
  'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'MessageEvent', 'CustomEvent', 'Option', 'IntersectionObserver',
  'ResizeObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'File', 'Blob',
] as const
const g = globalThis as unknown as Record<string, unknown>

export interface TestDom {
  win: Window
  document: Document
  host: HTMLElement
  /** Lets timers, microtasks and the canvas's animation-frame work run. */
  settle(ms?: number): Promise<void>
  /** The stage becomes this size (every element reports it, as in the window) and the resize observers fire. */
  resize(width: number, height: number): void
  close(): void
}

class Observer {
  /** Every ResizeObserver the canvas made, so a test can say the stage changed size (see `TestDom.resize`). */
  static resizing: Observer[] = []
  constructor(readonly callback?: () => void) {
    Observer.resizing.push(this)
  }
  observe(_node?: Element) {}
  unobserve(_node?: Element) {}
  disconnect() {}
}

/** An IntersectionObserver that remembers what it watches, so a test can bring it all into view (see `intersectAll`). */
class Intersection extends Observer {
  static all: Intersection[] = []
  readonly targets = new Set<Element>()
  constructor(readonly onEntries?: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void) {
    super()
    Intersection.all.push(this)
  }
  override observe(node: Element) {
    this.targets.add(node)
  }
  override unobserve(node: Element) {
    this.targets.delete(node)
  }
  override disconnect() {
    this.targets.clear()
  }
}

/** Reports everything the page's IntersectionObservers watch as in view, as scrolling it into the window would. */
export function intersectAll(): void {
  for (const observer of Intersection.all) observer.onEntries?.([...observer.targets].map((target) => ({ target, isIntersecting: true })))
}

/** Installs a fresh window as globals. Call `close()` (in `afterEach`) to tear it down. */
export function installDom(WindowCtor: WindowClass, sizeIn = { width: 1200, height: 800 }): TestDom {
  const size = { ...sizeIn }
  Observer.resizing = []
  Intersection.all = []
  const win = new WindowCtor({ width: size.width, height: size.height, settings: { disableIframePageLoading: true, disableJavaScriptEvaluation: true } })
  const w = win as unknown as Record<string, unknown>
  // happy-dom has no layout: every element reports the window's size, so the canvas has room to lay boards out.
  for (const prop of ['clientWidth', 'offsetWidth']) Object.defineProperty(win.HTMLElement.prototype, prop, { configurable: true, get: () => size.width })
  for (const prop of ['clientHeight', 'offsetHeight']) Object.defineProperty(win.HTMLElement.prototype, prop, { configurable: true, get: () => size.height })
  w.ResizeObserver = Observer
  w.IntersectionObserver = Intersection
  // happy-dom has no Option constructor; this returns the same kind of element.
  w.Option = function (text = '', value = '', _default = false, selected = false) {
    const option = win.document.createElement('option')
    option.text = text
    option.value = value
    option.selected = selected
    return option
  }
  const saved = Object.fromEntries(NAMES.map((name) => [name, g[name]]))
  const hadNavigator = Object.getOwnPropertyDescriptor(g, 'navigator')
  for (const name of NAMES) {
    if (name === 'navigator') continue
    const value = w[name]
    g[name] = typeof value === 'function' && !/^[A-Z]/.test(name) ? (value as (...args: unknown[]) => unknown).bind(win) : value
  }
  const host = win.document.createElement('div')
  win.document.body.append(host)
  return {
    win,
    document: win.document as unknown as Document,
    host: host as unknown as HTMLElement,
    resize(width, height) {
      size.width = width
      size.height = height
      for (const observer of Observer.resizing) observer.callback?.()
    },
    settle: (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms)).then(() => new Promise((resolve) => setTimeout(resolve, 30))),
    close() {
      win.close()
      for (const name of NAMES) {
        if (name === 'navigator') continue
        if (saved[name] === undefined) delete g[name]
        else g[name] = saved[name]
      }
      if (hadNavigator === undefined) delete g.navigator
    },
  }
}

// ---- A fake design and API -----------------------------------------------------------------

export const THEME: ThemeColors = {
  surface0: '#fff', surface1: '#f7f7f7', surface2: '#eee', border: '#ddd', foreground: '#111', foregroundMuted: '#666',
  accent: '#2563eb', accentForeground: '#fff', statusSuccess: '#30a46c', statusWarning: '#e2a336', statusInfo: '#3b82f6', statusDanger: '#dc2626',
}

export const TWEAKS: Tweak[] = [
  { id: 'accent', label: 'Accent color', var: '--accent', type: 'color', default: '#2563eb' },
  { id: 'radius', label: 'Corner radius', var: '--radius', type: 'range', min: 0, max: 32, step: 1, unit: 'px', default: 8 },
  { id: 'badge', label: 'Show badge', var: '--badge', type: 'toggle', on: 'block', off: 'none', default: true },
]

export function makeComment(n: number, status: Comment['status'], body: string, artboardId = 'home'): Comment {
  return {
    id: `c-test${n}`,
    number: n,
    body,
    status,
    createdAt: 1_700_000_000_000 + n,
    anchor: { artboardId, dcId: `el-${n}`, path: `body > h1:nth-of-type(${n})`, tag: 'h1', text: 'Welcome', html: '<h1>Welcome</h1>', rect: { x: 20, y: 30, width: 200, height: 40 } },
  }
}

/** A 1 × 1 PNG, what the fake worker answers for any comment image. */
export const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

export interface FakeState {
  slug: string
  title: string
  kind: DesignKind
  artboards: ArtboardView[]
  comments: Comment[]
  tweaks: Tweak[]
  tweakValues: Record<string, string | number | boolean>
  /** Set to put the design in an error state: its manifest is unreadable. */
  error: string | null
  /** Whether Orca offers its native agent picker (the Send button then asks for the agent first). */
  nativePicker: boolean
  designs: DesignList['designs']
  version: number
  /** What `opened` answers (the state just before the design was opened); nothing changed when not set. */
  openedState?: DesignState['reasons']
  /** What `rounds` answers; without it the request fails, as where the worker cannot say. */
  rounds?: CommentRounds
  /** `rounds` waits for this before answering. */
  roundsHold?: Promise<void>
  /** What `snapshots` answers (the pages kept before each request); without it the request is not there, as on an older worker. */
  snapshots?: SnapshotInfo[]
  /** What `lookBefore` answers for any snapshot: the design as it was. */
  before?: SnapshotView
}

export interface Call {
  name: string
  args: unknown[]
}

export interface Fake {
  api: CanvasApi
  state: FakeState
  calls: Call[]
  /** The recorded calls to one method. */
  called(name: string): Call[]
  /** Makes the next call to `name` reject with this error. */
  failNext(name: string, error: Error): void
  /** Makes calls to `name` wait until the returned function is called. */
  hold(name: string): () => void
}

const board = (id: string, title: string, html: string, extra: Partial<ArtboardView> = {}): ArtboardView => ({
  id, title, file: `${id}.html`, width: 800, height: 600, html, error: null, version: `v-${id}`, source: `s-${id}`, ...extra,
})

export function makeFake(overrides: Partial<FakeState> = {}): Fake {
  const state: FakeState = {
    slug: 'landing',
    title: 'Landing page',
    kind: 'prototype',
    artboards: [
      board('home', 'Home', '<h1 data-dc-id="title">Welcome</h1><button>Start</button>'),
      board('pricing', 'Pricing', '<h1>Pricing</h1><p>Simple plans.</p>'),
    ],
    comments: [makeComment(1, 'pending', 'Make the title bigger'), makeComment(2, 'sent', 'Use the brand color'), makeComment(3, 'resolved', 'Fix the typo')],
    tweaks: TWEAKS,
    tweakValues: {},
    error: null,
    nativePicker: false,
    designs: [],
    version: 1,
    ...overrides,
  }
  const calls: Call[] = []
  const kept_: Array<{ artboards: ArtboardView[]; comments: Comment[] }> = []
  const failures = new Map<string, Error>()
  const holds = new Map<string, Promise<void>>()
  const record = async (name: string, ...args: unknown[]) => {
    calls.push({ name, args })
    const held = holds.get(name)
    if (held) await held
    const failure = failures.get(name)
    if (failure) {
      failures.delete(name)
      throw failure
    }
  }
  const summaries = () =>
    state.designs.length
      ? state.designs
      : [{ slug: state.slug, title: state.title, kind: state.kind, artboards: state.artboards.length, openComments: state.comments.filter((c) => c.status !== 'resolved').length, error: state.error }]
  const view = (): DesignView => ({
    slug: state.slug,
    manifest: state.error
      ? null
      : { version: 1, title: state.title, kind: state.kind, artboards: state.artboards.map(({ id, title, file, width, height, group }) => ({ id, title, file, width, ...(height ? { height } : {}), ...(group ? { group } : {}) })), tweaks: state.tweaks },
    error: state.error,
    artboards: state.error ? [] : state.artboards,
    comments: state.comments,
    tweakValues: state.tweakValues,
    version: `d${state.version}`,
  })
  const never = (name: string) => async () => {
    await record(name)
    throw new Error(`${name} is not faked`)
  }
  const api: CanvasApi = {
    listDesigns: async () => (await record('listDesigns'), { initialized: true, designs: summaries(), version: `l${state.version}` }),
    getDesign: async (slug) => (await record('getDesign', slug), view()),
    getDesignVersion: async (slug) => (await record('getDesignVersion', slug), `d${state.version}`),
    addComment: async (slug, body, anchor, images = []) => {
      await record('addComment', slug, body, anchor, images)
      const id = `c-new${state.comments.length + 1}`
      const comment: Comment = { ...makeComment(state.comments.length + 1, 'pending', body), id, anchor, ...(images.length ? { images: images.map((_, index) => `${id}-${index + 1}.png`) } : {}) }
      state.comments = [...state.comments, comment]
      return comment
    },
    updateComment: async (slug, id, patch) => {
      await record('updateComment', slug, id, patch)
      const found = state.comments.find((c) => c.id === id)!
      const { addImages = [], removeImages = [], ...rest } = patch
      const images = [...(found.images ?? []).filter((name) => !removeImages.includes(name)), ...addImages.map((_, index) => `${id}-${9 - index}.png`)]
      const next = { ...found, ...rest, ...(images.length ? { images } : {}) }
      if (!images.length) delete next.images
      state.comments = state.comments.map((c) => (c.id === id ? next : c))
      return next
    },
    commentImage: async (slug, image) => {
      await record('commentImage', slug, image)
      return { type: 'image/png', base64: PIXEL }
    },
    reopenComment: async (slug, id, reply) => {
      await record('reopenComment', slug, id, reply)
      const found = state.comments.find((c) => c.id === id)!
      const { resolution, resolvedAt: _r, sentAt: _s, ...rest } = found
      const thread = [...(found.thread ?? []), ...(resolution ? [{ by: 'agent' as const, text: resolution, at: 1 }] : []), ...(reply ? [{ by: 'you' as const, text: reply, at: 2 }] : [])]
      const next: Comment = { ...rest, status: 'pending', ...(thread.length ? { thread } : {}) }
      state.comments = state.comments.map((c) => (c.id === id ? next : c))
      return next
    },
    deleteComment: async (slug, id) => {
      await record('deleteComment', slug, id)
      state.comments = state.comments.filter((c) => c.id !== id)
    },
    markSent: async (slug, ids) => record('markSent', slug, ids),
    opened: async (slug) => {
      await record('opened', slug)
      const reasons = state.openedState ?? { unsent: 0, resolved: 0, changedArtboards: [], isNew: false }
      return { state: 'needs-you', reasons, lastOpenedAt: null }
    },
    rounds: async (slug) => {
      await record('rounds', slug)
      if (state.roundsHold) await state.roundsHold
      if (!state.rounds) throw new Error('rounds are not faked')
      return state.rounds
    },
    ...(state.snapshots
      ? {
          snapshots: async (slug: string) => (await record('snapshots', slug), state.snapshots!),
          lookBefore: async (slug: string, snapshot: string) => {
            await record('lookBefore', slug, snapshot)
            if (!state.before) throw new Error('lookBefore is not faked')
            return state.before
          },
          restoreSnapshot: async (slug: string, snapshot: string) => (await record('restoreSnapshot', slug, snapshot), { restored: 1, before: 'before-restoring' }),
        }
      : {}),
    moveElement: async (...args) => (await record('moveElement', ...args), { source: 's', version: 'v' }),
    editText: async (...args) => (await record('editText', ...args), { source: 's', version: 'v' }),
    saveTweaks: async (slug, values) => {
      await record('saveTweaks', slug, values)
      return { values, versions: {} }
    },
    moveArtboard: async (...args) => record('moveArtboard', ...args),
    resizeArtboard: async (slug, artboardId, width) => {
      await record('resizeArtboard', slug, artboardId, width)
      state.artboards = state.artboards.map((a) => (a.id === artboardId ? { ...a, width } : a))
    },
    // The whole request is the last argument, for what a test needs beyond the first five (facts, the variants choice).
    sendToAgent: async (request, onConfirm) => (onConfirm?.(), record('sendToAgent', request.text, request.kind, request.summary, request.terminalId, request.slug, request)),
    keepArtboard: async (slug, artboardId) => {
      await record('keepArtboard', slug, artboardId)
      const kept = state.artboards.find((a) => a.id === artboardId)!
      const gone = state.artboards.filter((a) => a.id !== artboardId && a.group && a.group === kept.group)
      const ids = new Set(gone.map((a) => a.id))
      const goneComments = state.comments.filter((c) => ids.has(c.anchor.artboardId))
      kept_.push({ artboards: state.artboards, comments: state.comments })
      state.artboards = state.artboards.filter((a) => !ids.has(a.id)).map((a) => (a.id === artboardId ? { ...a, group: undefined } : a))
      state.comments = state.comments.filter((c) => !ids.has(c.anchor.artboardId))
      state.version += 1
      return { undoId: `20260101-00000${kept_.length}`, removedArtboards: gone.length, removedComments: goneComments.length }
    },
    undoKeep: async (slug, undoId) => {
      await record('undoKeep', slug, undoId)
      const before = kept_.pop()
      if (before) {
        state.artboards = before.artboards
        state.comments = before.comments
      }
      state.version += 1
    },
    sendAgents: async () => ({
      rows: [
        { terminalId: 't1', title: 'Claude', agent: 'claude', state: 'waiting', sessionId: 's1' },
        { terminalId: 't2', title: 'Reviewer', agent: 'claude', state: 'working', sessionId: 's2' },
      ],
      preferred: null,
      nativePicker: state.nativePicker,
    }),
    startDesign: async (brief, kind, source) => record('startDesign', brief, kind, source),
    sendTarget: async () => 'New Claude in Playground',
    openManifest: async (slug) => record('openManifest', slug),
    renameDesign: async (...args) => record('renameDesign', ...args),
    deleteDesign: async (slug) => (await record('deleteDesign', slug), '.trash/x'),
    exportDesign: never('exportDesign') as CanvasApi['exportDesign'],
    exportDesignHtml: async (slug) => (await record('exportDesignHtml', slug), { fileName: `${state.title}.html`, html: '<!DOCTYPE html><title>x</title>' }),
    saveFile: async (fileName, bytes, mimeType) => void (await record('saveFile', fileName, bytes, mimeType)),
    importDesign: never('importDesign') as CanvasApi['importDesign'],
    pickZip: async () => (await record('pickZip'), null),
  }
  return {
    api,
    state,
    calls,
    called: (name) => calls.filter((c) => c.name === name),
    failNext: (name, error) => void failures.set(name, error),
    hold(name) {
      let release!: () => void
      holds.set(name, new Promise<void>((resolve) => (release = () => (holds.delete(name), resolve()))))
      return release
    },
  }
}

export interface Mounted {
  dom: TestDom
  fake: Fake
  handle: CanvasHandle
  root: HTMLElement
  notices: Array<[string, string]>
  /** The slugs the canvas reported through onSlugChange. */
  slugs: Array<string | null>
  $(selector: string): HTMLElement | null
  $$(selector: string): HTMLElement[]
  /** The toolbar or panel button with this accessible name (aria-label or its text). */
  byName(name: string): HTMLButtonElement
  settle(ms?: number): Promise<void>
}

/** Mounts the real canvas in a fresh DOM over a fake API and waits for the first load. */
export async function mountFake(WindowCtor: WindowClass, overrides: Partial<FakeState> = {}, options: { width?: number; height?: number; pinColor?: string; initialSide?: boolean | null; onSideChange?: (open: boolean) => void; startKind?: 'wireframe' | 'prototype' | 'other'; defaultAgent?: 'claude' | 'codex' | 'ask'; fitSettleMs?: number } = {}): Promise<Mounted> {
  const dom = installDom(WindowCtor, { width: options.width ?? 1200, height: options.height ?? 800 })
  const fake = makeFake(overrides)
  const slugs: Array<string | null> = []
  const notices: Array<[string, string]> = []
  const handle = mountCanvas({
    host: dom.host, t, api: fake.api, theme: THEME, initialSlug: null, onSlugChange: (slug) => void slugs.push(slug),
    initialSide: options.initialSide ?? null, ...(options.onSideChange ? { onSideChange: options.onSideChange } : {}),
    notify: (title, body) => void notices.push([title, body]), pollMs: 3_600_000,
    ...(options.startKind ? { startKind: options.startKind } : {}),
    ...(options.pinColor ? { pinColor: options.pinColor } : {}),
    ...(options.defaultAgent ? { defaultAgent: options.defaultAgent } : {}),
    ...(options.fitSettleMs ? { fitSettleMs: options.fitSettleMs } : {}),
  })
  await dom.settle(20)
  const root = dom.host.querySelector('.dc-root') as HTMLElement
  const $$ = (selector: string) => [...root.querySelectorAll(selector)] as HTMLElement[]
  return {
    dom, fake, handle, root, notices, slugs,
    $: (selector) => root.querySelector(selector) as HTMLElement | null,
    $$,
    byName(name) {
      // A tab's count ("Tweaks3") is not part of the name the tests use.
      const hit = $$('button').find((b) => b.getAttribute('aria-label') === name || b.textContent?.trim() === name || b.dataset.tip === name || b.querySelector('.dc-tab-n')?.previousSibling?.textContent === name)
      if (!hit) throw new Error(`No button named "${name}"`)
      return hit as HTMLButtonElement
    },
    settle: dom.settle,
  }
}

/** Closes what mountFake opened. */
export function unmount(m: Mounted | undefined): void {
  if (!m) return
  m.handle.destroy()
  m.dom.close()
}

/** A keydown on `target`, bubbling like a real key press. */
export function press(m: { dom: TestDom }, target: Element, key: string, init: Record<string, unknown> = {}): void {
  target.dispatchEvent(new m.dom.win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }) as unknown as Event)
}

/** A message from an artboard's page, as its runtime posts it (see shared/runtime-protocol.ts). */
export function fromPage(m: Mounted, boardId: string, message: Record<string, unknown>): void {
  const frame = m.$(`[data-board="${boardId}"] iframe`) as HTMLIFrameElement | null
  if (!frame) throw new Error(`Board ${boardId} has no frame`)
  // The runtime signs each message with the token the canvas put in the page it set.
  const token = /var TOKEN = "([A-Za-z0-9]*)"/.exec(frame.srcdoc)?.[1] ?? ''
  const send = (data: Record<string, unknown>) =>
    m.dom.win.dispatchEvent(new m.dom.win.MessageEvent('message', { data: { mark: 'design-canvas/1', token, ...data }, source: frame.contentWindow as never }))
  send(message)
  // A page that is ready has loaded too: its window's load follows it.
  if (message.type === 'ready') send({ type: 'loaded' })
}

/** Sets a text field's value and fires `input`, like typing. */
export function type(m: { dom: TestDom }, field: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  field.value = value
  field.dispatchEvent(new m.dom.win.Event('input', { bubbles: true }) as unknown as Event)
}
