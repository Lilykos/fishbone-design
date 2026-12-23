// Test helper (not a test): loads panel/home.ts once into a happy-dom window over a fake `orca`.
// home.ts builds its page when it loads and a module loads once per process, so each test file gets
// one panel and drives it through `state` and `changed()`.
import { installDom, type TestDom, type WindowClass } from '../editor/test-dom.ts'
import type { AgentRow, AgentState, DesignState, DrawingProgress, HomeDesign, HomeWorkspace, WorkspaceStatus } from '../shared/protocol.ts'

/** The cover page every design has here (dc.cover). */
export const COVER = '<!doctype html><html><head><title>Cover</title></head><body><script>parent.postMessage("ran", "*")</script><h1>Cover</h1></body></html>'

/** A design nothing is waiting on. */
export const calm = (): DesignState => ({ state: 'all', reasons: { unsent: 0, resolved: 0, changedArtboards: [], isNew: false }, lastOpenedAt: null })
/** A design in Needs you (or, with `working`, in Working). */
export const stateOf = (reasons: Partial<DesignState['reasons']>, working = false): DesignState => {
  const full = { unsent: 0, resolved: 0, changedArtboards: [] as string[], isNew: false, ...reasons }
  const waiting = full.unsent > 0 || full.resolved > 0 || full.changedArtboards.length > 0
  return { state: working ? 'working' : waiting ? 'needs-you' : 'all', reasons: full, lastOpenedAt: null }
}

/** What dc.status says for a workspace, idle by default. `designs` are that workspace's, for the counts and the facts line. */
export function statusFor(ws: string, designs: readonly HomeDesign[] = [], over: Partial<WorkspaceStatus> & { agentState?: AgentState; drawing?: DrawingProgress | null } = {}): WorkspaceStatus {
  const mine = designs.filter((d) => d.ws === ws)
  const toSend = mine.reduce((n, d) => n + d.state.reasons.unsent, 0)
  const state = over.agentState ?? 'idle'
  const agent = over.agent ?? { state, agent: state === 'none' ? null : 'claude', name: state === 'none' ? '' : 'Claude', terminalId: state === 'none' ? null : 'term-1', since: null }
  const facts = [`${mine.length} design${mine.length === 1 ? '' : 's'}`, ...(toSend ? [`${toSend} to send`] : []), state === 'none' ? 'No agent running' : `Claude ${state === 'done' ? 'finished' : 'idle'}`].join(' · ')
  return {
    ws,
    agent,
    drawing: over.drawing ?? null,
    ...(over.canStop === undefined ? {} : { canStop: over.canStop }),
    counts: { designs: mine.length, toSend, needsYou: mine.filter((d) => d.state.state === 'needs-you').length, working: mine.filter((d) => d.state.state === 'working').length },
    banner: over.banner ?? { kind: 'facts', tone: 'neutral', text: facts, short: 'fishbone Design', slug: null, round: null },
    designs: mine.map((d) => ({ slug: d.slug, state: d.state })),
  }
}

export const WORKSPACES: Omit<HomeWorkspace, 'status'>[] = [
  { ws: 'w1', name: 'main', project: 'Shop' },
  { ws: 'w2', name: 'docs', project: 'Docs' },
]

export const design = (slug: string, title: string, openComments = 0, state: DesignState = calm()): HomeDesign => ({
  ws: 'w1', workspaceName: 'main', project: 'Shop', slug, title, kind: 'prototype', artboards: 2, openComments, updatedAt: Date.now() - 3 * 3_600_000, error: null as string | null, state,
})

export interface HomeState {
  workspaces: Omit<HomeWorkspace, 'status'>[]
  designs: HomeDesign[]
  /** What dc.status answers for a workspace, when a test wants something other than idle. */
  statuses: Record<string, WorkspaceStatus>
  storage: Map<string, unknown>
  /** Makes storage writes reject, as when the host has no storage. */
  storageFails: boolean
  /** The workspace the host has focused (what dc.focused answers), or null. */
  focused: string | null
  /** Requests that fail (by name), as when the worker can't do them. */
  failing: string[]
  /** What `orca.settings.get()` answers: fishbone Design's settings that the person changed. */
  settings: Record<string, unknown>
  /** The agents dc.agents lists. */
  agents: AgentRow[]
  /** What dc.stop answers: whether Orca interrupted the agent. */
  stopped: boolean
  /** dc.stop: Orca would not bring the agent's workspace to the front; the name to show, or '' when unknown. */
  blocked?: string
  /** What dc.import.commit answers, when a test wants a design to come back from an import. */
  imported?: { slug: string; title: string; kept: string[]; droppedImages?: number }
  /** Which worker run answers dc.home and dc.ping; change it to look like a restart. */
  worker?: string
}

export interface Home {
  dom: TestDom
  state: HomeState
  requests: Array<{ name: string; input: any }>
  /** The storage writes that went through, in order. */
  writes: Array<[string, unknown]>
  $(selector: string): HTMLElement | null
  $$(selector: string): HTMLElement[]
  /** Tells the panel the designs changed (the worker's dc.changed) and waits for it to redraw. */
  changed(): Promise<void>
  /** Fires the worker's dc.changed without waiting, for tests of the panel's debounce. */
  ping(): void
  /** The worker pushes a workspace's status (dc.status) and the panel redraws. */
  pushStatus(status: WorkspaceStatus): Promise<void>
  /** The worker says a design's state changed (dc.state). */
  pushState(ws: string, slug: string, state: DesignState): Promise<void>
  /** Delivers any push of the worker (`orca.plugin.on`) and waits for the panel to settle. */
  post(event: string, payload?: unknown): Promise<void>
  /** The settings written through `orca.settings.set`, in order. */
  settingWrites: Array<[string, unknown]>
  /** The person changed a setting in Orca Settings: it is applied and the panel is told. */
  setSetting(key: string, value: unknown): Promise<void>
  /** Delivers a host event (`orca.on`, e.g. workspace.changed) to the panel and waits for it to redraw. */
  emit(event: string): Promise<void>
}

export async function loadHome(WindowCtor: WindowClass, initial: Partial<HomeState> = {}): Promise<Home> {
  const dom = installDom(WindowCtor, { width: 320, height: 800 })
  const state: HomeState = { workspaces: WORKSPACES, designs: [], statuses: {}, failing: [], storage: new Map(), storageFails: false, focused: null, settings: {}, agents: [], stopped: true, ...initial }
  const requests: Home['requests'] = []
  const writes: Home['writes'] = []
  const settingWrites: Home['settingWrites'] = []
  const settingListeners: Array<() => void> = []
  const listeners = new Map<string, (payload?: unknown) => void>()
  const hostListeners = new Map<string, () => void>()
  ;(globalThis as unknown as Record<string, unknown>).orca = {
    storage: {
      get: async (key: string) => state.storage.get(key),
      set: async (key: string, value: unknown) => {
        if (state.storageFails) throw new Error('no storage')
        writes.push([key, value])
        state.storage.set(key, value)
      },
      delete: async (key: string) => void state.storage.delete(key),
    },
    settings: {
      get: async () => ({ ...state.settings }),
      set: async (key: string, value: unknown) => {
        settingWrites.push([key, value])
        state.settings[key] = value
      },
      onDidChange: (listener: () => void) => void settingListeners.push(listener),
    },
    plugin: {
      request: async (name: string, input: unknown) => {
        requests.push({ name, input })
        if (state.failing.includes(name)) throw new Error('the worker said no')
        if (name === 'dc.ping') return { worker: state.worker ?? 'run-1' }
        if (name === 'dc.home') return { worker: state.worker ?? 'run-1', workspaces: state.workspaces.map((w) => ({ ...w, status: state.statuses[w.ws] ?? statusFor(w.ws, state.designs) })), designs: state.designs }
        if (name === 'dc.focused') return { ws: state.focused }
        if (name === 'dc.agents') return { rows: state.agents }
        // An artboard's page: one chunk, its own id as the markup, so a test can tell the pages apart.
        if (name === 'dc.artboard') return { chunk: `<!doctype html><html><head></head><body><p>${(input as { artboardId: string }).artboardId}</p></body></html>`, offset: 0, total: 0, done: true, version: 'v1', source: '', error: null }
        // A design's cover: a page with a script of its own, so a test can tell whether a thumbnail would run it.
        if (name === 'dc.cover') return { chunk: COVER, offset: 0, total: 0, done: true, version: 'v1', width: 800, height: 600, error: null }
        // A picture goes in parts and comes back as the name the worker chose.
        if (name === 'dc.image.begin') return { id: 'up-1' }
        if (name === 'dc.image.commit') return { image: '1766484000000-0123456789ab.png', bytes: 1 }
        if (name === 'dc.import.commit' && state.imported) return state.imported
        if (name === 'dc.stop') return state.blocked === undefined ? { stopped: state.stopped } : { stopped: false, blocked: true, workspace: state.blocked || null }
        return {}
      },
      on: (event: string, listener: (payload?: unknown) => void) => void listeners.set(event, listener),
    },
    on: (event: string, listener: () => void) => void hostListeners.set(event, listener),
  }
  await import('./home.ts')
  await dom.settle(10)
  return {
    dom,
    state,
    requests,
    writes,
    settingWrites,
    async setSetting(key, value) {
      state.settings[key] = value
      settingListeners.forEach((listener) => listener())
      await dom.settle(10)
    },
    $: (selector) => dom.document.querySelector(selector) as HTMLElement | null,
    $$: (selector) => [...dom.document.querySelectorAll(selector)] as HTMLElement[],
    // The panel waits 300 ms after the last change before it reads the designs again.
    async changed() {
      listeners.get('dc.changed')!()
      await dom.settle(340)
    },
    ping() {
      listeners.get('dc.changed')!()
    },
    async pushStatus(status) {
      listeners.get('dc.status')!({ ws: status.ws, status })
      await dom.settle(10)
    },
    async post(event, payload) {
      listeners.get(event)!(payload)
      await dom.settle(10)
    },
    async pushState(ws, slug, designState) {
      listeners.get('dc.state')!({ ws, slug, state: designState })
      await dom.settle(10)
    },
    async emit(event) {
      hostListeners.get(event)!()
      await dom.settle(10)
    },
  }
}
