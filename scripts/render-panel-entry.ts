// A browser render of the real panel (panel/home.ts) over a fake `orca`, for looking at it at a width, theme and state
// (scripts/render-panel.mjs bundles this and screenshots it in headless Chrome). Not shipped.
import type { DesignState, HomeDesign, WorkspaceStatus } from "../shared/protocol";

// Orca 1.4.287's default light theme, and the owner's coloured dark theme (see panel/contrast.test.ts).
const PALETTES = {
  light: { bg: "#ffffff", card: "#ffffff", muted: "#f5f5f5", fg: "#0a0a0a", mutedFg: "#696969", border: "#e5e5e5", primary: "#171717", primaryFg: "#fafafa", ring: "#a1a1a1", destructive: "#e40014" },
  dark: { bg: "#282a36", card: "#343746", muted: "#343746", fg: "#f8f8f2", mutedFg: "#a9abc0", border: "#44475a", primary: "#bd93f9", primaryFg: "#282a36", ring: "#6272a4", destructive: "#e5484d" },
  // The dark theme with tokens that are not fully opaque, as a see-through menu needs to be checked against.
  glass: { bg: "rgba(40, 42, 54, .94)", card: "rgba(52, 55, 70, .94)", muted: "rgba(52, 55, 70, .94)", fg: "#f8f8f2", mutedFg: "#a9abc0", border: "#44475a", primary: "#bd93f9", primaryFg: "#282a36", ring: "#6272a4", destructive: "#e5484d" },
} as const;
const params = new URLSearchParams(location.hash.slice(1));
const theme = (params.get("theme") ?? "dark") as keyof typeof PALETTES;
const scene = params.get("scene") ?? "idle";
const p = PALETTES[theme];
const rootStyle = document.documentElement.style;
for (const [name, value] of Object.entries({
  "--orca-background": p.bg, "--orca-card": p.card, "--orca-muted": p.muted, "--orca-foreground": p.fg, "--orca-muted-foreground": p.mutedFg,
  "--orca-border": p.border, "--orca-primary": p.primary, "--orca-primary-foreground": p.primaryFg, "--orca-ring": p.ring, "--orca-destructive": p.destructive,
})) rootStyle.setProperty(name, value);
if (theme === "dark" || theme === "glass") document.documentElement.classList.add("dark");
document.documentElement.style.background = p.bg;

const min = 60_000;
const at = (minutesAgo: number) => Date.now() - minutesAgo * min;
const calm = (): DesignState => ({ state: "all", reasons: { unsent: 0, resolved: 0, changedArtboards: [], isNew: false }, lastOpenedAt: null });
const needs = (reasons: Partial<DesignState["reasons"]>): DesignState => ({ state: "needs-you", reasons: { unsent: 0, resolved: 0, changedArtboards: [], isNew: false, ...reasons }, lastOpenedAt: null });
const design = (slug: string, title: string, boards: number, ago: number, state: DesignState = calm(), openComments = 0): HomeDesign => ({
  ws: "w1", workspaceName: "main", project: "tea-shop", slug, title, kind: "prototype", artboards: boards, openComments, updatedAt: at(ago), error: null, state,
});
const designs = [
  design("quiet-leaf", "Quiet Leaf landing page", 4, 0.2, needs({ unsent: 1 }), 1),
  design("savor", "Savor", 3, 0.4, needs({ unsent: 1 }), 1),
  design("plants", "Plant catalogue", 16, 4),
  design("emails", "Quiet Leaf emails", 2, 4),
];
const status = (): WorkspaceStatus => ({
  ws: "w1", agent: { state: "none", agent: null, name: "", terminalId: null, since: null }, drawing: null,
  counts: { designs: designs.length, toSend: 2, needsYou: 2, working: 0 },
  banner: { kind: "facts", tone: "neutral", text: "", short: "fishbone Design", slug: null, round: null }, designs: designs.map((d) => ({ slug: d.slug, state: d.state })),
} as WorkspaceStatus);

// The scenes: "stale" reads fine once, then the worker stops answering; "menu" opens the settings menu; "composer" the new-design card.
let failing = false;
const listeners = new Map<string, (payload?: unknown) => void>();
const page = (bg: string) => `<!doctype html><html><head></head><body style="margin:0;background:${bg};height:100vh"><div style="margin:12% 8%;height:20%;background:#2f4a37"></div><div style="margin:8%;height:30%;background:#9fbf9a"></div></body></html>`;
(globalThis as unknown as Record<string, unknown>).orca = {
  storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  settings: { get: async () => ({}), set: async () => {}, onDidChange: () => {} },
  plugin: {
    request: async (name: string, input: { artboardId?: string }) => {
      if (name === "dc.home") {
        if (failing) throw new Error("the worker is not answering");
        return { worker: "run-1", workspaces: [{ ws: "w1", name: "main", project: "tea-shop", status: status() }], designs };
      }
      if (name === "dc.ping") return { worker: "run-1" };
      if (name === "dc.focused") return { ws: "w1" };
      if (name === "dc.agents") return { rows: [{ terminalId: "t1", title: "Claude", agent: "claude", state: "waiting", sessionId: "s1" }] };
      if (name === "dc.cover") return { chunk: page("#f3ede1"), offset: 0, total: 0, done: true, version: "v1", source: "", width: 1280, error: null };
      return {};
    },
    on: (event: string, listener: (payload?: unknown) => void) => void listeners.set(event, listener),
  },
  on: () => {},
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
await import("../panel/home");
await wait(500);
for (const step of scene.split("+")) {
  if (step === "menu") (document.querySelector(".ctl .ib:last-child, .ctl button:last-child") as HTMLElement | null)?.click();
  else if (step === "new") (document.querySelector(".btn.new") as HTMLElement | null)?.click();
  else if (step === "stale") {
    failing = true;
    listeners.get("dc.changed")?.();
    await wait(700);
  }
  await wait(300);
}
document.title = "ready";
