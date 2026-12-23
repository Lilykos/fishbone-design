// What the inbox-style panel and the canvas's review thread are built from: the agent's state in a
// workspace, drawing progress, each design's "needs you / working / all" state, the one sentence the
// banner, the status bar and the notifications share, and comments grouped into rounds. The worker
// computes these; the types and the pure parts (sentence, rounds) live here so every frame can use them.
import type { Comment } from "./design";

/** `(key, values) => text`, as editor/i18n.ts's `t`. Passed in so this file stays free of the string table. */
export type Say = (key: string, values?: Record<string, string>) => string;

// ---- Agent status -------------------------------------------------------------------------------

/**
 * What the agents in a workspace are doing, as one word. `none`: no agent is running there.
 * `done`: an agent finished a turn a moment ago (see DONE_WINDOW_MS); after that it reads `idle`.
 * With several agents the most urgent one speaks: needs-answer, then working, then done, then idle.
 */
export type AgentState = "none" | "idle" | "working" | "needs-answer" | "done";

/** An agent that finished this recently still reads as `done`; later it is `idle`. */
export const DONE_WINDOW_MS = 10 * 60_000;

export interface AgentSummary {
  state: AgentState;
  /** Orca's name for the agent kind ("claude", "codex"); null when none is running. */
  agent: string | null;
  /** The name to show ("Claude"); "" when none is running. */
  name: string;
  terminalId: string | null;
  /** When the agent entered this state, in ms since the epoch; null when Orca didn't say. */
  since: number | null;
}

/** "claude" → "Claude", "opencode" → "OpenCode". */
export function agentDisplayName(agent: string | null | undefined): string {
  if (!agent) return "";
  if (agent === "opencode") return "OpenCode";
  return agent.charAt(0).toUpperCase() + agent.slice(1);
}

/** The agent rows' slice this needs (AgentRow in protocol.ts is one). */
export interface AgentLike {
  terminalId: string | null;
  agent: string | null;
  state: string;
  stateStartedAt?: number | null;
}

const RANK: Record<AgentState, number> = { none: 0, idle: 1, done: 2, working: 3, "needs-answer": 4 };

/** Orca's four states → ours. `blocked` and `waiting` both mean the agent needs a person. */
export function agentStateOf(row: AgentLike, now: number): AgentState {
  if (row.state === "working") return "working";
  if (row.state === "blocked" || row.state === "waiting") return "needs-answer";
  if (row.state === "done") return row.stateStartedAt != null && now - row.stateStartedAt > DONE_WINDOW_MS ? "idle" : "done";
  return "idle";
}

/** One state for a workspace's agents. Rows that are not agents (plain shells) don't count. */
export function summarizeAgents(rows: readonly AgentLike[], now: number): AgentSummary {
  let best: { row: AgentLike; state: AgentState } | null = null;
  for (const row of rows) {
    if (!row.agent || !row.terminalId) continue;
    const state = agentStateOf(row, now);
    if (!best || RANK[state] > RANK[best.state]) best = { row, state };
  }
  if (!best) return { state: "none", agent: null, name: "", terminalId: null, since: null };
  return { state: best.state, agent: best.row.agent, name: agentDisplayName(best.row.agent), terminalId: best.row.terminalId, since: best.row.stateStartedAt ?? null };
}

// ---- Drawing progress ---------------------------------------------------------------------------

export type ArtboardProgressState = "done" | "active" | "pending";

/**
 * A design the agent is working on right now. `creating`: the design was just made and its artboards
 * are being drawn one by one (`dc.mjs create` leaves a placeholder page for each; one that has been
 * replaced is done, the first that has not is in progress, the rest pending). `revising`: every
 * artboard is drawn and the agent is changing some; those it has already written are done, and
 * none is in progress, because a revision doesn't go in order.
 */
/** One artboard on the checklist: its place in the design, its state, and its page's size (height null when the page is as tall as it needs to be). */
export interface DrawingBoard {
  id: string;
  title: string;
  state: ArtboardProgressState;
  width: number;
  height: number | null;
  /**
   * The page's own version (its file's size and time, and its design's stylesheets'), which changes when this page or a
   * stylesheet is written and not when another file of the design is. The panel fetches the preview again only when it changes; absent on older workers, which key it by the design's time.
   */
  version?: string;
}

export interface DrawingProgress {
  slug: string;
  title: string;
  mode: "creating" | "revising";
  artboards: DrawingBoard[];
  /** Creating: the 1-based place of the artboard in progress ("artboard 3 of 4"), or the number done when none is. Revising: how many are changed. */
  position: number;
  total: number;
  /**
   * Revising: how many of the comments in the current round (the batch sent last) the agent has resolved so far, of how
   * many were sent. null when creating, or when no comments have been sent.
   */
  comments: { done: number; total: number } | null;
}

/** Which artboards of a design are drawn, from the page each has and whether it is still the placeholder. */
export function progressOf(
  slug: string,
  title: string,
  boards: readonly { id: string; title: string; width: number; height: number | null; placeholder: boolean; changed: boolean; version?: string }[],
): DrawingProgress {
  const creating = boards.some((board) => board.placeholder);
  let active = -1;
  if (creating) active = boards.findIndex((board) => board.placeholder);
  const artboards = boards.map((board, at) => ({
    id: board.id,
    title: board.title,
    width: board.width,
    height: board.height,
    ...(board.version ? { version: board.version } : {}),
    state: (creating ? (at === active ? "active" : board.placeholder ? "pending" : "done") : board.changed ? "done" : "pending") as ArtboardProgressState,
  }));
  const done = artboards.filter((board) => board.state === "done").length;
  return { slug, title, mode: creating ? "creating" : "revising", artboards, position: creating && active >= 0 ? active + 1 : done, total: boards.length, comments: null };
}

// ---- Design state -------------------------------------------------------------------------------

/** Where a design sits in the panel: Needs you, Working, or All designs. */
export type DesignStateName = "needs-you" | "working" | "all";

export interface DesignState {
  state: DesignStateName;
  /**
   * Why. `working` wins over `needs-you` as the section; the reasons still list what is waiting.
   * `needs-you` means any of: the agent resolved comments or changed artboards since the person last
   * opened the design, or comments wait to be sent, or it was left half drawn (`unfinished`).
   */
  reasons: {
    /** Comments not sent yet. */
    unsent: number;
    /** Comments the agent resolved since the design was last opened. */
    resolved: number;
    /** Artboards whose page changed since the design was last opened (the canvas's "Changed" tags). The person's own edits don't count. */
    changedArtboards: string[];
    /** Never opened, and made after the workspace was first seen: the agent drew it. */
    isNew: boolean;
    /** Some artboards are still placeholders and the agent isn't drawing now: it was stopped, or gave up, half way. Absent on older workers. */
    unfinished?: { done: number; total: number };
  };
  /** When the person last opened the design in the canvas; null when they never have. */
  lastOpenedAt: number | null;
}

export function stateOf(reasons: DesignState["reasons"], working: boolean): DesignStateName {
  if (working) return "working";
  return reasons.unsent > 0 || reasons.resolved > 0 || reasons.changedArtboards.length > 0 || reasons.unfinished ? "needs-you" : "all";
}

// ---- The banner sentence ------------------------------------------------------------------------

export type BannerKind = "facts" | "drawing" | "revising" | "building" | "working" | "needs-answer" | "review";
/** The banner's colour: neutral when idle, info blue while the agent draws, amber when something needs the person. */
export type BannerTone = "neutral" | "live" | "needs";

export interface Banner {
  kind: BannerKind;
  tone: BannerTone;
  /** The sentence: "Claude revised Pricing page and resolved 2 of your comments." */
  text: string;
  /** A few words for the status bar: "Claude drawing 3/4". */
  short: string;
  /** The design the sentence is about, when it is about one. */
  slug: string | null;
  /** That design's current round (the batch of comments sent last, as in `CommentRounds`); null when it has none or the sentence isn't about a design. */
  round: number | null;
}

export interface BannerInput {
  /** The workspace's attention summary: the agent that needs the person most. */
  agent: AgentSummary;
  /** The agent on the design run (the one drawing, or the one the last request went to while that turn lasts); null when unknown. */
  run?: AgentSummary | null;
  drawing: DrawingProgress | null;
  /** What to call the agent when none is running: the one that drew the designs, when the canvas knows it. */
  fallbackName?: string;
  /** The slug of the design the agent last worked on (from its request, or from watching it draw); the sentence names that one when it needs the person. */
  focus?: string | null;
  /** Slugs of the designs the agent made from nothing and has not been asked about since: "drew", not "revised". */
  created?: readonly string[];
  /** The agent's turn is on a request to build the design in the project: nothing is being drawn. */
  building?: { slug: string | null } | null;
  /** Every design of the workspace. */
  designs: { slug: string; title: string; state: DesignState; updatedAt: number }[];
}

/** One honest sentence for a workspace: what the agent is doing, else what it did that needs the person, else the facts. */
export function bannerFor(input: BannerInput, say: Say): Banner {
  const { agent, drawing, designs } = input;
  const name = agent.name || input.fallbackName || say("bannerAgentFallback");
  // The drawing is named after the agent doing it, not whichever agent of the workspace leads the summary.
  const drawer = input.run?.name || name;
  const toSend = designs.reduce((sum, design) => sum + design.state.reasons.unsent, 0);
  // A design left half drawn is news only when it is the one the agent was working on; an older one stays in the panel without a sentence.
  const review = designs
    .filter((design) => {
      const { resolved, changedArtboards, unfinished } = design.state.reasons;
      if (design.state.state !== "needs-you") return false;
      if (unfinished) return design.slug === input.focus;
      return resolved > 0 || changedArtboards.length > 0;
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const focused = review.find((design) => design.slug === input.focus);

  if (agent.state === "needs-answer") {
    return { kind: "needs-answer", tone: "needs", text: say("bannerNeedsAnswer", { agent: name }), short: say("bannerShortAnswer", { agent: name }), slug: null, round: null };
  }
  if (agent.state === "working") {
    // A build request changes nothing in the design folder: whoever is on it is building, and no design is "being drawn".
    if (input.building) {
      const title = designs.find((design) => design.slug === input.building!.slug)?.title;
      const values = { agent: drawer, design: title ?? "" };
      return { kind: "building", tone: "live", text: say(title ? "bannerBuilding" : "bannerBuildingNoDesign", values), short: say("bannerShortBuilding", values), slug: null, round: null };
    }
    if (drawing?.mode === "creating") {
      const values = { agent: drawer, design: drawing.title, position: String(drawing.position), total: String(drawing.total) };
      return { kind: "drawing", tone: "live", text: say("bannerDrawing", values), short: say("bannerShortDrawing", values), slug: drawing.slug, round: null };
    }
    if (drawing) {
      const done = drawing.artboards.filter((board) => board.state === "done").length;
      const values = { agent: drawer, design: drawing.title, done: String(done), total: String(drawing.total) };
      return { kind: "revising", tone: "live", text: say(done > 0 ? "bannerRevisingCount" : "bannerRevising", values), short: say("bannerShortRevising", values), slug: drawing.slug, round: null };
    }
    return { kind: "working", tone: "live", text: say("bannerWorking", { agent: name }), short: say("bannerShortWorking", { agent: name }), slug: null, round: null };
  }
  if (review.length > 0) {
    const first = focused ?? review[0]!;
    const only = !!focused || review.length === 1;
    const { resolved, changedArtboards, isNew, unfinished } = first.state.reasons;
    const values = { agent: name, design: first.title, count: String(only ? resolved : review.length) };
    const key =
      !only
        ? "bannerMany"
        : unfinished
          ? "bannerStopped"
          : resolved > 0 && changedArtboards.length > 0
          ? "bannerRevisedResolved"
          : resolved > 0
            ? "bannerResolved"
            : isNew || input.created?.includes(first.slug)
              ? "bannerDrew"
              : "bannerRevised";
    return { kind: "review", tone: "needs", text: say(key, values), short: say("bannerShortReview", { count: String(review.length) }), slug: only ? first.slug : null, round: null };
  }
  const parts = [designs.length === 0 ? say("bannerNoDesigns") : say(designs.length === 1 ? "bannerDesigns_one" : "bannerDesigns_other", { count: String(designs.length) })];
  if (toSend > 0) parts.push(say("bannerToSend", { count: String(toSend) }));
  parts.push(agent.state === "none" ? say("bannerNoAgent") : say(agent.state === "done" ? "bannerAgentDone" : "bannerAgentIdle", { agent: name }));
  return { kind: "facts", tone: "neutral", text: parts.join(" · "), short: toSend > 0 ? say("bannerShortToSend", { count: String(toSend) }) : say("bannerShortIdle"), slug: null, round: null };
}

/** The status bar item when the focused workspace has nothing to say. */
export const idleBar = (say: Say): { text: string; tooltip: string } => ({ text: say("bannerShortIdle"), tooltip: say("statusBarTooltip") });

/** The title of the desktop notifications the worker shows (the sentence is the body). */
export const notificationTitle = (say: Say): string => say("notifyAppTitle");

/** What the workspace's agent, drawing, counts and banner say, pushed to open panels and editors as `dc.status`. */
export interface WorkspaceStatus {
  ws: string;
  /** The workspace's attention summary: the agent that needs the person most, whatever it works on. */
  agent: AgentSummary;
  /**
   * The agent on the design run: the one Stop is for (the last request's turn, or the design's recorded author while it
   * draws), else the working agent that is drawing; null when no design run is going. Names the Working card and its Stop.
   * Absent on older workers.
   */
  run?: AgentSummary | null;
  /** The design being created or revised right now; null when the agent isn't working on one. */
  drawing: DrawingProgress | null;
  counts: {
    designs: number;
    /** Comments waiting to be sent, over every design. */
    toSend: number;
    /** Designs in the Needs you section. */
    needsYou: number;
    /** Designs in the Working section. */
    working: number;
  };
  banner: Banner;
  /** True when Stop can work: Orca has agent.interrupt and the agent runs in a terminal this plugin opened. Absent on older workers. */
  canStop?: boolean;
  /** The agent that last drew or revised a design here ("Claude"), from the recorded request; "" when unknown. Names it when none is running. */
  drewBy?: string;
  /** Every design's state, so a panel can re-sort its sections on a `dc.status` push without asking for the list again. */
  designs: { slug: string; state: DesignState }[];
}

// ---- Comment rounds -----------------------------------------------------------------------------

/** One batch of comments the person sent together. */
export interface CommentRound {
  /** 1 for the first batch sent. */
  n: number;
  /** When the batch was sent (the request's time), in ms since the epoch. */
  sentAt: number;
  /** The request file in design/<slug>/.requests/ that carried it; null when it is gone. */
  request: string | null;
  /** Each comment, with the agent's `resolution` note when it resolved it. In pin order. */
  comments: Comment[];
}

/** A design's comments as a thread: what hasn't been sent, then each round, oldest first. */
export interface CommentRounds {
  notSent: Comment[];
  rounds: CommentRound[];
}

/** A request recorded in design/<slug>/.requests/. */
export interface RequestRecord {
  file: string;
  /** The request kind in its name: comments, tweaks, apply-tweaks, fix, new, variants or build. */
  kind: string;
  at: number;
}

/** A comment is sent with its request, then marked sent a moment later. Beyond this the request isn't the one. */
const ROUND_WINDOW_MS = 30 * 60_000;
/** Request names stop at the second, so a comment marked sent in the same second sorts a little before it. */
const STAMP_SLACK_MS = 1_000;
/** Comments with no request to go by (a deleted file, a design from elsewhere) sent this close together are one round. */
const CLUSTER_MS = 60_000;

/**
 * Groups comments into rounds by the times the requests were written. A comment belongs to the latest
 * "comments" request at or before it was marked sent; one without such a request (its file is gone, or the
 * comment was resolved without being sent) forms rounds of its own by its sent time.
 */
export function groupRounds(comments: readonly Comment[], requests: readonly RequestRecord[]): CommentRounds {
  const times = requests.filter((request) => request.kind === "comments").sort((a, b) => a.at - b.at);
  const byPin = (a: Comment, b: Comment) => a.number - b.number;
  const notSent = comments.filter((comment) => comment.status === "pending").sort(byPin);
  const groups: { sentAt: number; request: string | null; comments: Comment[] }[] = [];
  const sentOnes = comments.filter((comment) => comment.status !== "pending");
  const sentTime = (comment: Comment) => comment.sentAt ?? comment.resolvedAt ?? comment.createdAt;
  for (const comment of [...sentOnes].sort((a, b) => sentTime(a) - sentTime(b) || byPin(a, b))) {
    const at = sentTime(comment);
    const request = [...times].reverse().find((candidate) => candidate.at <= at + STAMP_SLACK_MS && at - candidate.at <= ROUND_WINDOW_MS);
    const group = request
      ? groups.find((candidate) => candidate.request === request.file)
      : groups.find((candidate) => candidate.request === null && Math.abs(candidate.sentAt - at) <= CLUSTER_MS);
    if (group) group.comments.push(comment);
    else groups.push({ sentAt: request ? request.at : at, request: request ? request.file : null, comments: [comment] });
  }
  groups.sort((a, b) => a.sentAt - b.sentAt);
  return { notSent, rounds: groups.map((group, index) => ({ n: index + 1, sentAt: group.sentAt, request: group.request, comments: group.comments.sort(byPin) })) };
}

/** The time in a request's file name (`20260102-030405-comments.md`, UTC), or null when the name isn't one. */
export function parseRequestName(file: string): RequestRecord | null {
  const match = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(comments|tweaks|apply-tweaks|fix|new|variants|build)(?:-\d+)?\.md$/.exec(file);
  if (!match) return null;
  const [, y, mo, d, h, mi, s, kind] = match;
  return { file, kind: kind!, at: Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s)) };
}
