// fishbone Design as an Orca custom editor on design/canvas.design.json. The document itself is
// only a marker: everything the canvas shows comes from the worker, for the workspace the file is in.
import "../shared/protocol";
import { agentKindName } from "../shared/agent-name";
import type { AgentRow } from "../shared/protocol";
import { createApi, type SendRequest } from "./api";
import { sendIntentSlug } from "./handoff";
import { newDesignTarget, openSendSheet, RESUME, sheetModel } from "./send-sheet";
import { pinColor, readSettings } from "../shared/settings";
import { type AgentStatus, mountCanvas } from "./canvas";
import { pickZip, saveFile } from "./files";
import { paintSkeleton } from "./skeleton";
import { t } from "./i18n";
import type { ThemeColors } from "./styles";

const request = (name: string, input: unknown, options?: { timeoutMs: number }) =>
  orca.plugin.request(name as never, input as never, options) as Promise<any>;
/** A send starts an agent or waits for its terminal: longer than the default 30 s. */
const SEND_TIMEOUT = { timeoutMs: 120_000 };

function css(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** Orca's theme as the canvas's colors. Orca has no success, warning or info tokens, so those are the family's. */
export function readTheme(): ThemeColors {
  const dark = document.documentElement.classList.contains("dark");
  return {
    surface0: css("--orca-background", dark ? "#1b1b1b" : "#ffffff"),
    surface1: css("--orca-card", dark ? "#222222" : "#f7f7f7"),
    surface2: css("--orca-muted", dark ? "#2a2a2a" : "#efefef"),
    border: css("--orca-border", dark ? "#333333" : "#e2e2e2"),
    foreground: css("--orca-foreground", dark ? "#eeeeee" : "#111111"),
    foregroundMuted: css("--orca-muted-foreground", dark ? "#a0a0a0" : "#666666"),
    accent: css("--orca-primary", "#2563eb"),
    accentForeground: css("--orca-primary-foreground", "#ffffff"),
    // Orca has no success, warning or info colours: these are the fishbone family's (fishbone-tokens.css, UI guide §3.2).
    statusSuccess: "#30a46c",
    statusWarning: "#e2a336",
    statusInfo: dark ? "#60a5fa" : "#3b82f6",
    statusDanger: css("--orca-destructive", "#dc2626"),
  };
}

function notice(text: string): void {
  document.body.textContent = "";
  const p = document.createElement("p");
  p.textContent = text;
  p.style.cssText = "margin:24px;font:13px/1.5 var(--orca-font-sans,system-ui);color:var(--orca-muted-foreground)";
  document.body.append(p);
}

async function storageGet(key: string): Promise<string | null> {
  try {
    const value = await orca.storage.get(key);
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

async function boot(): Promise<void> {
  document.documentElement.style.height = "100%";
  document.body.style.cssText = "margin:0;height:100%;position:relative;overflow:hidden;background:var(--orca-background)";
  // First paint: the toolbar's frame and the last design's name, before anything asks the worker.
  const skeleton = paintSkeleton(document.body, readTheme(), t("loadingCanvas"));
  // The document only marks where the canvas lives: its id names the workspace (Orca never tells an
  // editor its file's path). Without a document text, the focused workspace is the fallback.
  const doc = await orca.document?.get();
  const text = doc?.content.kind === "text" ? doc.content.text : "";
  let ws: string | undefined;
  if (text) {
    const located = (await request("dc.locate", { text })) as { ws: string | null; candidates?: string[] };
    if (!located.ws && located.candidates?.length) {
      const count = String(located.candidates.length);
      notice(t(located.candidates.length === 1 ? "canvasNoticeWorktrees_one" : "canvasNoticeWorktrees_other", { count }));
      return;
    }
    if (!located.ws) {
      notice(t("canvasNoticeNotEntry"));
      return;
    }
    ws = located.ws;
  }
  if (!ws) ws = ((await orca.host.call("workspace.readContext", {})) as { workspaceId?: string } | null)?.workspaceId;
  if (!ws) {
    notice(t("canvasNoticeNoWorkspace"));
    return;
  }

  void storageGet(`lastName:${ws}`).then((name) => name && skeleton.setName(name));
  let currentSlug: string | null = await storageGet(`last:${ws}`);
  /** The terminal the last send went to: its row is the one whose state the canvas shows. */
  let lastTarget: string | null = null;
  const side = await orca.storage.get(`side:${ws}`).catch(() => null);
  const settings = await readSettings(orca);
  const api = createApi(ws, request, {
    async target() {
      const { rows, workspaceName, nativePicker } = (await request("dc.agents", { ws })) as {
        rows: AgentRow[];
        workspaceName?: string | null;
        nativePicker?: boolean;
      };
      const defaultAgent = nativePicker ? "ask" : (await readSettings(orca)).defaultAgent;
      return newDesignTarget(rows, workspaceName ?? null, defaultAgent);
    },
    async agents(slug) {
      const { rows, preferred, nativePicker } = (await request("dc.agents", { ws, ...(slug ? { slug } : {}) })) as {
        rows: AgentRow[];
        preferred: string | null;
        nativePicker?: boolean;
      };
      return { rows, preferred, nativePicker: nativePicker === true };
    },
    async confirm(req: SendRequest, onConfirm?: () => void) {
      const { rows, preferred, nativePicker } = (await request("dc.agents", { ws, ...(req.slug ? { slug: req.slug } : {}) })) as {
        rows: AgentRow[];
        preferred: string | null;
        nativePicker?: boolean;
      };
      // "Show the request before sending" off: a request goes straight to the agent that is already chosen (the one that drew the design, or the only one).
      // With no such agent there is still a decision to make, so the sheet opens.
      const preferences = await readSettings(orca);
      // A variants request needs its choices (how many, what to explore), which only the sheet asks for.
      if (!preferences.showRequestBeforeSending && !req.variants && !req.review) {
        // An agent the person picked beside the Send button is the one they chose.
        const chosen = req.terminalId ?? sheetModel(rows, preferred).selected;
        if (chosen) {
          onConfirm?.();
          const target = chosen === RESUME ? {} : { terminalId: chosen };
          const sent = await request("dc.send", { ws, ...(req.slug ? { slug: req.slug } : {}), kind: req.kind, text: req.text, ...(req.image ? { image: req.image } : {}), ...target }, SEND_TIMEOUT);
          if (typeof sent?.terminalId === "string") lastTarget = sent.terminalId;
          return sent?.snapshotFailed ? "no-snapshot" : true;
        }
      }
      // The sheet rewrites the request as the person changes its choices; what is sent is what it last showed.
      let text = req.text;
      // The sheet's own sends and launches say whether the pages could be kept before the request went out.
      let noSnapshot = false;
      const launch = async (choice: { agent?: string; nativePicker?: boolean }): Promise<boolean> => {
        const result = req.slug
          ? await request("dc.launch", { ws, slug: req.slug, kind: req.kind, text, ...choice }, SEND_TIMEOUT)
          : await request("dc.start", { ws, brief: req.brief ?? req.text, ...(req.designKind ? { kind: req.designKind } : {}), ...(req.image ? { image: req.image } : {}), ...(req.url ? { url: req.url } : {}), ...choice }, SEND_TIMEOUT);
        if (result?.cancelled) return false;
        if (typeof result?.terminalId === "string") lastTarget = result.terminalId;
        if (result?.snapshotFailed) noSnapshot = true;
        return true;
      };
      const confirmed = await openSendSheet({
        host: document.querySelector(".dc-root") ?? document.body,
        text,
        kind: req.kind,
        ...(req.variants ? { variants: req.variants, onText: (next: string) => void (text = next) } : {}),
        ...(req.variants || req.review ? { showRequest: true } : {}),
        ...(req.note ? { note: req.note } : {}),
        ...(onConfirm ? { onConfirm } : {}),
        ...(req.summary ? { summary: req.summary } : {}),
        ...(req.facts ? { facts: req.facts } : {}),
        rows,
        preferred,
        defaultAgent: preferences.defaultAgent,
        ...(req.terminalId ? { choose: req.terminalId } : {}),
        async onSend(terminalId) {
          // RESUME: no terminal, so the worker resumes the design's recorded session first.
          const target = terminalId === RESUME ? {} : { terminalId };
          const sent = await request("dc.send", { ws, ...(req.slug ? { slug: req.slug } : {}), kind: req.kind, text, ...(req.image ? { image: req.image } : {}), ...target }, SEND_TIMEOUT);
          if (typeof sent?.terminalId === "string") lastTarget = sent.terminalId;
          if (sent?.snapshotFailed) noSnapshot = true;
        },
        async onLaunch(agent) { await launch({ agent }); },
        ...(nativePicker ? {
          onPickAgent: () => launch({
            nativePicker: true,
            ...(preferences.defaultAgent === "ask" ? {} : { agent: preferences.defaultAgent }),
          }),
        } : {}),
      });
      return confirmed && noSnapshot ? "no-snapshot" : confirmed;
    },
    // A Save As the person cancels throws cancelled(): no "Exported", and no error either.
    saveFile: (fileName, bytes, mimeType) => saveFile(orca.files, fileName, bytes, mimeType ?? "application/zip"),
    pickZip,
  });

  // The design's title is kept for the next cold start's first paint (the workspace is not known yet then).
  const listDesigns = api.listDesigns.bind(api);
  api.listDesigns = async () => {
    const list = await listDesigns();
    const title = list.designs.find((summary) => summary.slug === currentSlug)?.title;
    if (title) void orca.storage.set(`lastName:${ws}`, title).catch(() => {});
    return list;
  };

  skeleton.remove();
  const handle = mountCanvas({
    host: document.body,
    initialSide: typeof side === "boolean" ? side : null,
    onSideChange(open) {
      void orca.storage.set(`side:${ws}`, open).catch(() => {});
    },
    t,
    api,
    theme: readTheme(),
    initialSlug: currentSlug,
    startKind: settings.startKind,
    defaultAgent: settings.defaultAgent,
    pinColor: pinColor(settings.pinColor),
    onSlugChange(slug) {
      currentSlug = slug;
      void orca.storage.set(`last:${ws}`, slug ?? null).catch(() => {});
    },
  });

  orca.on("theme", () => handle.setTheme(readTheme()));
  // The Pin colour setting applies as soon as it changes.
  orca.settings?.onDidChange?.(() => void readSettings(orca).then((next) => handle.setPinColor(pinColor(next.pinColor))));
  // "Design: New design…" leaves a note in storage; it may arrive before or after the canvas opens.
  const pendingKey = `pendingNew:${ws}`;
  const takePending = async () => {
    try {
      if ((await orca.storage.get(pendingKey)) !== true) return;
      await orca.storage.delete(pendingKey);
      handle.startNew();
    } catch {
      // Storage unavailable: the command still opened the canvas.
    }
  };
  // The home panel names a design to show (open:<ws>), or the designs that existed before it
  // started a new one (expectNew:<ws>), so the canvas can jump to the new one when it appears.
  const openKey = `open:${ws}`;
  const expectKey = `expectNew:${ws}`;
  const intentKey = `openIntent:${ws}`;
  const takeHandoff = async () => {
    try {
      const slug = await orca.storage.get(openKey);
      // "Send" in the panel: the design opens and its comments not sent yet go to the send flow. A stale note is dropped.
      const intent = await orca.storage.get(intentKey);
      const sendSlug = sendIntentSlug(intent, Date.now());
      if (intent !== undefined && intent !== null) await orca.storage.delete(intentKey);
      if (typeof slug === "string" && slug) await orca.storage.delete(openKey);
      if (sendSlug) void handle.sendUnsent(sendSlug);
      else if (typeof slug === "string" && slug) handle.select(slug);
      const known = await orca.storage.get(expectKey);
      const brief = await orca.storage.get(`expectBrief:${ws}`);
      // The brief always goes with the expectation, taken or stale.
      if (brief !== undefined && brief !== null) await orca.storage.delete(`expectBrief:${ws}`);
      if (Array.isArray(known)) {
        await orca.storage.delete(expectKey);
        handle.expectNew(known.filter((item): item is string => typeof item === "string"), typeof brief === "string" ? brief : undefined);
      }
    } catch {
      // Storage unavailable: the canvas shows its last design.
    }
  };
  orca.storage.onDidChange(({ key }) => {
    if (key === pendingKey) void takePending();
    if (key === openKey || key === expectKey) void takeHandoff();
  });
  void takePending();
  void takeHandoff();
  orca.plugin.on("dc.changed", (change) => {
    if (change.ws === ws) handle.refresh(change.slugs, change.list);
  });
  await request("dc.watch", { ws });
  // The agent's state and drawing progress, for the header pill: once now, then as the worker pushes it.
  orca.plugin.on("dc.status", (change) => {
    if (change.ws === ws) handle.setWorkspaceStatus(change.status);
  });
  void request("dc.status", { ws }).then((status) => handle.setWorkspaceStatus(status), () => {});

  // The agent's state drives the canvas's status chip.
  const updateStatus = async () => {
    try {
      const { rows, preferred } = (await request("dc.agents", { ws, ...(currentSlug ? { slug: currentSlug } : {}) })) as {
        rows: AgentRow[];
        preferred: string | null;
      };
      const session = preferred?.slice(preferred.indexOf(":") + 1);
      // The terminal the person sent to wins; when it is gone the choice is forgotten.
      if (lastTarget && !rows.some((candidate) => candidate.terminalId === lastTarget)) lastTarget = null;
      const row =
        rows.find((candidate) => lastTarget !== null && candidate.terminalId === lastTarget) ??
        rows.find((candidate) => candidate.sessionId === session) ??
        (rows.length === 1 ? rows[0] : undefined);
      const status: AgentStatus = !row ? null : row.state === "working" ? "running" : "idle";
      handle.setAgentStatus(status, row?.agent ? agentKindName(row.agent) : undefined);
    } catch {
      handle.setAgentStatus(null);
    }
  };
  orca.on("agent.status.changed", () => void updateStatus());
  void updateStatus();
}

void boot().catch((error: unknown) => notice(t("canvasNoticeStartFailed", { error: error instanceof Error ? error.message : String(error) })));
