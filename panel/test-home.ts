// Test helper (not a test): loads panel/home.ts once into a happy-dom window over a fake `orca`.
// home.ts builds its page when it loads and a module loads once per process, so each test file gets
// one panel and drives it through `state` and `changed()`.
import { installDom, type TestDom, type WindowClass } from '../editor/test-dom.ts'

export const WORKSPACES = [
  { ws: 'w1', name: 'main', project: 'Shop' },
  { ws: 'w2', name: 'docs', project: 'Docs' },
]

export const design = (slug: string, title: string, openComments = 0) => ({
  ws: 'w1', workspaceName: 'main', project: 'Shop', slug, title, kind: 'prototype', artboards: 2, openComments, updatedAt: Date.now() - 3 * 3_600_000, error: null as string | null,
})

export interface HomeState {
  workspaces: typeof WORKSPACES
  designs: ReturnType<typeof design>[]
  storage: Map<string, unknown>
  /** Makes storage writes reject, as when the host has no storage. */
  storageFails: boolean
  /** The workspace the host has focused (what dc.focused answers), or null. */
  focused: string | null
  /** What `orca.settings.get()` answers: Orcanvas's settings that the person changed. */
  settings: Record<string, unknown>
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
  /** The settings written through `orca.settings.set`, in order. */
  settingWrites: Array<[string, unknown]>
  /** The person changed a setting in Orca Settings: it is applied and the panel is told. */
  setSetting(key: string, value: unknown): Promise<void>
  /** Delivers a host event (`orca.on`, e.g. workspace.changed) to the panel and waits for it to redraw. */
  emit(event: string): Promise<void>
}

export async function loadHome(WindowCtor: WindowClass, initial: Partial<HomeState> = {}): Promise<Home> {
  const dom = installDom(WindowCtor, { width: 320, height: 800 })
  const state: HomeState = { workspaces: WORKSPACES, designs: [], storage: new Map(), storageFails: false, focused: null, settings: {}, ...initial }
  const requests: Home['requests'] = []
  const writes: Home['writes'] = []
  const settingWrites: Home['settingWrites'] = []
  const settingListeners: Array<() => void> = []
  const listeners = new Map<string, () => void>()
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
        if (name === 'dc.home') return { workspaces: state.workspaces, designs: state.designs }
        if (name === 'dc.focused') return { ws: state.focused }
        if (name === 'dc.agents') return { rows: [] }
        return {}
      },
      on: (event: string, listener: () => void) => void listeners.set(event, listener),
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
    async changed() {
      listeners.get('dc.changed')!()
      await dom.settle(10)
    },
    async emit(event) {
      hostListeners.get(event)!()
      await dom.settle(10)
    },
  }
}
