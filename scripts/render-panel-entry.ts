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

// The Quiet Leaf pages: flat shapes in the mockups' colours, drawn as the artboards' own pages (the panel's thumbnails and
// the drawing checklist draw them as they are, without their scripts).
const box = (l: number, tp: number, w: number, h: number, c: string, r = 0) => `<i style="position:absolute;left:${l}%;top:${tp}%;width:${w}%;height:${h}%;background:${c};border-radius:${r}px"></i>`;
const page = (body: string, bg = "#f3ede1") => `<!doctype html><html><head></head><body style="margin:0;background:${bg};height:100vh;position:relative;overflow:hidden">${body}</body></html>`;
const GREEN = "#2f4a37", INK = "#2b2b26";
const desktop = page(box(5, 5, 12, 3, GREEN, 1) + box(76, 4, 18, 5, GREEN, 3) + box(6, 16, 42, 6, INK, 1) + box(6, 24, 34, 6, INK, 1) + box(6, 33, 38, 2, "#8a857a", 1) + box(6, 40, 14, 5, GREEN, 3) + box(60, 12, 30, 30, "#9fbf9a", 999) + box(0, 52, 100, 26, GREEN) + box(8, 60, 26, 3, "#f3ede1", 1) + box(10, 84, 80, 8, "#fbf8f1", 3));
const pricing = page(box(30, 6, 40, 6, INK, 1) + box(36, 15, 28, 2, "#8a857a", 1) + box(8, 26, 26, 54, "#fbf8f1", 3) + box(37, 22, 26, 62, GREEN, 3) + box(66, 26, 26, 54, "#fbf8f1", 3));
const tablet = page(box(6, 2, 20, 2, GREEN, 1) + box(8, 8, 60, 3, INK, 1) + box(8, 13, 48, 3, INK, 1) + box(8, 40, 84, 7, "#fbf8f1", 3) + box(0, 63, 100, 14, GREEN) + box(8, 82, 84, 6, GREEN, 3));
const mobile = page(box(8, 4, 60, 4, INK, 1) + box(8, 14, 84, 14, "#9fbf9a", 6) + box(8, 40, 84, 9, "#fbf8f1", 3) + box(0, 70, 100, 18, GREEN));

// Each design's first artboard, as the panel's thumbnail draws it, and every artboard of the drawing design by id.
const covers: Record<string, { html: string; width: number }> = {
  "quiet-leaf": { html: desktop, width: 1280 },
  savor: { html: pricing, width: 1280 },
  plants: { html: tablet, width: 768 },
  emails: { html: mobile, width: 390 },
};
const boards: Record<string, string> = { home: desktop, pricing, tablet, mobile };

const min = 60_000;
const at = (minutesAgo: number) => Date.now() - minutesAgo * min;
const calm = (): DesignState => ({ state: "all", reasons: { unsent: 0, resolved: 0, changedArtboards: [], isNew: false }, lastOpenedAt: null });
const needs = (reasons: Partial<DesignState["reasons"]>): DesignState => ({ state: "needs-you", reasons: { unsent: 0, resolved: 0, changedArtboards: [], isNew: false, ...reasons }, lastOpenedAt: null });
const working = (): DesignState => ({ state: "working", reasons: { unsent: 0, resolved: 0, changedArtboards: [], isNew: true }, lastOpenedAt: null });
const design = (slug: string, title: string, boardCount: number, ago: number, state: DesignState = calm(), openComments = 0): HomeDesign => ({
  ws: "w1", workspaceName: "main", project: "tea-shop", slug, title, kind: "prototype", artboards: boardCount, openComments, updatedAt: at(ago), error: null, state,
});

// The drawing scene: Claude is drawing the Quiet Leaf landing page, artboard 4 of 5; three are done, one is in progress.
const drawing = scene.includes("drawing");
const designs = drawing
  ? [
      design("quiet-leaf", "Quiet Leaf landing page", 5, 0, working()),
      design("savor", "Savor", 3, 29, needs({ unsent: 1 }), 1),
      design("plants", "Plant catalogue", 16, 4),
      design("emails", "Quiet Leaf emails", 2, 38),
    ]
  : [
      design("quiet-leaf", "Quiet Leaf landing page", 4, 0.2, needs({ unsent: 1 }), 1),
      design("savor", "Savor", 3, 0.4, needs({ unsent: 1 }), 1),
      design("plants", "Plant catalogue", 16, 4),
      design("emails", "Quiet Leaf emails", 2, 4),
    ];
const drawingBoards = [
  { id: "home", title: "Desktop", state: "done", width: 1280, height: 1700 },
  { id: "pricing", title: "Desktop, pricing", state: "done", width: 1280, height: 1100 },
  { id: "tablet", title: "Tablet", state: "done", width: 768, height: 1500 },
  { id: "mobile", title: "Mobile", state: "active", width: 390, height: 1300 },
  { id: "footer", title: "Footer", state: "pending", width: 1280, height: 420 },
] as const;

const status = (): WorkspaceStatus => {
  const base = {
    ws: "w1", agent: { state: "none", agent: null, name: "", terminalId: null, since: null }, drawing: null,
    counts: { designs: designs.length, toSend: 2, needsYou: 2, working: 0 },
    banner: { kind: "facts", tone: "neutral", text: "", short: "fishbone Design", slug: null, round: null }, designs: designs.map((d) => ({ slug: d.slug, state: d.state })),
  };
  if (!drawing) return base as WorkspaceStatus;
  return {
    ...base,
    agent: { state: "working", agent: "claude", name: "Claude", terminalId: "t1", since: at(5) },
    run: { state: "working", agent: "claude", name: "Claude", terminalId: "t1", since: at(5) },
    drawing: { slug: "quiet-leaf", title: "Quiet Leaf landing page", mode: "creating", artboards: drawingBoards, position: 4, total: 5, comments: null },
    canStop: true,
    counts: { designs: designs.length, toSend: 1, needsYou: 1, working: 1 },
    banner: { kind: "drawing", tone: "live", text: "Claude is drawing Quiet Leaf landing page, artboard 4 of 5.", short: "Claude drawing 4/5", slug: "quiet-leaf", round: null },
  } as WorkspaceStatus;
};

// The scenes: "stale" reads fine once, then the worker stops answering; "menu" opens the settings menu; "new" the new-design card;
// "drawing" has Claude drawing a design (the banner, the Working card and the checklist).
let failing = false;
const listeners = new Map<string, (payload?: unknown) => void>();
(globalThis as unknown as Record<string, unknown>).orca = {
  storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
  settings: { get: async () => ({}), set: async () => {}, onDidChange: () => {} },
  plugin: {
    request: async (name: string, input: { slug?: string; artboardId?: string }) => {
      if (name === "dc.home") {
        if (failing) throw new Error("the worker is not answering");
        return { worker: "run-1", workspaces: [{ ws: "w1", name: "main", project: "tea-shop", status: status() }], designs };
      }
      if (name === "dc.ping") return { worker: "run-1" };
      if (name === "dc.focused") return { ws: "w1" };
      if (name === "dc.agents") return { rows: [{ terminalId: "t1", title: "Claude", agent: "claude", state: drawing ? "working" : "waiting", sessionId: "s1" }] };
      if (name === "dc.cover") {
        const cover = covers[input.slug ?? ""] ?? covers["quiet-leaf"]!;
        return { chunk: cover.html, offset: 0, total: 0, done: true, transfer: "cover", version: "v1", source: "", width: cover.width, height: null, error: null };
      }
      if (name === "dc.artboard") {
        const html = boards[input.artboardId ?? ""];
        // A board still in progress has no page yet: its preview stays the placeholder.
        return { chunk: html ?? "", offset: 0, total: 0, done: true, transfer: "board", version: "v1", source: "", error: html ? null : "not drawn yet" };
      }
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
// The thumbnails and previews load when they show: give them time to draw before the picture is taken.
await wait(1200);
// A scene can leave the panel or one of its lists scrolled; the picture starts at the top.
for (const node of document.querySelectorAll<HTMLElement>("*")) if (node.scrollTop) node.scrollTop = 0;
window.scrollTo(0, 0);
document.title = "ready";
