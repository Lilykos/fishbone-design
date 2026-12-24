// A browser render of the real canvas over a fake design, for looking at the family look (scripts/render-canvas.mjs bundles
// this and screenshots it in headless Chrome). Not shipped: the plugin's editor entry is editor/main.ts.
import { mountCanvas } from "../editor/canvas";
import { t } from "../editor/i18n";
import { cancelled } from "../editor/api";
import { openSendSheet } from "../editor/send-sheet";
import { makeFake, makeComment } from "../editor/test-dom";
import type { ThemeColors } from "../editor/styles";
import { desktop, mobile, pricing, tablet } from "./quiet-leaf-pages";

// Orca 1.4.287's default light theme, and the owner's coloured dark theme (see panel/contrast.test.ts).
const PALETTES = {
  light: { bg: "#ffffff", card: "#ffffff", muted: "#f5f5f5", fg: "#0a0a0a", mutedFg: "#696969", border: "#e5e5e5", primary: "#171717", primaryFg: "#fafafa", ring: "#a1a1a1", destructive: "#e40014" },
  dark: { bg: "#282a36", card: "#343746", muted: "#343746", fg: "#f8f8f2", mutedFg: "#a9abc0", border: "#44475a", primary: "#bd93f9", primaryFg: "#282a36", ring: "#6272a4", destructive: "#e5484d" },
} as const;

const params = new URLSearchParams(location.hash.slice(1));
const theme = (params.get("theme") ?? "dark") as keyof typeof PALETTES;
const scene = params.get("scene") ?? "wide";
const p = PALETTES[theme];
const rootStyle = document.documentElement.style;
for (const [name, value] of Object.entries({
  "--orca-background": p.bg, "--orca-card": p.card, "--orca-muted": p.muted, "--orca-foreground": p.fg, "--orca-muted-foreground": p.mutedFg,
  "--orca-border": p.border, "--orca-primary": p.primary, "--orca-primary-foreground": p.primaryFg, "--orca-ring": p.ring, "--orca-destructive": p.destructive,
})) rootStyle.setProperty(name, value);
if (theme === "dark") document.documentElement.classList.add("dark");
document.body.style.cssText = `margin:0;height:100vh;position:relative;overflow:hidden;background:${p.bg};font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif`;
const colors: ThemeColors = {
  surface0: p.bg, surface1: p.card, surface2: p.muted, border: p.border, foreground: p.fg, foregroundMuted: p.mutedFg, accent: p.primary, accentForeground: p.primaryFg,
  statusSuccess: "#30a46c", statusWarning: "#e2a336", statusInfo: theme === "dark" ? "#60a5fa" : "#3b82f6", statusDanger: p.destructive,
};

// The Quiet Leaf pages (scripts/quiet-leaf-pages.ts).
const board = (id: string, title: string, width: number, height: number, html: string) => ({ id, title, file: `${id}.html`, width, height, html, error: null, version: `v-${id}`, source: `s-${id}` });

const at = (minutesAgo: number) => Date.now() - minutesAgo * 60_000;
const anchor = (artboardId: string, text: string) => ({ artboardId, dcId: "heading", path: "body > h1", tag: "h1", text, html: `<h1>${text}</h1>`, rect: { x: 40, y: 60, width: 200, height: 60 } });
const sent = { ...makeComment(1, "resolved", "Make the headline a little larger and add a short line about free shipping under the buttons.", "home"), id: "c-4b7", anchor: anchor("home", "Slow down. The kettle is on."), sentAt: at(34), resolvedAt: at(30), resolution: "Desktop headline enlarged from 72px to 84px, and added “Free shipping on every order” under the buttons." };
const unsent = { ...makeComment(2, "pending", "Add a short line under each plan name saying who it is for.", "pricing"), id: "c-9a4", anchor: anchor("pricing", "Choose your ritual") };
const inflight = { ...makeComment(2, "sent", unsent.body, "pricing"), id: "c-9a4", anchor: unsent.anchor, sentAt: at(5) };

// "area...": a comment on a box dragged out on the pricing page, with the pin at the box's corner.
const areaBox = { x: 360, y: 150, width: 320, height: 180 };
const areaComment = { ...makeComment(3, "pending", "This corner feels too busy: fewer things competing with the heading.", "pricing"), id: "c-ar3", anchor: { ...anchor("pricing", "Choose your ritual"), region: areaBox } };
// "reopen": a resolved comment with an earlier exchange, to see the reply field and Reopen.
const reopenable = { ...makeComment(4, "resolved", "Make the cards the same height.", "pricing"), id: "c-re4", anchor: anchor("pricing", "Choose your ritual"), sentAt: at(20), resolvedAt: at(15), resolution: "Cards now share one height; the long one wraps at 4 lines.", thread: [{ by: "agent" as const, text: "Set the cards to 320px high.", at: at(60) }, { by: "you" as const, text: "Too tall on mobile, make it fit the text.", at: at(40) }] };
// "pics": comments with attached images (the unsent one has two, the resolved one has one), drawn here instead of read from the worker.
const pics = scene.includes("pics");
if (pics) {
  Object.assign(unsent, { images: ["c-9a4-1.png", "c-9a4-2.png"] });
  Object.assign(inflight, { images: ["c-9a4-1.png", "c-9a4-2.png"] });
  Object.assign(sent, { images: ["c-4b7-1.png"] });
}
/** A small picture to stand in for an image: a bar and two blocks in colours chosen by `seed`. */
function sketch(seed: number, width = 320, height = 200): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const paint = canvas.getContext("2d")!;
  const hues = [["#e8eef7", "#3b6fd4", "#c9d3e6"], ["#f7efe4", "#c4622d", "#e6d3bd"], ["#e9f3ec", "#2f7d4f", "#c7dfce"]][seed % 3]!;
  paint.fillStyle = hues[0]!;
  paint.fillRect(0, 0, width, height);
  paint.fillStyle = hues[1]!;
  paint.fillRect(width * 0.08, height * 0.1, width * 0.84, height * 0.16);
  paint.fillStyle = hues[2]!;
  paint.fillRect(width * 0.08, height * 0.4, width * 0.4, height * 0.5);
  paint.fillRect(width * 0.52, height * 0.4, width * 0.4, height * 0.5);
  return canvas;
}
const revising = scene.includes("revising");
// "snaprounds": History offers See before and Restore on round 1; "seebefore" opens the read-only look at the pages before it
// (the pricing page was different then and the mobile page is gone), "restoreask" asks the Restore question in the round and
// "lookrestoreask" asks it in the look's bar. "skipped" (with them) makes the snapshot say a video was too large to keep, and the
// Tablet page differs only through a stylesheet it uses (T18).
const snaps = /snaprounds|seebefore|restoreask|restoredrow/.test(scene);
const skippedFile = scene.includes("skipped");
const oldPricing = pricing.replace("Choose your ritual", "Pick a plan");
const beforeView = {
  id: "20260101-120000-000", at: at(34), label: "Before 1 comment",
  manifest: { version: 1 as const, title: "Quiet Leaf landing page", kind: "prototype" as const, artboards: [
    { id: "home", title: "Desktop", file: "home.html", width: 1280, height: 2041 }, { id: "pricing", title: "Desktop, pricing variant", file: "pricing.html", width: 1280, height: 801 },
    { id: "tablet", title: "Tablet", file: "tablet.html", width: 768, height: 2721 }, { id: "old", title: "Mobile (first try)", file: "old.html", width: 390, height: 2568 } ] },
  artboards: [board("home", "Desktop", 1280, 2041, desktop), { ...board("pricing", "Desktop, pricing variant", 1280, 801, oldPricing), source: "s-pricing-before" }, board("tablet", "Tablet", 768, 2721, tablet), { ...board("old", "Mobile (first try)", 390, 2568, mobile), source: "s-old" }],
  tweakValues: {},
};
const fake = makeFake({
  slug: "quiet-leaf",
  title: "Quiet Leaf landing page",
  kind: "prototype",
  // "group": the first three artboards are variants of one screen (T11).
  artboards: [board("home", "Desktop", 1280, 2041, desktop), board("pricing", "Desktop, pricing variant", 1280, 801, pricing), board("tablet", "Tablet", 768, 2721, tablet), board("mobile", "Mobile", 390, 2568, mobile)]
    .map((one) => (scene.includes("group") && one.id !== "mobile" ? { ...one, group: "Landing directions" } : one)),
  comments: [sent, revising ? inflight : unsent, ...(scene.includes("area") ? [areaComment] : []), ...(scene.includes("reopen") ? [reopenable] : [])],
  designs: [
    { slug: "quiet-leaf", title: "Quiet Leaf landing page", kind: "prototype", artboards: 4, openComments: 1, error: null },
    { slug: "savor", title: "Savor", kind: "prototype", artboards: 3, openComments: 0, error: null },
    { slug: "emails", title: "Quiet Leaf emails", kind: "wireframe", artboards: 5, openComments: 0, error: null },
  ],
  rounds: {
    notSent: revising ? [] : [unsent, ...(scene.includes("area") ? [areaComment] : [])],
    rounds: scene.includes("reopen") ? [{ n: 1, sentAt: at(34), request: null, comments: [sent, reopenable] }] : revising
      ? [{ n: 1, sentAt: at(34), request: null, comments: [sent] }, { n: 2, sentAt: at(5), request: null, comments: [inflight] }]
      : [{ n: 1, sentAt: at(34), request: snaps ? "r1.md" : null, comments: [sent] }],
  },
  // "restoredrow": a restore was made since, so the pages it replaced have their own History row.
  ...(snaps ? { snapshots: [...(scene.includes("restoredrow") ? [{ id: "20260101-123000-000", at: at(4), kind: "restore", label: "Before restoring", requests: [], pages: 4 }] : []), { id: "20260101-120000-000", at: at(34), kind: "comments", label: "Before 1 comment", requests: ["r1.md"], pages: 4, ...(skippedFile ? { skipped: ["media/hero-loop.mp4"] } : {}) }], before: skippedFile ? { ...beforeView, filesDiffer: ["tablet"] } : beforeView } : {}),
  openedState: { unsent: 0, resolved: 0, changedArtboards: scene.includes("changed") ? ["home", "mobile"] : [], isNew: false },
});

// Sends go through the real send sheet, as main.ts does, with a Claude session that drew the design and a Codex one.
fake.api.sendToAgent = async (request, onConfirm) => {
  const { text, kind, summary, facts, variants } = request;
  const done = await openSendSheet({
    host: document.querySelector(".dc-root") as HTMLElement, text, kind, ...(request.note ? { note: request.note } : {}), ...(request.review ? { showRequest: true } : {}), ...(variants ? { variants, showRequest: true } : {}), ...(onConfirm ? { onConfirm } : {}), ...(summary ? { summary } : {}), ...(facts ? { facts } : {}),
    rows: [{ terminalId: "t0330", title: "Claude", agent: "claude", state: "waiting", sessionId: "s1" }], preferred: "claude:s1", onSend: async () => {}, onLaunch: async () => {},
  });
  // Cancel or Escape sends nothing, as in the real send.
  if (!done) throw cancelled();
};
// What the panel knows of the workspace's designs (the picker's tags and ages) and their first pages.
const calm = { state: "all", reasons: { unsent: 0, resolved: 0, changedArtboards: [], isNew: false }, lastOpenedAt: null };
const homeRow = (slug: string, title: string, boards: number, ago: number, reasons: Record<string, unknown> = {}) => ({
  ws: "w", workspaceName: "main", project: "tea-shop", slug, title, kind: "prototype", artboards: boards, openComments: 0, updatedAt: at(ago), error: null,
  state: Object.keys(reasons).length ? { state: "needs-you", reasons: { ...calm.reasons, ...reasons }, lastOpenedAt: null } : calm,
}) as never;
fake.api.homeDesigns = async () => ({
  label: "tea-shop · main",
  designs: [homeRow("quiet-leaf", "Quiet Leaf landing page", 4, 1, { unsent: 1 }), homeRow("savor", "Savor", 3, 29), homeRow("emails", "Quiet Leaf emails", 5, 38)],
});
const covers: Record<string, [string, number]> = { "quiet-leaf": [desktop, 1280], savor: [pricing, 1280], emails: [tablet, 768] };
fake.api.cover = async (slug) => ({ text: covers[slug]![0], width: covers[slug]![1] });
fake.api.commentImage = async (_slug, image) => ({ type: "image/png", base64: sketch(image.length + Number(image.at(-5))).toDataURL("image/png").split(",")[1]! });
fake.api.sendAgents = async () => ({
  rows: [
    { terminalId: "t0330", title: "Claude", agent: "claude", state: "waiting", sessionId: "s1" },
    { terminalId: "t0412", title: "Codex", agent: "codex", state: "waiting", sessionId: "s2" },
  ],
  preferred: "claude:s1", nativePicker: false,
});

// "checkfake" stands in for the pages' own answers to the checks: theirs are dropped so the made-up ones are the ones the tab shows.
if (scene.includes("checkfake")) window.addEventListener("message", (event) => { if (event.data?.type === "checks" && !event.data.fake) event.stopImmediatePropagation(); }, true);

const handle = mountCanvas({
  host: document.body, t, api: fake.api, theme: colors, initialSlug: "quiet-leaf", onSlugChange: () => {}, initialSide: !scene.includes("noside"), pollMs: 3_600_000,
});
handle.setWorkspaceStatus({
  ws: "w", agent: { state: "idle", agent: "claude", name: "Claude", terminalId: "t1", since: at(30) }, drawing: null,
  counts: { designs: 3, toSend: 1, needsYou: 1, working: 0 }, banner: { kind: "idle" } as never, designs: [],
} as never);
if (revising) {
  handle.setAgentStatus("running", "Claude");
  handle.setWorkspaceStatus({
    ws: "w", agent: { state: "working", agent: "claude", name: "Claude", terminalId: "t1", since: at(5) },
    drawing: { slug: "quiet-leaf", title: "Quiet Leaf landing page", mode: "revising", artboards: [], position: 2, total: 4, comments: { done: 2, total: 4 } },
    counts: { designs: 3, toSend: 0, needsYou: 0, working: 1 }, banner: { kind: "working" } as never, designs: [],
  } as never);
}

// "late": the stage settles at a smaller size a moment after the canvas opened, as Orca lays the editor out in steps.
if (scene.includes("late")) setTimeout(() => (document.body.style.width = "72%"), 250);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const root = () => document.querySelector(".dc-root") as HTMLElement;
const click = (selector: string) => (document.querySelector(selector) as HTMLElement | null)?.click();
const byLabel = (label: string) => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === label || b.textContent?.trim() === label) as HTMLElement | undefined;

(async () => {
  await wait(600);
  for (const step of scene.split("+")) {
    if (step === "more") byLabel("More")?.click();
    else if (step === "picker") click(".dc-picker");
    // The new-design card and its starters: "newcard" opens it, then "cwords" types a brief, "ctpl" opens the template list, "cshot"
    // attaches a screenshot and "curl" opens the address field with a wrong address in it.
    else if (step === "newcard") handle.startNew();
    else if (step === "cwords") {
      const box = document.querySelector<HTMLTextAreaElement>('[data-testid="design-canvas-new"] textarea')!;
      box.value = "A pricing page for a small tea shop, calm and warm";
      box.dispatchEvent(new Event("input", { bubbles: true }));
    } else if (step === "ctpl") document.querySelector<HTMLElement>('[data-testid="design-canvas-new"] .sx-btn')?.click();
    else if (step === "cask") document.querySelectorAll<HTMLElement>(".sx-item")[2]?.click();
    else if (step === "cshot") {
      const canvas = document.createElement("canvas");
      canvas.width = 96;
      canvas.height = 60;
      const paint = canvas.getContext("2d")!;
      paint.fillStyle = "#e8eef7";
      paint.fillRect(0, 0, 96, 60);
      paint.fillStyle = "#3b6fd4";
      paint.fillRect(8, 8, 80, 10);
      paint.fillStyle = "#c9d3e6";
      paint.fillRect(8, 26, 36, 26);
      paint.fillRect(52, 26, 36, 26);
      const blob = await new Promise<Blob>((done) => canvas.toBlob((made) => done(made!), "image/png"));
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], "checkout-screen-current-version.png", { type: "image/png" }));
      const picker = document.querySelector<HTMLInputElement>('[data-testid="design-canvas-new"] .sx input[type="file"]')!;
      picker.files = transfer.files;
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (step === "curl") {
      document.querySelectorAll<HTMLElement>('[data-testid="design-canvas-new"] .sx-btn')[2]?.click();
      const field = document.querySelector<HTMLInputElement>('[data-testid="design-canvas-new"] .sx-input')!;
      field.value = "example.com/pricing";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("blur"));
    }
    // The Checks tab: "checks" opens it (the pages run their own checks), "checkadd" adds the first finding as a comment and "checkall" asks to add the rest.
    else if (step === "checks") byLabel("Checks")?.click();
    else if (step === "checkfake") {
      // Findings as the pages would report them, for a list with something in it.
      const at = (path: string, text: string, tag = "p") => ({ path, tag, text, html: `<${tag}>${text}</${tag}>`, rect: { x: 40, y: 300, width: 300, height: 24 } });
      const send = (id: string, findings: unknown[], extra: Record<string, unknown> = {}) => {
        const frame = document.querySelector(`[data-board="${id}"] iframe`) as HTMLIFrameElement | null;
        const token = /var TOKEN = "([A-Za-z0-9]*)";/.exec(frame?.srcdoc ?? "")?.[1] ?? "";
        window.dispatchEvent(new MessageEvent("message", { data: { mark: "design-canvas/1", token, type: "checks", findings, ...extra, fake: true }, source: frame?.contentWindow }));
      };
      send("home", [
        { kind: "contrast", text: "Sign up", ratio: 2.93, needed: 4.5, picked: at("body > a:nth-of-type(1)", "Sign up", "a") },
        { kind: "no-alt", what: "image", name: "hero-tea-cup.png", picked: at("body > img:nth-of-type(1)", "", "img") },
        { kind: "clipped", text: "Small-batch loose leaf teas, blended by hand and posted fresh", cut: 38, axis: "x", picked: at("body > p:nth-of-type(2)", "Small-batch") },
      ]);
      send("mobile", [{ kind: "overflow-x", over: 156, page: 546, view: 390, label: "Choose Keeper", picked: at("body > button:nth-of-type(1)", "Choose Keeper", "button") }]);
      send("pricing", []);
      // One page whose check went wrong, to show an artboard that could not be checked.
      send("tablet", [], { failed: true });
    } else if (step === "checkadd") document.querySelector<HTMLElement>(".dc-check-actions .dc-btn")?.click();
    else if (step === "checkall") byLabel("Add all as comments")?.click();
    else if (step === "sendmenu") click('[data-testid="design-canvas-send-menu"]');
    else if (step === "sheet") click('[data-testid="design-canvas-send"]');
    // The request itself, as the agent will read it, opened: the send sheet's exact text.
    else if (step === "request") (document.querySelector(".dc-discs details") as HTMLDetailsElement | null)?.setAttribute("open", "");
    else if (step === "zoommenu") click(".dc-zoom");
    // T11: the Desktop pricing variant's menu; its Ask for variants… sheet (then 3 variants and a line to explore); Keep this one's question, and its answer.
    else if (step === "boardmenu") click('[data-board="pricing"] .dc-board-size');
    else if (step === "askvariants") [...document.querySelectorAll<HTMLElement>(".dc-popup .dc-menu-pick")].find((item) => item.textContent?.trim() === "Ask for variants…")?.click();
    else if (step === "threevariants") {
      (document.querySelector('.dc-sheet [data-count="3"]') as HTMLElement).click();
      const field = document.querySelector<HTMLInputElement>(".dc-variants-explore")!;
      field.value = "A denser plan table, and a calmer palette";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    // T12: Build this design… from the More menu (open it first with "more"), or Build this artboard… from the artboard's menu.
    else if (step === "builddesign") [...document.querySelectorAll<HTMLElement>(".dc-popup .dc-menu-pick")].find((item) => item.textContent?.trim() === "Build this design…")?.click();
    else if (step === "buildboard") [...document.querySelectorAll<HTMLElement>(".dc-popup .dc-menu-pick")].find((item) => item.textContent?.trim() === "Build this artboard…")?.click();
    else if (step === "keepask") [...document.querySelectorAll<HTMLElement>(".dc-popup .dc-menu-pick")].find((item) => item.textContent?.trim() === "Keep this one")?.click();
    else if (step === "keepyes") [...document.querySelectorAll<HTMLElement>(".dc-keep button")].find((item) => item.textContent?.trim() === "Keep this one")?.click();
    else if (step === "seebefore") click("[data-snapshot]");
    else if (step === "restoreask") byLabel("Restore the pages from before round 1")?.click();
    else if (step === "lookrestoreask") byLabel("Restore these pages")?.click();
    // T08: the size menu of the Mobile artboard; the width handle focused; the home artboard's edge held and dragged to near Tablet.
    else if (step === "sizemenu") (document.querySelector('[data-board="mobile"] .dc-board-resize') as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    else if (step === "focushandle") (document.querySelector('[data-board="home"] .dc-board-resize') as HTMLElement | null)?.focus();
    else if (step === "dragwidth") {
      const handle = document.querySelector('[data-board="home"] .dc-board-resize') as HTMLElement;
      handle.focus();
      // Three Right keys: 830 px, which the drag would have snapped to Tablet.
      for (let i = 0; i < 3; i++) handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      document.querySelector('[data-board="home"]')?.classList.add("dc-resizing");
    } else if (step === "wait") await wait(600);
    else if (step === "fit") (document.querySelector(".dc-btn.dc-icon:not(.dc-head-zoom)[aria-label^='Fit'], .dc-btn.dc-icon:not(.dc-head-zoom)[data-tip^='Fit']") as HTMLElement | null)?.click();
    else if (step === "focussend") (document.querySelector('[data-testid="design-canvas-send"]') as HTMLElement | null)?.focus();
    else if (step === "escape") document.querySelector(".dc-sheet")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    else if (step === "popover") {
      // A new comment on the pricing page's heading, as a press in Comment mode would open it.
      const frame = document.querySelector('[data-board="pricing"] iframe') as HTMLIFrameElement | null;
      (document.querySelector('[data-tool="comment"]') as HTMLElement).click();
      const picked = { dcId: "h", path: "body > h1", tag: "h1", text: "Heading", html: "<h1>Heading</h1>", rect: { x: 360, y: 40, width: 400, height: 60 } };
      // The canvas takes a message only with the token it gave this load of the page, which the page's document carries.
      const token = /var TOKEN = "([A-Za-z0-9]*)";/.exec(frame?.srcdoc ?? "")?.[1] ?? "";
      window.dispatchEvent(new MessageEvent("message", { data: { mark: "design-canvas/1", type: "pick", token, picked, viewport: picked.rect, crumbs: ["body", "h1"] }, source: frame?.contentWindow }));
    } else if (step === "attach") {
      // Three pictures picked into the open new-comment popover.
      const made = await Promise.all([0, 1, 2].map(async (n) => new File([await new Promise<Blob>((done) => sketch(n).toBlob((blob) => done(blob!), "image/png"))], `reference-${n + 1}.png`, { type: "image/png" })));
      const transfer = new DataTransfer();
      for (const file of made) transfer.items.add(file);
      const picker = document.querySelector<HTMLInputElement>('[data-testid="design-canvas-popover"] input[type="file"]')!;
      picker.files = transfer.files;
      picker.dispatchEvent(new Event("change", { bubbles: true }));
      const words = document.querySelector<HTMLTextAreaElement>('[data-testid="design-canvas-popover"] textarea')!;
      words.value = "Make the plan cards look like these references.";
      words.dispatchEvent(new Event("input", { bubbles: true }));
    } else if (step === "attachbad") {
      const picker = document.querySelector<HTMLInputElement>('[data-testid="design-canvas-popover"] input[type="file"]')!;
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(20)], "logo.svg", { type: "image/svg+xml" }));
      picker.files = transfer.files;
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (step === "picspin") {
      const frame = document.querySelector('[data-board="pricing"] iframe') as HTMLIFrameElement | null;
      const token = /var TOKEN = "([A-Za-z0-9]*)";/.exec(frame?.srcdoc ?? "")?.[1] ?? "";
      window.dispatchEvent(new MessageEvent("message", { data: { mark: "design-canvas/1", token, type: "pin", id: "c-9a4", viewport: { x: 360, y: 40, width: 400, height: 60 } }, source: frame?.contentWindow }));
    } else if (step === "lightbox") click(".dc-popover .dc-pic-open");
    else if (step === "reopenpin") {
      const frame = document.querySelector('[data-board="pricing"] iframe') as HTMLIFrameElement | null;
      const token = /var TOKEN = "([A-Za-z0-9]*)";/.exec(frame?.srcdoc ?? "")?.[1] ?? "";
      window.dispatchEvent(new MessageEvent("message", { data: { mark: "design-canvas/1", token, type: "pin", id: "c-re4", viewport: { x: 360, y: 40, width: 400, height: 60 } }, source: frame?.contentWindow }));
    } else if (step === "areapopover" || step === "areapin") {
      // A box dragged on the pricing page, as the runtime reports it, or the saved area comment opened from its pin.
      const frame = document.querySelector('[data-board="pricing"] iframe') as HTMLIFrameElement | null;
      const token = /var TOKEN = "([A-Za-z0-9]*)";/.exec(frame?.srcdoc ?? "")?.[1] ?? "";
      const send = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mark: "design-canvas/1", token, ...data }, source: frame?.contentWindow }));
      if (step === "areapin") send({ type: "pin", id: "c-ar3", viewport: areaBox });
      else {
        (document.querySelector('[data-tool="comment"]') as HTMLElement).click();
        const picked = { dcId: "h", path: "body > h1", tag: "h1", text: "Heading", html: "<h1>Heading</h1>", rect: { x: 360, y: 40, width: 400, height: 60 }, region: areaBox };
        send({ type: "pick", picked, viewport: areaBox, crumbs: ["body", "h1"] });
      }
    } else if (step === "sendall") {
      // Send for real through the sheet: the toast that follows says so.
      click('[data-testid="design-canvas-send"]');
      await wait(300);
      click(".dc-sheet .dc-btn.dc-primary");
    }
    await wait(250);
  }
  void root();
  document.title = "ready";
})();
