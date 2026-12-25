// Ported from paseo-design-canvas 0.4.1 (MIT, © 2026 961853266hyt).
import { type Anchor, type Comment, COMMENT_IMAGE_LIMIT, COMMENT_IMAGE_TYPES, commentImageProblem, type CommentStatus, DESIGN_DIR, type DesignKind, isOpen, MAX_ARTBOARDS, type MoveStyle, type Rect, SIZE_PRESETS, type TextTarget, type ThreadEntry } from "../shared/design";
import { applyTweaksPrompt, buildPrompt, commentsPrompt, fixDesignPrompt, tweaksPrompt, variantsPrompt } from "../shared/prompts";
import { agentKindName } from "../shared/agent-name";
import type { DefaultAgent } from "../shared/settings";
import { holdModal } from "./modal";
import { commentsSummary, pickedName, sheetModel } from "./send-sheet";
import type { AgentRow, HomeDesign, SnapshotView } from "../shared/protocol";
import type { SnapshotInfo } from "../shared/snapshots";
import type { SendRequest } from "./api";
import { short } from "../panel/home-dom";
import { stateOfRow } from "../panel/home-lines";
import type { CommentRound, CommentRounds, DesignState, WorkspaceStatus } from "../shared/inbox";
import { createStarters } from "../shared/starters-ui";
import { createKindControl, DEFAULT_KIND, KIND_PLACEHOLDER_KEY, promptKind, type StartKind } from "../shared/kinds";
import type { ArtboardView, DesignList, DesignSummary, DesignView } from "../shared/views";
import {
  type CanvasMode,
  type CheckFinding,
  type FromRuntime,
  fromRuntimeSchema,
  type Picked,
  type Pin,
  PROTOCOL_MARK,
  type RuntimeCommand,
} from "../shared/runtime-protocol";
import {
  checkValue,
  effectiveValue,
  formatValue,
  overrides,
  prune,
  renderTweaksCss,
  type Tweak,
  type TweakValue,
  type TweakValues,
  usesVariable,
} from "../shared/tweaks";
import { describeDesignError, describeExportFailure, describeFailure, describePageError } from "./errors";
import { fileToBase64 } from "./files";
import { safeFileName } from "../shared/file-names";
import { checkSentence } from "./checks";
import { claudeMark, icon, type IconName, PLUGIN_ICON_SVG } from "./icons";
import {
  type BoardSize,
  bounds,
  centerOn,
  DEFAULT_PAGE_HEIGHT,
  LABEL_GAP,
  LABEL_HEIGHT,
  type FittedLabel,
  fitBoardLabel,
  LABEL_MIN_CHARS,
  LABEL_MIN_CHARS_TAGGED,
  type BoardLabelFit,
  type GroupHeading,
  fitLabel,
  fitView,
  groupHeadings,
  keepCentered,
  labelRoom,
  nextLabelPx,
  overlaps,
  revealRect,
  settleLayout,
  rowLabelCap,
  FORM_RANK,
  type SettledLayout,
  layoutBoards,
  MAX_PAGE_HEIGHT,
  type Placed,
  stepZoom,
  type View,
  worldRange,
  zoomAt,
} from "./layout";
import { buildPreviewSrcdoc, buildSrcdoc } from "./runtime";
import { applyTheme, CANVAS_CSS, type ThemeColors } from "./styles";

export type Translate = (key: string, values?: Record<string, string>) => string;
export type PillTone = "needs" | "live" | "done" | "danger" | "quiet";
export type AgentStatus = "initializing" | "idle" | "running" | "error" | "closed" | null;

export type { DesignList };

/** Everything the canvas needs from Paseo, so it can run against fakes in tests. */
export interface CanvasApi {
  listDesigns(): Promise<DesignList>;
  /** This workspace's designs as the panel lists them (state, age) and the workspace's name; absent where the host cannot say. */
  homeDesigns?(): Promise<{ label: string | null; designs: HomeDesign[] }>;
  /** A design's first page, for its thumbnail in the picker (the panel's cover); null when it has none. */
  cover?(slug: string): Promise<{ text: string; width: number } | null>;
  getDesign(slug: string): Promise<DesignView>;
  getDesignVersion(slug: string): Promise<string>;
  /** `images` are the pictures the person attached; the worker checks and stores them with the comment. */
  addComment(slug: string, body: string, anchor: Anchor, images?: File[]): Promise<Comment>;
  /** `addImages` and `removeImages` (file names the comment lists) change its pictures with the rest of the patch. */
  updateComment(slug: string, id: string, patch: { body?: string; status?: CommentStatus; addImages?: File[]; removeImages?: string[] }): Promise<Comment>;
  /** One of a comment's pictures, as base64 with its type, for showing as a data: image. Absent where the host cannot. */
  commentImage?(slug: string, image: string): Promise<{ type: string; base64: string }>;
  /** A resolved comment goes back to not sent; `reply` answers the agent's note. */
  reopenComment(slug: string, id: string, reply?: string): Promise<Comment>;
  deleteComment(slug: string, id: string): Promise<void>;
  markSent(slug: string, ids: string[]): Promise<void>;
  /** The person looked at the design: it leaves "needs you". Answers its state as it was just before (the artboards that changed, the comments resolved). */
  opened?(slug: string): Promise<DesignState>;
  /** The design's state since `since` without recording anything. */
  designState?(slug: string, since?: number): Promise<DesignState>;
  /** The design's comments as a thread: not sent yet, then each round. */
  rounds?(slug: string): Promise<CommentRounds>;
  /** The pages kept before each request that asked the agent to change the design, newest first (History's See before and Restore). */
  snapshots?(slug: string): Promise<SnapshotInfo[]>;
  /** One snapshot's design with every page loaded, for the read-only look. */
  lookBefore?(slug: string, snapshot: string): Promise<SnapshotView>;
  /** Puts a snapshot's pages back; `before` is the snapshot made of the pages as they were, to undo with. */
  restoreSnapshot?(slug: string, snapshot: string): Promise<{ restored: number; before: string }>;
  /** Set by the canvas: a request went out but the pages as they were could not be kept first. */
  onNoSnapshot?: () => void;
  /** Writes a moved element's style into its page; rejects when the page changed since `expected`. */
  moveElement(slug: string, artboardId: string, dcId: string, style: MoveStyle, expected: string): Promise<{ source: string; version: string }>;
  /** Replaces one text node's text in its page; rejects when the page changed since `expected`. */
  editText(slug: string, artboardId: string, target: TextTarget, before: string, after: string, expected: string): Promise<{ source: string; version: string }>;
  /** Saves tweak values and returns each artboard's new version. */
  saveTweaks(slug: string, values: TweakValues): Promise<{ values: TweakValues; versions: Record<string, string> }>;
  /** Pins an artboard on the canvas, or with null returns it to the automatic layout. */
  moveArtboard(slug: string, artboardId: string, position: { x: number; y: number } | null): Promise<void>;
  /** Saves an artboard's width; its height and the rest of the design stay as they were. */
  resizeArtboard(slug: string, artboardId: string, width: number): Promise<void>;
  /** Keeps one artboard of a group and moves the group's others (and their comments) to the design's .trash; `undoId` returns them. */
  keepArtboard(slug: string, artboardId: string): Promise<{ undoId: string; removedArtboards: number; removedComments: number }>;
  undoKeep(slug: string, undoId: string): Promise<void>;
  /**
   * Sends a message to the agent of the design the request names (Orca: a request file and one line in
   * its terminal). The request carries its design, agent and facts, captured before anything is awaited.
   */
  sendToAgent(request: SendRequest, onConfirm?: () => void): Promise<void>;
  /** The agents the Send button's menu offers for `slug` (the send sheet's own list); null where the host cannot say. */
  sendAgents?(slug: string | null): Promise<{ rows: AgentRow[]; preferred: string | null; nativePicker?: boolean } | null>;
  /** Where a new design would go, for the New design card; null when it is not known. */
  sendTarget?(): Promise<string | null>;
  /** Opens the design's design.json in an editor tab; absent where the host cannot. */
  openManifest?(slug: string): Promise<void>;
  /** Sets the workspace up for the canvas and asks the agent for a new design. */
  startDesign(brief: string, kind?: DesignKind, source?: { image?: File; url?: string }): Promise<void>;
  /** Gives a design a new title. */
  renameDesign(slug: string, title: string): Promise<void>;
  /** Moves a design to design/.trash/ and returns where it went. */
  deleteDesign(slug: string): Promise<string>;
  /** The design as a zip to share, and the name to save it under. */
  exportDesign(slug: string): Promise<{ fileName: string; base64: string }>;
  /** The design as one HTML file, read but not saved: the canvas offers it in Save As inside the click, or when it is ready. */
  exportDesignHtml(slug: string): Promise<{ fileName: string; html: string }>;
  /** Offers a file in Orca's Save As; throws `cancelled()` when the person cancels. */
  saveFile?(fileName: string, bytes: Uint8Array, mimeType: string): Promise<void>;
  /** Unpacks an exported design (a zip, in base64) into this workspace. */
  importDesign(base64: string): Promise<{ slug: string; title: string; kept: string[]; droppedImages?: number }>;
  /** Asks the user for a zip to import; null when they cancel. */
  pickZip(): Promise<Blob | null>;
}

export interface CanvasOptions {
  host: HTMLElement;
  t: Translate;
  api: CanvasApi;
  theme: ThemeColors;
  initialSlug: string | null;
  onSlugChange(slug: string | null): void;
  /** Whether the person last opened or closed the side panel in this workspace; null when never. */
  initialSide?: boolean | null;
  /** The person opened or closed the side panel by hand: remember it. */
  onSideChange?(open: boolean): void;
  /** Orca: a system notification, used when the canvas tab is hidden as the agent finishes. */
  notify?(title: string, body: string): void;
  /** How often to look for changes on disk. */
  pollMs?: number;
  /** How long the first fit of a design follows the stage's size while the stage settles (600 ms when not given; tests set it). */
  fitSettleMs?: number;
  /** The Pin colour setting as a CSS colour, for the pins of comments not sent yet. */
  pinColor?: string;
  /** The kind the new-design card begins on (the "Start new designs as" setting); high fidelity when not given. */
  startKind?: StartKind;
  /** The agent a new one starts with (the "Default agent" setting); named on the Send button when none is running. */
  defaultAgent?: DefaultAgent;
}

export interface CanvasHandle {
  setTheme(colors: ThemeColors): void;
  /** `title` is the agent's name (its terminal's title), for the status chip. */
  setAgentStatus(status: AgentStatus, title?: string): void;
  /** The pill beside the design title (for example "Claude resolved 2 · review"); null clears it. */
  setStatePill(text: string | null, tone?: PillTone): void;
  /** What the worker's `dc.status` says: the header pill follows it ("Claude is revising · 1 of 3"). */
  setWorkspaceStatus(status: WorkspaceStatus | null): void;
  /** The Pin colour setting changed. */
  setPinColor(color: string): void;
  /** Orca: opens the new-design card (the "Design: New design…" command). */
  startNew(): void;
  /** Files changed on disk (Orca pushes this): re-read the list and/or the shown design now. */
  refresh(slugs: readonly string[], list: boolean): void;
  /** Shows this design. */
  select(slug: string): void;
  /** Shows this design and, once it has loaded, opens the send flow for its comments not sent yet (nothing when there are none). */
  sendUnsent(slug: string): Promise<void>;
  /** Shows the next design that appears beside `known`, as after asking the agent for one. */
  expectNew(known: readonly string[], brief?: string): void;
  destroy(): void;
}

/** The parts of an artboard's label. */
interface LabelNodes {
  name: HTMLButtonElement;
  status: HTMLSpanElement;
  statusText: HTMLSpanElement;
  reload: HTMLButtonElement;
  reloadIcon: HTMLSpanElement;
  reloadText: HTMLSpanElement;
  /** On the label: how many elements of this page the hovered tweak drives. */
  badge: HTMLSpanElement;
  /** The size ("834 × 1194"): a button that opens the artboard's menu. */
  size: HTMLButtonElement;
  /** "Changed": the agent changed this page since the person last looked. */
  changed: HTMLSpanElement;
  /** "1 of 3": where the artboard stands among the variants that share its group. */
  position: HTMLSpanElement;
}

interface Board {
  view: ArtboardView;
  wrap: HTMLDivElement;
  label: HTMLDivElement;
  /** The page's iframe; null while the artboard is off screen (see `updateMounts`) or has no page to show. */
  frame: HTMLIFrameElement | null;
  /** What stands in for the frame while it is not mounted: the same white sheet, empty. */
  idle: HTMLDivElement | null;
  /** Since when the artboard has been out of range with its frame still mounted; null while in range. */
  offSince: number | null;
  /** When its page last started loading (the clock `LOAD_SLOT_MS` counts from). */
  loadStartedAt: number;
  error: HTMLDivElement | null;
  /** The fixed height, else the page's own height once it reports it. */
  height: number;
  ready: boolean;
  placed: Placed | null;
  /** The version our own last write produced, so the canvas does not reload a page it just edited. */
  selfVersion: string | null;
  /** Writes to this page, one after another. */
  writing: Promise<void>;
  /** The user is typing in this page, so it must not reload. */
  editing: boolean;
  /** A new version arrived while the user was typing; the page loads it when the typing ends. */
  reloadWaiting: boolean;
  /** How many of this page's elements each listed tweak drives, once the page has said. */
  tweakCounts: Record<string, number> | null;
  /** The label's parts, drawn once and patched in place. */
  nodes: LabelNodes;
  /** A Reload on an unreadable artboard is refetching the design. */
  reloading: boolean;
  /** The zoom the label was last fitted at. */
  labelZoom: number;
  /** The space (badge, grip, room before the next label) the label was fitted in. */
  labelSpace?: string;
  /** What the label fitted on its own, before the row's shared form was applied. */
  fit?: BoardLabelFit;
  /** A measured page was taller than MAX_PAGE_HEIGHT, so the bottom of it is cut off. */
  cropped: boolean;
  /** The page has not reported ready within STALL_MS. */
  stalled: boolean;
  stallTimer: ReturnType<typeof setTimeout> | null;
  /** How many px the last resize from the page's height grew the board by (0 when it shrank). */
  grownBy: number;
  /** The page's height answered a growth with the same growth again (it sizes itself with vh): the board stops following it. */
  followStopped: boolean;
  /** When that growth was applied. */
  grownAt: number;
  /** What this load's page signs its messages with (see buildSrcdoc): a page that took the frame over does not have it. */
  token: string;
  /** How many times the frame has finished loading since the canvas set its page. */
  loads: number;
  /** The page of this load said its window finished loading. */
  pageLoaded: boolean;
  /** The frame no longer shows the design's page (it navigated by itself): nothing is sent to it, and the design is loaded again. */
  left: boolean;
  /** The width the artboard had when the design was opened: what "Back to" in its menu returns to. */
  openedWidth: number;
  /** The width shown while its edge is dragged or keyed, before it is saved; null otherwise. */
  liveWidth: number | null;
  /** The edge's handle, and the readout beside it. */
  handle: HTMLDivElement;
  readout: HTMLDivElement;
  /** A keyed width is saved this long after the last key. */
  resizeTimer: ReturnType<typeof setTimeout> | null;
  /** When the design was last loaded again because its page left, so a page that keeps leaving is not loaded forever. */
  leftAt: number;
  /**
   * What the Checks tab found on this page, and the version of the page it found it in. `failed`: the page did not
   * answer or its checks went wrong, so nothing is known; `partial`: the page was too large to check all of.
   */
  checks: { version: string; findings: CheckFinding[]; failed?: boolean; partial?: boolean } | null;
  /** The version the page was last asked to check, until it answers. */
  checkAsked: string | null;
  checkTimer: ReturnType<typeof setTimeout> | null;
  /** A finding to outline once this page is running again. */
  showFinding: { dcId?: string; path: string } | null;
}

type SideTab = "comments" | "tweaks" | "checks";

type UndoEntry =
  | { kind: "element"; boardId: string; dcId: string; before: MoveStyle; after: MoveStyle }
  | { kind: "text"; boardId: string; target: TextTarget; before: string; after: string }
  | { kind: "artboard"; boardId: string; before: { x: number; y: number } | null; after: { x: number; y: number } | null }
  | { kind: "width"; boardId: string; before: number; after: number };

type Popover =
  | {
      kind: "new";
      boardId: string;
      picked: Picked;
      viewport: { x: number; y: number; width: number; height: number };
      /** Orca: labels from the outermost to the picked element, for stepping to its parent. */
      crumbs: string[];
      /** Orca: what the person typed, kept while they step between parent and child. */
      draft: string;
      /** The pictures attached so far, kept the same way. */
      pics: PicDraft;
    }
  | { kind: "existing"; id: string; boardId: string; viewport: { x: number; y: number; width: number; height: number }; editing: boolean; pics?: PicDraft };

/** The pictures of a comment being written or edited: files to add, and the names of the comment's own that the person took off. */
interface PicDraft {
  files: File[];
  removed: string[];
}

/** One collator for the design menu: building one per sort is slow with hundreds of designs. */
const COLLATOR = new Intl.Collator(undefined, { sensitivity: "base" });

/** Comments are capped at 4000 characters by the schema; the counter appears from 3500. */
const COMMENT_LIMIT = 4000;

/** 3812 → "3 812", for counts a person reads. */
const digits = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ");

/** Artboards within this many viewports of the visible area keep a live page; the rest are empty sheets. */
const MOUNT_MARGIN = 1;
/** A page that has been out of that range this long is unmounted (panning back and forth does not reload it). */
const UNMOUNT_AFTER_MS = 20_000;
/** A design of more boards than this starts its pages a few at a time; a smaller one starts them all at once. */
const STAGGER_ABOVE = 6;
/** At most this many pages are loading at once. */
const LOAD_BATCH = 4;
/** A page still loading after this long no longer holds its place in the batch, so one slow page cannot stall the rest. */
const LOAD_SLOT_MS = 2000;
/** A page that has not reported ready after this long is marked not responding. */
const STALL_MS = 8000;
/** Below this many screen px an artboard's label shows only its number. */
const NUMBER_ONLY_PX = 40;
/** Below this zoom a press in Move selects the whole board; a board under this share of the viewport opens on a double-click. */
const WHOLE_BOARD_ZOOM = 0.25;
const BOARD_OPEN_SHARE = 0.4;
/** The tweak-count badge (17 px) and the gap before it, in a label. */
const BADGE_SPACE = 25;
/** The "Changed" tag and the gap before it, in a label. */
const CHANGED_SPACE = 78;
/** The "1 of 3" mark of a variant and the gap before it, in a label. */
const POSITION_SPACE = 52;
/** The room a tagged board's name gets at least (px) when nothing follows it: about four letters and an ellipsis. */
const TAGGED_NAME_PX = 48;
/** The "Changed" tags and the "Claude resolved" pill go away by themselves this long after the design was opened. */
const CHANGED_MS = 10 * 60_000;
/** `dc.opened` waits this long after the last change of the design. */
const OPENED_DELAY_MS = 1500;
/** The move grip (6 px) and the gap after it, in a label. */
const GRIP_SPACE = 14;
/** The label's horizontal padding on each side, in screen px (its hover pill). */
const LABEL_PAD = 8;
/** Fit and the jumps to a board leave 72 px at the bottom for the dock: the 48 px margin plus this. */
const DOCK_RESERVE = 24;

/** The string each element tag is called by, for a designer; a tag not listed is "Element". */
const ELEMENT_NAMES: Record<string, string> = {
  a: "elementLink",
  button: "elementButton",
  h1: "elementHeading",
  h2: "elementHeading",
  h3: "elementHeading",
  h4: "elementHeading",
  h5: "elementHeading",
  h6: "elementHeading",
  p: "elementParagraph",
  img: "elementImage",
  picture: "elementImage",
  svg: "elementIcon",
  section: "elementSection",
  main: "elementMain",
  header: "elementHeader",
  footer: "elementFooter",
  nav: "elementNavigation",
  ul: "elementList",
  ol: "elementList",
  li: "elementListItem",
  form: "elementForm",
  input: "elementField",
  textarea: "elementField",
  select: "elementField",
  span: "elementText",
  div: "elementGroup",
};

/** What a designer calls an element by its tag alone, e.g. "Heading" for an h2. */
function friendlyTag(t: Translate, tag: string): string {
  return t(ELEMENT_NAMES[tag] ?? "elementGeneric");
}

/** The breadcrumb names: the ancestors by kind, the picked element by its text. */
function crumbNames(t: Translate, tags: readonly string[], picked: { tag: string; text?: string }): string[] {
  return tags.map((tag, i) => (i === tags.length - 1 ? elementName(t, { tag, text: picked.text }) : friendlyTag(t, tag)));
}

/** What a designer calls an element: its text when it has some, else its kind ("Paragraph", "Button"). A comment on an area is named by its size. */
function elementName(t: Translate, element: { tag: string; text?: string; region?: { width: number; height: number } }): string {
  if (element.region) return t("areaName", { width: String(Math.round(element.region.width)), height: String(Math.round(element.region.height)) });
  const text = (element.text ?? "").replace(/\s+/g, " ").trim();
  if (text) return text.length > 40 ? `${text.slice(0, 39)}…` : text;
  return friendlyTag(t, element.tag);
}

/**
 * The key by its place on a US layout, so the tool and zoom keys work where the letters are not Latin (Greek, Cyrillic):
 * the key typed there is ν, but the key in the V place is still V. Latin keys are taken as typed.
 */
function layoutKey(event: KeyboardEvent): string {
  // Option on a Mac (and AltGr) types a different character on purpose (Option+C is ç), which is not the tool key.
  if (event.altKey || event.key.length !== 1 || event.key.charCodeAt(0) < 128) return event.key;
  const letter = /^Key([A-Z])$/.exec(event.code)?.[1];
  if (letter) return event.shiftKey ? letter : letter.toLowerCase();
  const digit = /^Digit([0-9])$/.exec(event.code)?.[1];
  if (digit) return digit;
  if (event.code === "Equal") return "=";
  if (event.code === "Minus") return "-";
  return event.key;
}

export function mountCanvas(options: CanvasOptions): CanvasHandle {
  const { host, t, api } = options;
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  if (!win) throw new Error("The canvas needs a window");

  function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(label: string, iconName: IconName | null, onClick: () => void, className = "dc-btn"): HTMLButtonElement {
    const node = el("button", className);
    node.type = "button";
    node.innerHTML = iconName ? icon(iconName) : "";
    if (label) {
      if (className.includes("dc-icon")) {
        // Our own tooltip: the native title one waits about a second and Paseo often never shows it.
        // A trailing "(V)" or "（⌘/Ctrl+0）" becomes the shortcut shown beside the name.
        const match = /^(.*?)\s*[(（]([^()（）]+)[)）]$/.exec(label);
        node.dataset.tip = match ? match[1]! : label;
        if (match) node.dataset.key = match[2]!;
        node.setAttribute("aria-label", label);
      } else node.append(doc.createTextNode(label));
    }
    node.addEventListener("click", (event) => {
      event.stopPropagation();
      onClick();
    });
    return node;
  }

  // ---- Structure ---------------------------------------------------------------------------

  const root = el("div", "dc-root");
  root.tabIndex = 0;
  root.dataset.testid = "design-canvas";
  const style = el("style");
  style.textContent = CANVAS_CSS;
  root.append(style);
  applyTheme(root, options.theme);

  const toolbar = el("div", "dc-toolbar");
  const picker = el("button", "dc-picker");
  picker.type = "button";
  picker.setAttribute("aria-haspopup", "menu");
  picker.setAttribute("aria-expanded", "false");
  picker.setAttribute("aria-controls", "dc-design-menu");
  picker.setAttribute("aria-label", t("designPicker"));
  picker.dataset.testid = "design-canvas-picker";
  const pickerLabel = el("span", "dc-picker-label");
  picker.append(pickerLabel);
  picker.insertAdjacentHTML("beforeend", icon("chevron"));
  picker.addEventListener("click", (event) => {
    event.stopPropagation();
    if (menu) closeMenu();
    else if ((list?.designs.length ?? 1) === 0) openNewDesign();
    else openMenu();
  });
  const tools: Array<[CanvasMode, HTMLButtonElement]> = [
    ["move", button(`${t("toolMove")} (V)`, "pointer", () => setMode("move"), "dc-btn dc-icon")],
    ["hand", button(`${t("toolHand")} (H)`, "hand", () => setMode("hand"), "dc-btn dc-icon")],
    ["comment", button(`${t("commentMode")} (C)`, "comment", () => setMode("comment"), "dc-btn dc-icon")],
    ["preview", button(`${t("toolPreview")} (P)`, "play", () => setMode("preview"), "dc-btn dc-icon")],
  ];
  for (const [name, node] of tools) node.dataset.tool = name;
  // The unsent-comment count rides on the Comment tool, as the side button's badge does.
  const commentBadge = el("span", "dc-badge");
  tools[2]![1].append(commentBadge);
  const zoomOut = button(t("zoomOut"), "minus", () => zoomStep(-1), "dc-btn dc-icon dc-step");
  const zoomLabel = button(t("zoomMenuTip"), null, () => toggleZoomMenu(), "dc-btn dc-icon dc-zoom");
  zoomLabel.setAttribute("aria-haspopup", "menu");
  zoomLabel.setAttribute("aria-expanded", "false");
  zoomLabel.textContent = "100%";
  const zoomIn = button(t("zoomIn"), "plus", () => zoomStep(1), "dc-btn dc-icon dc-step");
  const fitButton = button(t("fit"), "fit", () => fitGlide(), "dc-btn dc-icon");
  // Compact zoom controls for the header, shown when the dock has no room beside the panel.
  const headZoom = [
    button(t("zoomOutHead"), "minus", () => zoomStep(-1), "dc-btn dc-icon dc-head-zoom"),
    button(t("zoomInHead"), "plus", () => zoomStep(1), "dc-btn dc-icon dc-head-zoom"),
    button(t("fitHead"), "fit", () => fitGlide(), "dc-btn dc-icon dc-head-zoom"),
  ];
  for (const node of headZoom) node.hidden = true;
  const guidesButton = button(t("guides"), "grid", () => setGuides(!guides), "dc-btn dc-icon dc-guides");
  const status = el("span", "dc-status");
  // The design's state ("Claude resolved 2 · review"): a later batch fills it through setStatePill; empty it takes no room.
  const statePill = el("span", "dc-pill");
  statePill.hidden = true;
  const chip = el("span", "dc-pill dc-chip");
  chip.hidden = true;
  const historyButton = button(t("history"), "history", () => showHistory(), "dc-btn dc-icon");
  const moreButton = button(t("more"), "more", () => toggleMore(), "dc-btn dc-icon");
  moreButton.setAttribute("aria-haspopup", "menu");
  moreButton.setAttribute("aria-expanded", "false");
  const sideButton = button(t("sidePanel"), "panel", () => userSide(sideOpen() ? null : tabWithItems(sideTab)), "dc-btn dc-icon");
  const sideBadge = el("span", "dc-badge");
  sideButton.append(sideBadge);
  sideButton.setAttribute("aria-expanded", "false");
  guidesButton.setAttribute("aria-pressed", "false");
  toolbar.append(picker, statePill, chip, el("span", "dc-spacer"), status, ...headZoom, historyButton, moreButton, sideButton);
  const dock = el("div", "dc-dock");
  dock.setAttribute("role", "toolbar");
  dock.setAttribute("aria-label", t("tools"));
  dock.append(
    ...tools.map(([, node]) => node),
    el("span", "dc-sep"),
    zoomOut,
    zoomLabel,
    zoomIn,
    fitButton,
    el("span", "dc-sep dc-guides-sep"),
    guidesButton,
  );
  // Warm tooltips: once one has shown, the next button's appears at once for a moment.
  for (const bar of [toolbar, dock]) {
    let warmShow: ReturnType<typeof setTimeout> | null = null;
    let warmClear: ReturnType<typeof setTimeout> | null = null;
    bar.addEventListener("mouseover", (event) => {
      if (!(event.target as HTMLElement).closest?.("[data-tip]")) return;
      if (warmClear) clearTimeout(warmClear);
      if (warmShow) clearTimeout(warmShow);
      if (!bar.hasAttribute("data-warm")) warmShow = setTimeout(() => bar.setAttribute("data-warm", ""), 400);
    });
    bar.addEventListener("mouseout", (event) => {
      if (!(event.target as HTMLElement).closest?.("[data-tip]")) return;
      if (warmShow) clearTimeout(warmShow);
      if (warmClear) clearTimeout(warmClear);
      warmClear = setTimeout(() => bar.removeAttribute("data-warm"), 300);
    });
  }

  const body = el("div", "dc-body");
  const stage = el("div", "dc-stage");
  const viewport = el("div", "dc-viewport");
  const world = el("div", "dc-world");
  viewport.append(world);
  stage.append(viewport, dock);
  const side = el("div", "dc-side");
  const sideHead = el("div", "dc-side-head");
  const commentsTab = button(t("review"), null, () => (seenReview(), setSide("comments")), "dc-tab");
  const tweaksTab = button(t("tweaks"), null, () => setSide("tweaks"), "dc-tab");
  const checksTab = button(t("checks"), null, () => setSide("checks"), "dc-tab");
  const resolvedToggle = el("label", "dc-check");
  const resolvedBox = el("input");
  resolvedBox.type = "checkbox";
  const resolvedSwitch = el("span", "dc-switch dc-switch-sm");
  resolvedSwitch.append(resolvedBox, el("span"));
  resolvedToggle.append(resolvedSwitch, doc.createTextNode(t("showResolved")));
  // The W3C tab pattern: a tablist of two tabs, one tabpanel each, arrow keys (and Home, End) move between the tabs.
  const commentsCount = el("span", "dc-tab-n");
  const tweaksCount = el("span", "dc-tab-n");
  const checksCount = el("span", "dc-tab-n");
  commentsTab.append(commentsCount);
  tweaksTab.append(tweaksCount);
  checksTab.append(checksCount);
  sideHead.setAttribute("role", "tablist");
  sideHead.setAttribute("aria-label", t("sidePanel"));
  for (const [tab, pane] of [[commentsTab, "dc-pane-review"], [tweaksTab, "dc-pane-tweaks"], [checksTab, "dc-pane-checks"]] as const) {
    tab.setAttribute("role", "tab");
    tab.id = `${pane}-tab`;
    tab.setAttribute("aria-controls", pane);
  }
  commentsTab.setAttribute("aria-selected", "true");
  tweaksTab.setAttribute("aria-selected", "false");
  tweaksTab.tabIndex = -1;
  checksTab.setAttribute("aria-selected", "false");
  checksTab.tabIndex = -1;
  sideHead.addEventListener("keydown", (event) => {
    const tabs = [commentsTab, tweaksTab, checksTab];
    const at = tabs.indexOf(doc.activeElement as HTMLButtonElement);
    if (at < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    const next = event.key === "ArrowRight" ? (at + 1) % tabs.length : event.key === "ArrowLeft" ? (at + tabs.length - 1) % tabs.length : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : -1;
    if (next < 0) return;
    event.preventDefault();
    tabs[next]!.click();
    tabs[next]!.focus();
  });
  sideHead.append(commentsTab, tweaksTab, checksTab);
  const commentsPane = el("div", "dc-pane");
  commentsPane.id = "dc-pane-review";
  commentsPane.setAttribute("role", "tabpanel");
  commentsPane.setAttribute("aria-labelledby", commentsTab.id);
  const commentsBar = el("div", "dc-pane-bar");
  const reviewLine = el("div", "dc-review");
  commentsBar.append(resolvedToggle, reviewLine);
  const sideList = el("div", "dc-side-list");
  const sideFoot = el("div", "dc-side-foot");
  const sendButton = button("", "send", () => void sendComments(), "dc-btn dc-primary");
  sendButton.dataset.testid = "design-canvas-send";
  const sendLabel = el("span");
  sendButton.append(sendLabel);
  // A split button: the main part sends, the caret picks which agent gets it.
  const sendCaret = button("", "chevron", () => void toggleSendMenu(), "dc-btn dc-primary dc-caret");
  sendCaret.setAttribute("aria-label", t("sendMenu"));
  sendCaret.dataset.testid = "design-canvas-send-menu";
  sendCaret.setAttribute("aria-haspopup", "menu");
  sendCaret.setAttribute("aria-expanded", "false");
  const sendSplit = el("div", "dc-split");
  sendSplit.append(sendButton, sendCaret);
  const sendHint = el("span", "dc-hint");
  sideFoot.append(sendSplit, sendHint);
  commentsPane.append(commentsBar, sideList, sideFoot);
  const tweaksPane = el("div", "dc-pane");
  tweaksPane.dataset.testid = "design-canvas-tweaks";
  tweaksPane.id = "dc-pane-tweaks";
  tweaksPane.setAttribute("role", "tabpanel");
  tweaksPane.setAttribute("aria-labelledby", tweaksTab.id);
  const tweakList = el("div", "dc-side-list dc-tweaks");
  const tweakFoot = el("div", "dc-side-foot dc-tweak-foot");
  // One primary action in the first slot (Apply once a value changed, else asking for tweaks); the rest are text buttons below it.
  const tweakActions = el("div", "dc-row dc-tweak-actions");
  const tweakQuiet = el("div", "dc-tweak-quiet");
  const resetButton = button(t("resetTweaks"), "reopen", () => void resetTweaks(), "dc-btn dc-ghost");
  const applyButton = button(t("applyTweaks"), "sparkles", () => void applyTweaks(), "dc-btn dc-primary");
  const suggestButton = button(t("suggestTweaks"), "sparkles", () => void suggestTweaks(), "dc-btn dc-primary");
  const tweakHint = el("span", "dc-hint");
  tweakFoot.append(tweakActions, tweakQuiet, tweakHint);
  tweaksPane.append(tweakList, tweakFoot);
  const checksPane = el("div", "dc-pane");
  checksPane.dataset.testid = "design-canvas-checks";
  checksPane.id = "dc-pane-checks";
  checksPane.setAttribute("role", "tabpanel");
  checksPane.setAttribute("aria-labelledby", checksTab.id);
  checksPane.hidden = true;
  const checksBar = el("div", "dc-pane-bar dc-checks-bar");
  // Said politely, so a screen reader hears that the checks are running or what they found without being moved.
  const checksStatus = el("div", "dc-checks-status");
  checksStatus.setAttribute("role", "status");
  const checksAsk = el("div", "dc-checks-ask");
  checksBar.append(checksStatus);
  const checksList = el("div", "dc-side-list dc-checks");
  checksPane.append(checksBar, checksAsk, checksList);
  const sideInner = el("div", "dc-side-inner");
  sideInner.append(sideHead, commentsPane, tweaksPane, checksPane);
  side.append(sideInner);
  body.append(stage, side);
  // The bar across the top of the read-only look at the pages before a round (see "Looking before a round" below).
  const lookBar = el("div", "dc-look");
  lookBar.hidden = true;
  lookBar.setAttribute("role", "region");
  lookBar.dataset.testid = "design-canvas-look";
  root.append(toolbar, lookBar, body);
  host.append(root);

  // ---- State -------------------------------------------------------------------------------

  let destroyed = false;
  let list: DesignList | null = null;
  let slug: string | null = options.initialSlug;
  let design: DesignView | null = null;
  let comments: Comment[] = [];
  const boards = new Map<string, Board>();
  let view: View = { x: 48, y: 48, zoom: 1 };
  let userMoved = false;
  let mode: CanvasMode = "move";
  /** Undo and Redo, per design: an edit made in one design is never replayed on another. */
  const histories = new Map<string, { undo: UndoEntry[]; redo: UndoEntry[] }>();
  /** Moves waiting to be merged and written, each with the design it was made in. */
  const pendingMoves = new Map<string, { slug: string; board: Board; dcId: string; before: MoveStyle; after: MoveStyle; timer: ReturnType<typeof setTimeout> }>();
  let unmovableToastAt = 0;
  let guides = false;
  let showResolved = false;
  let sideTab: SideTab = "comments";
  let sideManual: boolean | null = options.initialSide ?? null;
  /** The pin colour of comments not sent yet. */
  let pinPaint = options.pinColor ?? "";
  /** The design's comments as rounds, from the worker; null until it answered (or where it cannot). */
  let rounds: { slug: string; data: CommentRounds } | null = null;
  let roundsKey = "";
  /** dc.rounds could not be read: the Review tab keeps its plain sections. */
  let roundsFailed = false;
  /** The pages kept before each request (worker/snapshots.ts), for the rounds' See before and Restore; null until read. */
  let snapshots: { slug: string; list: SnapshotInfo[] } | null = null;
  /**
   * The read-only look at the pages as they were before a round, or null. While it lasts `design` and `tweakValues` are the
   * snapshot's, and the live ones wait here; nothing the canvas writes (a move, a comment, a tweak, a send) can happen.
   */
  let looking: {
    slug: string;
    id: string;
    /** The round the snapshot came before, or null for the pages a restore replaced. */
    round: number | null;
    live: DesignView | null;
    liveTweaks: TweakValues;
    /** The newest design the poll read meanwhile, shown again when the look ends. */
    latest: DesignView | null;
    /** The tool in use before the look, which Back to now goes back to. */
    returnMode: CanvasMode;
    differs: Map<string, "differs" | "gone">;
    /** The tweak values then and now differ: tweaks.css (part of the snapshot) is made from them, so the pages may look different. */
    tweaksDiffer: boolean;
  } | null = null;
  let opening = false;
  /** The snapshot a Restore was asked for and is waiting to be confirmed, and whether one is running. */
  let restoreAsk: string | null = null;
  let restoring = false;
  /** Artboards the agent changed since the person last looked, with the timer that drops each tag. */
  const changedBoards = new Map<string, ReturnType<typeof setTimeout>>();
  /** Comments the agent resolved since the person last opened the design, and when that stops being news. */
  let resolvedNews = 0;
  let resolvedNewsTimer: ReturnType<typeof setTimeout> | null = null;
  /** The design (and its version) the worker was last told was opened. */
  let openedMark = "";
  let openedPending: { wanted: string; mark: string } | null = null;
  let openedTimer: ReturnType<typeof setTimeout> | null = null;
  let agoTimer: ReturnType<typeof setInterval> | null = null;
  let wsStatus: WorkspaceStatus | null = null;
  /** Set once a design's panel default has been applied, so later refreshes leave the panel alone. */
  let sideDecided = false;
  /** The tweak values on screen; ahead of the server's while a save is pending. */
  let tweakValues: TweakValues = {};
  /** A tweak change waiting to be saved: the design it was made in and the values as they were then. */
  let tweakSave: { timer: ReturnType<typeof setTimeout>; slug: string; values: TweakValues } | null = null;
  let tweakSaving: Promise<void> = Promise.resolve();
  /** Saves still running, per design: only that design's saved values wait for them. */
  const tweaksInFlight = new Map<string, number>();
  let tweaksRendered = "";
  /** The tweak whose elements the artboards are outlining, by its variable. */
  let tweakShown: string | null = null;
  let tweakDragging = false;
  /** The tweaks driving the element under the pointer on an artboard. */
  let tweakHoverNames: string[] = [];
  const tweakRows = new Map<string, { row: HTMLElement; uses: HTMLElement; tweak: Tweak }>();
  let menu: HTMLDivElement | null = null;
  /** The design whose name is being edited in the menu, and the one asking to be deleted. */
  let menuRenaming: string | null = null;
  let menuAsking: string | null = null;
  /** The actions of one design, opened from its row's ⋯ button. */
  let rowMenu: { slug: string; node: HTMLDivElement; anchor: HTMLElement } | null = null;
  let popover: { state: Popover; node: HTMLDivElement } | null = null;
  let agentStatus: AgentStatus = null;
  let sending = false;
  /** Requests to the agent from the Tweaks footer and the unreadable card, while each is on its way: a second click sends nothing. */
  let applyingTweaks = false;
  let askingTweaks = false;
  let askingFix = false;
  /** True once the person confirmed in the send sheet; before that the Send button keeps its label. */
  let sendConfirmed = false;
  let sentFlash = false;
  let sentFlashTimer: ReturnType<typeof setTimeout> | null = null;
  /** True once the agent has been seen idle (or working) since the last send: no more "waiting". */
  let settled = true;
  /** A working state was reported since the last send: the next idle is the agent finishing. */
  let sawWorking = false;
  /** A finish seen but not yet summarised: waits for the next comments refresh or 1.5 s. */
  let finishTimer: ReturnType<typeof setTimeout> | null = null;
  let agentTitle = "";
  /** The comments of the last send, for the "waiting / finished" chip. */
  let sentBatch: { slug: string; ids: Set<string> } | null = null;
  let finished: { text: string; tone: "success" | "warning" } | null = null;
  let finishedTimer: ReturnType<typeof setTimeout> | null = null;
  /** Comments resolved since the person last looked: shown with a New badge and a review line. */
  const unseen = new Set<string>();
  let reviewUntil = 0;
  let reviewTimer: ReturnType<typeof setTimeout> | null = null;
  /** Items that just moved between side-list sections, flashed once. */
  const flash = new Set<string>();
  /** While the agent draws a new design: the designs there were before, so the new one can be shown. */
  let expectingNew: Set<string> | null = null;
  let spaceHeld = false;
  /** The artboard whose page said Space is held; a page that is loaded again takes its Space with it, with no keyup. */
  let spaceBoard: Board | null = null;
  /** Space is held (here or in an artboard): a press and drag pans the canvas. Released with the key, or when the window loses focus. */
  function holdSpace(held: boolean): void {
    spaceHeld = held;
    if (held) {
      viewport.classList.add("dc-grab");
      world.classList.add("dc-panning");
      return;
    }
    if (mode === "hand") return;
    viewport.classList.remove("dc-grab");
    if (!drag) world.classList.remove("dc-panning");
  }
  let banner: HTMLDivElement | null = null;
  let unreadable: HTMLDivElement | null = null;
  let empty: HTMLDivElement | null = null;
  let modal: HTMLDivElement | null = null;
  /** Undoes what made the new-design dialog modal (editor/modal.ts), focus back to what opened it. */
  let releaseModal = () => {};
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let layoutQueued = false;
  applyPinColor();

  // ---- Small helpers -----------------------------------------------------------------------

  /** The error toast on screen, which a plain one must not replace; plain ones wait their turn behind it. */
  let toastError: HTMLElement | null = null;
  const toastQueue: Array<Parameters<typeof toast>> = [];

  /** Plays a toast's exit, then removes it; the 150 ms timer covers an exit that never reports its end. */
  function leave(node: HTMLElement): void {
    if (node.classList.contains("dc-leaving")) return;
    node.classList.add("dc-leaving");
    node.toggleAttribute("inert", true);
    const drop = () => node.remove();
    node.addEventListener("animationend", (event) => {
      if (event.target === node) drop();
    });
    setTimeout(drop, 150);
  }

  /** Errors stay until dismissed; the rest last longer the longer they are, and wait while the pointer is on them. */
  function toast(message: string, opts: { error?: boolean; ok?: boolean; sticky?: boolean; action?: { label: string; run: () => void } } = {}): void {
    if (toastError?.isConnected && !opts.error) {
      toastQueue.push([message, opts]);
      if (toastQueue.length > 3) toastQueue.shift();
      return;
    }
    // A toast already on screen is replaced at once; the new one dips in rather than sliding up again.
    const replacing = !!root.querySelector(".dc-toast:not(.dc-leaving)");
    root.querySelectorAll(".dc-toast").forEach((old) => old.remove());
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = null;
    const node = el("div", opts.error ? "dc-toast dc-toast-error" : opts.ok ? "dc-toast dc-toast-ok" : "dc-toast");
    node.classList.toggle("dc-toast-swap", replacing);
    node.setAttribute("role", opts.error ? "alert" : "status");
    toastError = opts.error ? node : null;
    // A state shows as its icon (guide 5.10): danger for a failure, success for what went through.
    if (opts.error) node.insertAdjacentHTML("beforeend", icon("octagon"));
    else if (opts.ok) node.insertAdjacentHTML("beforeend", icon("circleCheck"));
    // The live region goes in empty and gets its text a moment later, so screen readers announce it.
    const text = el("span", "dc-toast-text");
    node.append(text);
    const close = () => {
      if (node.classList.contains("dc-leaving")) return;
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = null;
      leave(node);
      if (toastError === node) toastError = null;
      const next = toastQueue.shift();
      if (next && !root.querySelector(".dc-toast:not(.dc-leaving)")) toast(...next);
    };
    if (opts.action) {
      const { run } = opts.action;
      node.append(button(opts.action.label, null, () => {
        close();
        run();
      }));
    }
    if (opts.error || opts.sticky || message.length > 90) node.append(button(t("dismiss"), "close", close, "dc-btn dc-icon"));
    node.addEventListener("pointerdown", (event) => event.stopPropagation());
    viewport.append(node);
    win!.setTimeout(() => {
      // A failure leads with its first sentence in the danger ink ("Couldn't save the move."), then what to know.
      const stop = opts.error ? message.indexOf(". ") : -1;
      if (stop > 0) text.append(el("span", "dc-toast-lead", message.slice(0, stop + 1)), message.slice(stop + 1));
      else text.textContent = message;
    }, 50);
    if (opts.error || opts.sticky) return;
    let remaining = Math.min(9000, Math.max(opts.action ? 6000 : 3500, 1800 + 55 * message.length));
    let startedAt = 0;
    const run = () => {
      if (node.classList.contains("dc-leaving")) return;
      startedAt = Date.now();
      toastTimer = setTimeout(close, remaining);
    };
    node.addEventListener("mouseenter", () => {
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = null;
      remaining = Math.max(1500, remaining - (Date.now() - startedAt));
    });
    node.addEventListener("mouseleave", run);
    run();
  }

  api.onNoSnapshot = () => toast(t("noSnapshot"));

  function fail(error: unknown): void {
    // Orca: closing the send sheet is not an error.
    if ((error as { cancelled?: boolean } | null)?.cancelled) return;
    toast(describeFailure(error), { error: true });
  }

  function post(board: Board, message: RuntimeCommand): void {
    // A frame that navigated by itself is not the design's page: it is sent nothing.
    if (board.left) return;
    board.frame?.contentWindow?.postMessage({ mark: PROTOCOL_MARK, ...message }, "*");
  }

  function broadcast(message: RuntimeCommand): void {
    for (const board of boards.values()) if (board.ready) post(board, message);
  }

  function viewportSize(): { width: number; height: number } {
    return { width: viewport.clientWidth, height: viewport.clientHeight };
  }

  /** The widest the overlaying side panel gets (px); see `.dc-side` in the narrow-editor rule. */
  const SIDE_OVERLAY_PX = 300;

  /** The width of the canvas the floating side panel hides (0 when it docks beside the canvas or is shut). */
  function coveredWidth(): number {
    return sideOverlays() ? Math.min(SIDE_OVERLAY_PX, viewport.clientWidth) : 0;
  }

  /** The part of the canvas the person can see: Fit, zoom and reveal aim at it, not at what the panel covers. */
  function visibleSize(): { width: number; height: number } {
    const size = viewportSize();
    return { width: Math.max(1, size.width - coveredWidth()), height: size.height };
  }

  /**
   * Centres the dock in the visible part of the canvas and keeps it clear of the panel: when it does not fit,
   * − and + go first (the zoom menu has them), then guides, then Hand and Preview; when even that does not fit
   * it gives way to the header's zoom buttons.
   */
  function placeDock(): void {
    const covered = coveredWidth();
    stage.style.setProperty("--dc-covered", `${covered}px`);
    const room = viewport.clientWidth - covered - 16;
    let level = 0;
    dock.removeAttribute("data-compact");
    while (level < 3 && dock.offsetWidth > room) dock.dataset.compact = String(++level);
    const away = dock.offsetWidth > room;
    root.classList.toggle("dc-dock-away", away);
    for (const node of headZoom) node.hidden = !away;
  }

  /** A box inside a board's page, in viewport pixels. */
  function toScreen(boardId: string, rect: { x: number; y: number; width: number; height: number }) {
    const placed = boards.get(boardId)?.placed;
    if (!placed) return null;
    return {
      x: view.x + (placed.x + rect.x) * view.zoom,
      y: view.y + (placed.y + rect.y) * view.zoom,
      width: rect.width * view.zoom,
      height: rect.height * view.zoom,
    };
  }

  // ---- View --------------------------------------------------------------------------------

  let sentZoom = 0;
  let zoomQueued = false;
  function sendZoom(): void {
    zoomQueued = false;
    if (sentZoom === view.zoom) return;
    sentZoom = view.zoom;
    syncZoomFlags(true);
  }

  /** Tells each ready page the zoom and its press flags; `force` sends even when nothing changed, otherwise only changed flags go. */
  const sentFlags = new WeakMap<Board, string>();
  function syncZoomFlags(force = false): void {
    for (const board of boards.values()) {
      if (!board.ready) continue;
      const message = zoomMessage(board) as { zoom: number; whole: boolean; open: boolean };
      const key = `${message.whole}:${message.open}`;
      if (!force && sentFlags.get(board) === key) continue;
      sentFlags.set(board, key);
      post(board, message as RuntimeCommand);
    }
  }

  /** The zoom plus how a press and a double-click on this board behave: whole board below 25 %, open when it is small on screen. */
  function zoomMessage(board: Board): RuntimeCommand {
    // Small means small both ways: a phone at 100 % on a wide editor is narrow but tall, and keeps text editing.
    const small =
      !!board.placed &&
      board.placed.width * view.zoom < viewport.clientWidth * BOARD_OPEN_SHARE &&
      board.placed.height * view.zoom < viewport.clientHeight * BOARD_OPEN_SHARE;
    return { type: "zoom", zoom: view.zoom, whole: view.zoom < WHOLE_BOARD_ZOOM, open: small };
  }

  /** Below this width on screen a page's error has no room for its words: the label's mark says the page is broken, and its tip says why. */
  const ERROR_TEXT_MIN_PX = 120;
  function sizeError(board: Board): void {
    board.error?.classList.toggle("dc-tiny", !!board.placed && board.placed.width * view.zoom < ERROR_TEXT_MIN_PX);
  }

  function applyView(): void {
    if (!zoomQueued && sentZoom !== view.zoom) {
      zoomQueued = true;
      win!.requestAnimationFrame(sendZoom);
    }
    world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
    // What is drawn in the world but must keep its size on screen (a page's error) reads the zoom from here.
    world.style.setProperty("--dc-zoom", String(view.zoom));
    zoomLabel.textContent = `${Math.round(view.zoom * 100)}%`;
    zoomLabel.setAttribute("aria-label", t("zoomReset", { percent: String(Math.round(view.zoom * 100)) }));
    // The dots travel with the canvas, and vanish once they would be a haze.
    const dots = 20 * view.zoom;
    viewport.style.backgroundImage = dots < 8 ? "none" : "";
    viewport.style.backgroundSize = `${dots}px ${dots}px`;
    viewport.style.backgroundPosition = `${view.x}px ${view.y}px`;
    for (const board of boards.values()) {
      board.label.style.transform = `scale(${1 / view.zoom})`;
      sizeError(board);
    }
    placeHeadings();
    queueLabels();
    queueMounts();
    positionPopover();
  }

  /** Group headings: drawn at a constant size on screen, never wider than the room before the next heading in the row. */
  let headings: Array<{ node: HTMLElement; at: GroupHeading }> = [];
  function placeHeadings(): void {
    for (const { node, at } of headings) {
      node.style.transform = `scale(${1 / view.zoom})`;
      let next: number | undefined;
      for (const other of headings) if (other.at !== at && Math.abs(other.at.y - at.y) < 1 && other.at.x > at.x && (next === undefined || other.at.x < next)) next = other.at.x;
      node.style.maxWidth = next === undefined ? "" : `${Math.max(48, (next - at.x) * view.zoom - LABEL_GAP)}px`;
    }
  }

  function renderHeadings(sizes: BoardSize[], placed: Placed[], space: number): void {
    for (const { node } of headings) node.remove();
    headings = groupHeadings(sizes, placed, space).map((at) => {
      const node = el("div", "dc-group-head");
      node.textContent = `${at.group} · ${at.count}`;
      node.title = node.textContent;
      // The heading's bottom edge sits one label space above its row, where the board labels start.
      node.style.left = `${at.x}px`;
      node.style.top = `${at.y + space - 20}px`;
      world.append(node);
      return { node, at };
    });
    placeHeadings();
  }

  function setView(next: View, byUser: boolean): void {
    view = next;
    if (byUser) userMoved = true;
    applyView();
  }

  // ---- Camera glide ------------------------------------------------------------------------
  // Programmatic jumps (a comment, an artboard label, a page, Fit) glide to their view. The person's own
  // input takes the view back: a press, wheel, key or resize cancels the glide (see the listeners below).

  let gliding = false;
  /** Ends the glide in progress without arriving. `user` is true when the person's input ended it. */
  let cancelGlide: ((user: boolean) => void) | null = null;

  /** The person's input (press, wheel, key, resize) takes the view back from a glide. */
  function stopGlide(): void {
    cancelGlide?.(true);
  }

  /**
   * Moves to `next` over `ms`, easing out. Zoom is interpolated in log space, so the steps look even.
   * A jump of more than four viewports crossfades instead, since a long glide loses the place.
   * Reduced motion jumps. `onDone` runs when the view arrives. `onCancel` runs when the person's input
   * stops the glide, so the caller can still finish what the glide was for; a glide replaced by another
   * glide runs neither.
   */
  function glide(next: View, ms = 240, onDone?: () => void, onCancel?: () => void): void {
    cancelGlide?.(false);
    if (win?.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setView(next, true);
      onDone?.();
      return;
    }
    const from = view;
    const { width } = viewportSize();
    const far = Math.hypot(next.x - from.x, next.y - from.y) > 4 * width;
    gliding = true;
    let frame = 0;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const arrive = () => {
      cancelGlide = null;
      gliding = false;
      world.style.transition = "";
      world.style.opacity = "";
      setView(next, true);
      onDone?.();
    };
    cancelGlide = (user) => {
      win!.cancelAnimationFrame(frame);
      for (const timer of timers) clearTimeout(timer);
      cancelGlide = null;
      gliding = false;
      world.style.transition = "";
      world.style.opacity = "";
      queueLabels();
      if (user) onCancel?.();
    };
    if (far) {
      // Dips to 60 % and back, with the jump at the bottom of the dip.
      world.style.transition = "opacity 80ms ease-out";
      world.style.opacity = "0.6";
      timers.push(setTimeout(() => {
        setView(next, true);
        world.style.opacity = "1";
      }, 80));
      timers.push(setTimeout(arrive, 160));
      return;
    }
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - start) / ms));
      if (t >= 1) {
        arrive();
        return;
      }
      const e = 1 - (1 - t) ** 4;
      setView({
        x: from.x + (next.x - from.x) * e,
        y: from.y + (next.y - from.y) * e,
        zoom: from.zoom * (next.zoom / from.zoom) ** e,
      }, true);
      frame = win!.requestAnimationFrame(step);
    };
    frame = win!.requestAnimationFrame(step);
  }

  /** True from a design's first layout until its stage has stopped changing size (and the person has not moved the view). */
  let openFitSettling = false;
  let openFitTimer: ReturnType<typeof setTimeout> | null = null;
  const OPEN_FIT_SETTLE_MS = options.fitSettleMs ?? 600;
  function holdOpenFit(): void {
    openFitSettling = true;
    if (openFitTimer) clearTimeout(openFitTimer);
    openFitTimer = setTimeout(() => (openFitSettling = false), OPEN_FIT_SETTLE_MS);
  }

  /** The Fit button glides; afterwards the view follows the window again, as Fit always did. */
  function fitGlide(): void {
    const { width, height } = visibleSize();
    glide(fitView(contentBounds(), width, height - DOCK_RESERVE), 240, () => {
      userMoved = false;
    });
  }

  function contentBounds() {
    const rects: Rect[] = [...boards.values()].flatMap((board) => (board.placed ? [board.placed] : []));
    // The headings sit above the labels, so the content reaches up to them (bounds adds the label height itself).
    for (const { at } of headings) rects.push({ x: at.x, y: at.y + LABEL_HEIGHT, width: 1, height: 1 });
    return bounds(rects);
  }

  function fit(): void {
    stopGlide();
    const { width, height } = visibleSize();
    setView(fitView(contentBounds(), width, height - DOCK_RESERVE), false);
    userMoved = false;
  }

  function zoomStep(direction: 1 | -1): void {
    stopGlide();
    const { width, height } = visibleSize();
    setView(zoomAt(view, stepZoom(view.zoom, direction), width / 2, height / 2), true);
  }

  function zoomTo100(): void {
    stopGlide();
    const { width, height } = visibleSize();
    setView(zoomAt(view, 1, width / 2, height / 2), true);
  }

  function wheel(deltaX: number, deltaY: number, zoom: boolean, px: number, py: number): void {
    if (zoom) {
      // A mouse notch reports 100 to 120 units, and a step of 60 zoomed by 1.82 times; a step is capped at 12, so a notch zooms by about 13%. A trackpad's small steps are not changed.
      const step = Math.max(-12, Math.min(12, deltaY));
      setView(zoomAt(view, view.zoom * Math.exp(-step * 0.01), px, py), true);
    } else {
      setView({ ...view, x: view.x - deltaX, y: view.y - deltaY }, true);
    }
  }

  let settledLayout: ({ key: string; vw: number; sized: boolean } & SettledLayout) | null = null;

  function relayout(): void {
    layoutQueued = false;
    if (!design?.manifest) return;
    const order = design.artboards.map((artboard) => boards.get(artboard.id)).filter((b): b is Board => !!b);
    const boardSizes = order.map((board) => ({
        id: board.view.id,
        width: board.view.width,
        height: board.height,
        ...(board.view.group !== undefined ? { group: board.view.group } : {}),
        ...(board.view.x !== undefined && board.view.y !== undefined ? { x: board.view.x, y: board.view.y } : {}),
      }));
    // The wrap follows the editor's full width, never the side panel's: opening or closing it must not change the columns.
    const full = host.clientWidth;
    const { width: viewW, height: vh } = viewportSize();
    const vw = full > 0 ? Math.max(full, viewW) : viewW;
    // The wrap and the label space are settledLayout once per set of boards (and widths); a zoom, a mode or Fit never moves a board.
    const key = boardSizes.map((b) => `${b.id}:${b.width}:${b.group ?? ""}`).join("|");
    // A window or side-panel resize of more than 25 % wraps again; a zoom never does.
    const resized = settledLayout?.sized && vw > 0 && Math.abs(vw - settledLayout.vw) / settledLayout.vw > 0.25;
    if (!settledLayout || settledLayout.key !== key || (!settledLayout.sized && vw > 0 && vh > 0) || resized) {
      if (!settledLayout || settledLayout.key !== key) holdOpenFit();
      settledLayout = { key, vw, sized: vw > 0 && vh > 0, ...settleLayout(boardSizes, vw, vh) };
    }
    laidOutSpace = settledLayout.labelSpace;
    const placed = layoutBoards(boardSizes, settledLayout.maxRow, laidOutSpace);
    renderHeadings(boardSizes, placed, laidOutSpace);
    for (const rect of placed) {
      const board = boards.get(rect.id);
      if (!board) continue;
      board.placed = rect;
      Object.assign(board.wrap.style, {
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${board.liveWidth ?? rect.width}px`,
        height: `${rect.height}px`,
      });
      if (board.frame) board.frame.style.height = `${rect.height}px`;
      if (board.idle) board.idle.style.height = `${rect.height}px`;
    }
    if (!userMoved) fit();
    else applyView();
    labelAll();
    syncZoomFlags();
    updateMounts();
    hintBoards();
  }

  /** One hint per design per session: a big design shows thumbnails, and nothing else says how to open one. */
  const hinted = new Set<string>();
  function hintBoards(): void {
    if (!slug || hinted.has(slug) || boards.size <= 4 || !boards.size || [...boards.values()].some((b) => !b.placed)) return;
    hinted.add(slug);
    toast(t("boardsHint"));
  }

  function queueLayout(): void {
    if (layoutQueued) return;
    layoutQueued = true;
    win!.requestAnimationFrame(relayout);
  }

  // ---- Boards ------------------------------------------------------------------------------

  /** The status text and its action take this much room beyond their text: gaps, the icon and the button's padding and border. */
  const STATUS_ICON_PX = 14;
  const STATUS_CHROME_PX = 14;

  /** A board's label, drawn once and patched in place, so focus on its name or Reload survives a zoom. */
  function buildLabelNodes(): LabelNodes {
    const name = el("button", "dc-board-name");
    name.type = "button";
    const status = el("span", "dc-board-status");
    status.insertAdjacentHTML("beforeend", icon("alert"));
    const statusText = el("span", "");
    status.append(statusText);
    const reload = el("button", "dc-board-reload");
    reload.type = "button";
    const reloadIcon = el("span", "dc-board-reload-icon");
    reloadIcon.innerHTML = icon("alert");
    const reloadText = el("span", "");
    reload.append(reloadIcon, reloadText);
    const badge = el("span", "dc-count");
    const changed = el("span", "dc-changed", t("changedTag"));
    changed.hidden = true;
    const position = el("span", "dc-variant-pos");
    position.hidden = true;
    const size = el("button", "dc-board-size");
    size.type = "button";
    size.setAttribute("aria-haspopup", "menu");
    size.setAttribute("aria-expanded", "false");
    return { name, status, statusText, reload, reloadIcon, reloadText, badge, size, changed, position };
  }

  function placedNow(): Placed[] {
    return [...boards.values()].flatMap((board) => (board.placed ? [board.placed] : []));
  }

  /** The label form every board of a row shares, by the row's top edge; kept up to date by `labelAll`. */
  const rowCaps = new Map<number, ReturnType<typeof rowLabelCap>>();
  const rowOf = (board: Board): number => Math.round(board.placed?.y ?? 0);

  /** Fits every label, then once more where a row's shared form changed. */
  function labelAll(measure = labelMeasurer(), onlyStale = false): void {
    // Stale = fitted at another zoom, or in another space (a neighbour moved, a badge or the grip came): the form follows the layout, not when it was last measured.
    for (const board of boards.values()) if (!onlyStale || board.labelZoom !== view.zoom || board.labelSpace !== labelSpaceKey(board)) boardLabel(board, measure);
    const rows = new Map<number, BoardLabelFit[]>();
    for (const board of boards.values()) {
      if (!board.fit) continue;
      const key = rowOf(board);
      rows.set(key, [...(rows.get(key) ?? []), board.fit]);
    }
    const changed = new Set<number>();
    for (const [key, fits] of rows) {
      const cap = rowLabelCap(fits);
      const was = rowCaps.get(key);
      if (!was || was.mode !== cap.mode || was.size !== cap.size) changed.add(key);
      rowCaps.set(key, cap);
    }
    for (const key of [...rowCaps.keys()]) if (!rows.has(key)) rowCaps.delete(key);
    for (const board of boards.values()) if (changed.has(rowOf(board))) boardLabel(board, measure);
  }

  /** What a label's width depends on besides its text, in one string. */
  function labelSpaceKey(board: Board): string {
    const reserved = (board.tweakCounts ? BADGE_SPACE : 0) + (mode === "move" ? GRIP_SPACE : 0) + (changedBoards.has(board.view.id) ? CHANGED_SPACE : 0) + (groupOf(board.view) ? POSITION_SPACE : 0);
    return `${reserved}|${labelRoom((board.liveWidth ?? board.view.width) * view.zoom, nextLabelPx(placedNow(), board.view.id, view.zoom))}`;
  }

  /** The artboards of this one's group in manifest order, when it shares the group with others; else null. */
  function groupOf(artboard: ArtboardView): ArtboardView[] | null {
    if (!artboard.group) return null;
    const mates = design?.artboards.filter((candidate) => candidate.group === artboard.group) ?? [];
    return mates.length > 1 && mates.some((mate) => mate.id === artboard.id) ? mates : null;
  }

  function boardLabel(board: Board, measure = labelMeasurer()): void {
    const { view: artboard, nodes } = board;
    const group = artboard.group || undefined;
    const width = board.liveWidth ?? artboard.width;
    const size = artboard.height
      ? `${width} × ${artboard.height}`
      : board.cropped
        ? `${width} × ${t("heightCapped")} · ${t("cropped")}`
        : `${width}`;
    const onScreen = width * view.zoom;
    const numberOnly = onScreen < NUMBER_ONLY_PX;
    // Orca: the tooltip always names every part, group included (the group is drawn as a heading above its row).
    board.label.title = [artboard.title, size, group].filter(Boolean).join(" · ");
    const stuck = board.view.html === null ? "broken" : board.stalled ? "stalled" : null;
    const statusText = t(stuck === "broken" ? "boardUnreadable" : "boardNotResponding");
    const reloadLabel = t(stuck === "broken" ? "boardReload" : "boardReloadPage");
    // The status takes its width before the title is fitted; when it does not fit, or the artboard is too small for words, only the alert icon shows.
    const fullStatus = stuck ? LABEL_GAP + STATUS_ICON_PX + 6 + measure(statusText) + LABEL_GAP + measure(reloadLabel) + STATUS_CHROME_PX : 0;
    // In the look at earlier pages the tag says how the page differs from now (the label keeps its size at any zoom); the agent's
    // "Changed" tags are about the pages now, so they wait.
    const lookTag = looking ? looking.differs.get(artboard.id) : undefined;
    const tagged = looking ? !!lookTag : changedBoards.has(artboard.id);
    const reserved = (board.tweakCounts ? BADGE_SPACE : 0) + (mode === "move" ? GRIP_SPACE : 0) + (tagged ? CHANGED_SPACE : 0) + (groupOf(artboard) ? POSITION_SPACE : 0);
    // Orca: a label takes at least LABEL_MIN_PX, overflowing into the gap, but stops short of the next label in its row.
    const nextPx = nextLabelPx(placedNow(), artboard.id, view.zoom);
    // A tagged board with no label after it (the last in its row) may run on into the empty space, so a few letters of its name still show beside the tag.
    const room = Math.max(tagged && nextPx === undefined ? TAGGED_NAME_PX : 0, labelRoom(onScreen, nextPx) - reserved - LABEL_PAD);
    const statusShape = stuck ? (numberOnly || fullStatus > room ? "icon" : "full") : null;
    let nameText: string;
    let showSize = false;
    let hideName = false;
    if (statusShape === "icon") {
      nameText = artboard.title;
    } else {
      const index = design?.artboards.findIndex((candidate) => candidate.id === artboard.id) ?? -1;
      const fitted = fitBoardLabel(
        { title: artboard.title, size },
        statusShape === "full" ? room - fullStatus : room,
        measure,
        String(index + 1),
        tagged ? LABEL_MIN_CHARS_TAGGED : LABEL_MIN_CHARS,
      );
      // Too little room for the title: only the board's number; too little for that: nothing, but the label stays focusable.
      board.fit = fitted;
      // One form per row: the row's poorest board decides whether the rest show words, a number or nothing, and the size.
      const cap = rowCaps.get(rowOf(board));
      const mode = cap && FORM_RANK[cap.mode] < FORM_RANK[fitted.mode] ? cap.mode : fitted.mode;
      nameText = mode === "text" ? (fitted as { title: string }).title : mode === "number" ? String(index + 1) : artboard.title;
      showSize = mode === "text" && fitted.mode === "text" && fitted.size && (cap?.size ?? true);
      hideName = mode === "hidden";
    }
    nodes.name.textContent = nameText;
    nodes.name.setAttribute("aria-label", artboard.title);
    nodes.name.classList.toggle("dc-sr", statusShape === "icon" || hideName);
    board.label.classList.toggle("dc-label-off", hideName && !stuck);
    nodes.status.hidden = statusShape !== "full";
    nodes.status.classList.toggle("dc-broken", stuck === "broken");
    nodes.statusText.textContent = statusText;
    nodes.reload.hidden = !stuck;
    nodes.reload.classList.toggle("dc-icon-only", statusShape === "icon");
    nodes.reload.title = `${statusText} · ${reloadLabel}`;
    if (statusShape === "icon") nodes.reload.setAttribute("aria-label", nodes.reload.title);
    else nodes.reload.removeAttribute("aria-label");
    nodes.reload.setAttribute("aria-busy", String(board.reloading));
    nodes.reloadText.textContent = board.reloading ? t("reloading") : reloadLabel;
    nodes.reloadText.hidden = statusShape === "icon";
    nodes.reloadIcon.hidden = statusShape !== "icon";
    // The count of what the hovered tweak drives sits by the name; only a page that reported its tweaks shows one.
    nodes.badge.hidden = !board.tweakCounts;
    if (board.tweakCounts) {
      const n = tweakShown ? board.tweakCounts[tweakShown] ?? 0 : 0;
      nodes.badge.textContent = String(n);
      nodes.badge.classList.toggle("dc-on", n > 0);
    }
    nodes.changed.hidden = !tagged || hideName || statusShape === "icon";
    nodes.changed.textContent = t(lookTag === "gone" ? "lookBoardGone" : lookTag ? "lookBoardDiffers" : "changedTag");
    if (lookTag) nodes.changed.setAttribute("aria-label", t(lookTag === "gone" ? "lookBoardGoneLabel" : "lookBoardDiffersLabel", { title: artboard.title }));
    else nodes.changed.removeAttribute("aria-label");
    const mates = groupOf(artboard);
    nodes.position.hidden = !mates || hideName || statusShape === "icon";
    if (mates) {
      nodes.position.textContent = t("variantPosition", { n: String(mates.findIndex((mate) => mate.id === artboard.id) + 1), total: String(mates.length) });
      nodes.position.title = t("variantPositionTip", { n: String(mates.findIndex((mate) => mate.id === artboard.id) + 1), total: String(mates.length), group: mates[0]!.group ?? "" });
    }
    nodes.size.hidden = !showSize;
    nodes.size.textContent = size;
    nodes.size.setAttribute("aria-label", t("sizeMenuTip", { title: artboard.title, size }));
    nodes.size.title = t("sizeMenuTip", { title: artboard.title, size });
    board.labelZoom = view.zoom;
    board.labelSpace = labelSpaceKey(board);
  }

  async function reloadBoard(board: Board): Promise<void> {
    if (board.view.html === null) {
      if (board.reloading) return;
      const id = board.view.id;
      const slugNow = slug;
      board.reloading = true;
      boardLabel(board);
      await loadDesign();
      if (slug !== slugNow) return;
      board.reloading = false;
      const after = boards.get(id);
      if (!after) {
        toast(t("artboardGone"));
        return;
      }
      boardLabel(after);
      if (after.view.html === null) toast(t("boardStillUnreadable"), { error: true });
      return;
    }
    board.stalled = false;
    loadFrame(board, true);
    boardLabel(board);
  }

  let measureContext: CanvasRenderingContext2D | null = null;
  /** Measured widths by font and text, so a title is measured once however often its label is fitted. */
  const labelWidths = new Map<string, number>();
  /** A measure function for label text. The font is set once for the batch, not per measurement. */
  function labelMeasurer(): (text: string) => number {
    measureContext ??= doc.createElement("canvas").getContext("2d");
    const font = `600 13px ${win!.getComputedStyle(root).fontFamily || "system-ui"}`;
    if (measureContext) measureContext.font = font;
    return (text) => {
      const key = `${font}\u0000${text}`;
      const known = labelWidths.get(key);
      if (known !== undefined) return known;
      const width = measureContext ? measureContext.measureText(text).width : text.length * 7;
      if (labelWidths.size > 5000) labelWidths.clear();
      labelWidths.set(key, width);
      return width;
    };
  }

  /** The placeholder shimmers while a page loads; it stops once the page is ready, stalled or unreadable. */
  function markLoad(board: Board): void {
    board.wrap.classList.toggle("dc-loading", board.view.html !== null && !!board.frame && !board.ready && !board.stalled);
  }

  /** A page that leaves again this soon after the design was loaded again for leaving is left as it is (a page that refreshes itself does this every time). */
  const LEAVE_AGAIN_MS = 10_000;
  /** A page that sizes itself by its frame answers a resize within this long; a growth by the same amount later is new content. */
  const LOOP_MS = 2000;
  /** The page's "loaded" message follows its frame's load; this long is allowed for it to arrive. */
  const LOADED_AFTER_LOAD_MS = 1000;

  /**
   * The frame shows something other than the page the canvas set: a script, a meta refresh or a link took it elsewhere,
   * or the page loaded itself again. Its messages stop counting, and the design is loaded again, unless this page left
   * straight after the last time, when the board stays with its Reload button rather than looping.
   */
  function leftDesign(board: Board): void {
    if (board.left) return;
    board.left = true;
    board.ready = false;
    stopStall(board);
    const now = Date.now();
    if (board.leftAt && now - board.leftAt < LEAVE_AGAIN_MS) {
      board.stalled = true;
      markLoad(board);
      boardLabel(board);
      renderChecks();
      return;
    }
    board.leftAt = now;
    void reloadBoard(board);
  }

  /**
   * The canvas sets a page once, and that page's frame loads once, and its runtime says so ("loaded"). A second load is
   * another document; so is a load that the runtime never answers (a page that navigated before it finished loading).
   */
  function frameLoaded(board: Board, frame: HTMLIFrameElement): void {
    if (board.frame !== frame || board.left) return;
    board.loads++;
    if (board.loads > 1) {
      leftDesign(board);
      return;
    }
    const token = board.token;
    setTimeout(() => {
      if (board.frame === frame && board.token === token && !board.pageLoaded) leftDesign(board);
    }, LOADED_AFTER_LOAD_MS);
  }

  function stopStall(board: Board): void {
    if (board.stallTimer) clearTimeout(board.stallTimer);
    board.stallTimer = null;
    board.stalled = false;
  }

  function watchStall(board: Board): void {
    stopStall(board);
    board.stallTimer = setTimeout(() => {
      board.stallTimer = null;
      if (board.ready || board.view.html === null) return;
      board.stalled = true;
      markLoad(board);
      boardLabel(board);
      renderChecks();
    }, STALL_MS);
  }

  /** The label space the current layout was made with. */
  let laidOutSpace = 0;
  let labelsQueued = false;
  function queueLabels(): void {
    if (labelsQueued) return;
    labelsQueued = true;
    win!.requestAnimationFrame(() => {
      labelsQueued = false;
      // A glide re-fits the labels once, when it arrives: doing it on every frame is the cost it avoids.
      if (gliding) return;
      // One measurer for the whole pass: the font is read once, and titles measured once are cached.
      const measure = labelMeasurer();
      labelAll(measure, true);
    });
  }

  /** Reloads the page of a mounted board. An off-screen board only keeps its new content, to load when it comes into range. */
  function loadFrame(board: Board, mount = false): void {
    board.error?.remove();
    board.error = null;
    if (board.view.html === null) {
      stopStall(board);
      board.frame?.remove();
      board.frame = null;
      board.idle?.remove();
      board.idle = null;
      board.ready = false;
      const error = el("div", "dc-board-error");
      // The text sits in its own box, which the stylesheet keeps at a readable size on screen at any zoom.
      error.append(el("span", "dc-board-error-text", board.view.error ? describePageError(board.view.error) : t("pageMissing")));
      board.error = error;
      sizeError(board);
      board.wrap.append(error);
      markLoad(board);
      return;
    }
    if (!board.frame && !mount) {
      showIdle(board);
      markLoad(board);
      return;
    }
    if (!board.frame) {
      board.idle?.remove();
      board.idle = null;
      const frame = el("iframe", "dc-board-frame");
      // No allow-same-origin: the design runs in an opaque origin and cannot reach Paseo. No allow-modals:
      // nothing uses alert or confirm, and a page must not interrupt the editor with them.
      frame.setAttribute("sandbox", "allow-scripts");
      frame.title = board.view.title;
      frame.style.width = `${board.view.width}px`;
      if (board.placed) frame.style.height = `${board.placed.height}px`;
      frame.addEventListener("load", () => frameLoaded(board, frame));
      board.frame = frame;
    }
    if (spaceBoard === board) {
      spaceBoard = null;
      holdSpace(false);
    }
    board.ready = false;
    board.left = false;
    board.loads = 0;
    board.pageLoaded = false;
    // A page that is loaded again has not been asked for its checks, and whatever was asked of the old one is moot.
    board.checkAsked = null;
    if (board.checkTimer) clearTimeout(board.checkTimer);
    board.checkTimer = null;
    board.token = crypto.randomUUID().replace(/-/g, "");
    // A picture asked of the page before this load will never come: the new page does not know the request.
    for (const [id, waiting] of captures) {
      if (waiting.board !== board) continue;
      captures.delete(id);
      clearTimeout(waiting.timer);
      waiting.reject("reloaded");
    }
    // A new page is measured afresh: the height it reports is followed again.
    board.grownBy = 0;
    board.followStopped = false;
    // A new page starts with no text being typed in it, so the editing flag set by the old page no longer holds.
    board.editing = false;
    board.reloadWaiting = false;
    board.loadStartedAt = Date.now();
    board.frame.srcdoc = buildSrcdoc(board.view.html, board.token);
    // The frame joins the page after its document is set: a frame with no document yet reports a load of its own, empty one.
    if (!board.frame.isConnected) board.wrap.append(board.frame);
    watchStall(board);
    markLoad(board);
  }

  /** The empty sheet drawn where an off-screen page would be: same size, shadow and ring as the frame. */
  function showIdle(board: Board): void {
    if (!board.idle) {
      const idle = el("div", "dc-board-frame dc-board-idle");
      idle.setAttribute("aria-hidden", "true");
      board.idle = idle;
      board.wrap.append(idle);
    }
    board.idle.style.width = `${board.view.width}px`;
    board.idle.style.height = `${board.placed?.height ?? board.height}px`;
  }

  // ---- Which pages are alive ---------------------------------------------------------------
  // Only artboards in (or within a viewport of) the visible area run their page. The rest are empty
  // sheets, so a design of dozens of pages does not run them all at once. The range comes from the pan
  // and zoom already kept in `view`; a change of either is checked once per animation frame.

  let mountsQueued = false;
  let unmountTimer: ReturnType<typeof setTimeout> | null = null;
  /** The board whose page holds the person's selection (an element picked or being moved). */
  let selectedBoardId: string | null = null;
  /** Artboards a picture is being made of (Export PNG): their pages stay running until it is done. */
  const exporting = new Set<string>();
  /** The pictures asked of pages and not answered yet, by request id. */
  const captures = new Map<string, { board: Board; resolve(bytes: Uint8Array): void; reject(code: string): void; timer: ReturnType<typeof setTimeout> }>();

  function queueMounts(): void {
    if (mountsQueued) return;
    mountsQueued = true;
    win!.requestAnimationFrame(updateMounts);
  }

  /** A page the person is working in is never taken away, wherever the camera is. */
  function inUse(board: Board): boolean {
    if (board.editing || selectedBoardId === board.view.id) return true;
    if (popover?.state.boardId === board.view.id) return true;
    if (exporting.has(board.view.id)) return true;
    // A previewed tweak outlines what it drives on the pages that have such elements.
    return !!tweakShown && (board.tweakCounts?.[tweakShown] ?? 0) > 0;
  }

  function updateMounts(): void {
    mountsQueued = false;
    if (destroyed) return;
    const size = viewportSize();
    const range = worldRange(view, size.width, size.height, MOUNT_MARGIN);
    const now = Date.now();
    let soonest: number | null = null;
    const soon = (ms: number) => void (soonest = soonest === null ? ms : Math.min(soonest, ms));
    /** Boards that want a page and have none yet. */
    const waiting: Board[] = [];
    let loading = 0;
    for (const board of boards.values()) {
      if (board.view.html === null) continue;
      const near = !!board.placed && (!range || overlaps(board.placed, range));
      if (near || inUse(board) || checksWanted(board)) {
        board.offSince = null;
        if (!board.frame) {
          if (board.placed) waiting.push(board);
        } else if (!board.ready && !board.stalled && now - board.loadStartedAt < LOAD_SLOT_MS) {
          loading++;
          soon(LOAD_SLOT_MS - (now - board.loadStartedAt));
        }
        continue;
      }
      if (!board.frame) continue;
      board.offSince ??= now;
      const left = UNMOUNT_AFTER_MS - (now - board.offSince);
      if (left > 0) {
        soon(left);
        continue;
      }
      unmountFrame(board);
    }
    // Pages start a few at a time, nearest the centre of the view first; what the person is working in goes first and at once.
    // A small design has nothing to queue.
    const staggered = boards.size > STAGGER_ABOVE;
    const cx = (size.width / 2 - view.x) / view.zoom;
    const cy = (size.height / 2 - view.y) / view.zoom;
    const away = (board: Board) => (board.placed ? Math.hypot(board.placed.x + board.placed.width / 2 - cx, board.placed.y + board.placed.height / 2 - cy) : Infinity);
    waiting.sort((a, b) => Number(inUse(b)) - Number(inUse(a)) || away(a) - away(b));
    for (const board of waiting) {
      if (staggered && !inUse(board) && loading >= LOAD_BATCH) break;
      loadFrame(board, true);
      loading++;
      soon(LOAD_SLOT_MS);
    }
    if (unmountTimer) clearTimeout(unmountTimer);
    unmountTimer = soonest === null ? null : setTimeout(queueMounts, soonest + 20);
  }

  /** Drops a page that is far off screen. What the canvas keeps about it (height, tweak counts, pins, tags) stays. */
  function unmountFrame(board: Board): void {
    stopStall(board);
    board.frame?.remove();
    board.frame = null;
    board.ready = false;
    board.offSince = null;
    loadFrame(board);
  }

  function createBoard(artboard: ArtboardView): Board {
    const wrap = el("div", "dc-board");
    wrap.dataset.board = artboard.id;
    const label = el("div", "dc-board-label");
    const nodes = buildLabelNodes();
    label.append(nodes.name, nodes.status, nodes.reload, nodes.badge, nodes.size, nodes.changed, nodes.position);
    const loading = el("div", "dc-board-loading");
    loading.setAttribute("aria-hidden", "true");
    // The edge's handle: a strip along the right edge, drawn at a constant size on screen (see styles.ts).
    const handle = el("div", "dc-board-resize");
    handle.setAttribute("role", "slider");
    handle.tabIndex = 0;
    handle.hidden = mode === "preview" || !!looking;
    handle.setAttribute("aria-label", t("resizeHandle", { title: artboard.title }));
    handle.title = t("resizeHandleHint");
    handle.setAttribute("aria-valuemin", "160");
    handle.setAttribute("aria-valuemax", "4096");
    handle.setAttribute("aria-orientation", "horizontal");
    const readout = el("div", "dc-board-readout");
    readout.setAttribute("aria-hidden", "true");
    readout.hidden = true;
    wrap.append(label, loading, handle, readout);
    world.append(wrap);
    const board: Board = {
      view: artboard,
      wrap,
      label,
      frame: null,
      idle: null,
      offSince: null,
      loadStartedAt: 0,
      error: null,
      height: artboard.height ?? DEFAULT_PAGE_HEIGHT,
      ready: false,
      placed: null,
      selfVersion: null,
      writing: Promise.resolve(),
      editing: false,
      reloadWaiting: false,
      tweakCounts: null,
      nodes,
      reloading: false,
      labelZoom: 0,
      cropped: false,
      stalled: false,
      stallTimer: null,
      grownBy: 0,
      followStopped: false,
      grownAt: 0,
      token: "",
      loads: 0,
      pageLoaded: false,
      left: false,
      leftAt: 0,
      openedWidth: artboard.width,
      liveWidth: null,
      handle,
      readout,
      resizeTimer: null,
      checks: null,
      checkAsked: null,
      checkTimer: null,
      showFinding: null,
    };
    wireResize(board);
    label.addEventListener("pointerdown", (event) => {
      clearChanged(artboard.id);
      startBoardDrag(board, event);
    });
    // The name is the focus target: Space clicks it (detail 0) and rings the board, as a press does; Enter zooms to it.
    nodes.name.addEventListener("click", (event) => {
      if (event.detail === 0) highlightBoard(artboard.id);
    });
    // Orca: double-click the label, or Enter on it, goes to that board at 100% (or fitted to it when it is bigger).
    label.addEventListener("dblclick", (event) => {
      if ((event.target as HTMLElement).closest("button.dc-board-reload, button.dc-board-size")) return;
      openBoard(artboard.id);
    });
    nodes.name.addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      zoomToBoard(artboard.id);
    });
    // The Reload button is not the drag handle, so its press does not start a drag.
    nodes.reload.addEventListener("pointerdown", (event) => event.stopPropagation());
    nodes.reload.addEventListener("click", () => void reloadBoard(board));
    // The size is left out of a label with too little room (a row with a phone-wide board shows none), so the artboard's menu
    // also opens from a right-click on the label, its edge or the page itself (see "board-menu"), and from the context-menu
    // key or Shift+F10 on the name.
    const openMenuHere = (event: MouseEvent) => {
      if (mode === "preview") return;
      event.preventDefault();
      event.stopPropagation();
      // The context-menu key has no pointer: the menu opens under the label then.
      const keyed = event.clientX === 0 && event.clientY === 0;
      toggleBoardMenu(board, nodes.size.hidden ? nodes.name : nodes.size, keyed ? undefined : { x: event.clientX, y: event.clientY });
    };
    label.addEventListener("contextmenu", openMenuHere);
    handle.addEventListener("contextmenu", openMenuHere);
    nodes.size.addEventListener("pointerdown", (event) => event.stopPropagation());
    nodes.size.addEventListener("click", (event) => {
      event.stopPropagation();
      toggleBoardMenu(board, nodes.size);
    });
    loadFrame(board);
    boardLabel(board);
    queueMounts();
    return board;
  }

  function syncBoards(next: DesignView): void {
    const wanted = new Set(next.artboards.map((artboard) => artboard.id));
    for (const [id, board] of boards) {
      if (!wanted.has(id)) {
        stopStall(board);
        if (board.checkTimer) clearTimeout(board.checkTimer);
        board.wrap.remove();
        boards.delete(id);
      }
    }
    for (const artboard of next.artboards) {
      const existing = boards.get(artboard.id);
      if (!existing) {
        boards.set(artboard.id, createBoard(artboard));
        continue;
      }
      const ours = existing.selfVersion !== null && artboard.version === existing.selfVersion;
      const reload = !ours && (existing.view.version !== artboard.version || existing.view.html !== artboard.html);
      const resized = existing.view.width !== artboard.width || existing.view.height !== artboard.height;
      existing.view = artboard;
      // A width being dragged or keyed stays on screen until it is saved.
      const shownWidth = existing.liveWidth ?? artboard.width;
      if (existing.frame) existing.frame.style.width = `${shownWidth}px`;
      if (existing.idle) existing.idle.style.width = `${shownWidth}px`;
      if (artboard.height) existing.height = artboard.height;
      // Every reload waits for the typing in this page: a reload would lose what is being typed.
      if (reload) {
        if (existing.editing) existing.reloadWaiting = true;
        else loadFrame(existing);
      }
      boardLabel(existing);
      if (resized || reload) queueLayout();
    }
    queueLayout();
    // A page that changed is checked again, quietly: its old findings stay up until the new ones arrive.
    pumpChecks();
    renderChecks();
  }

  /** Rings a board without moving the camera: what a single press on its label does. */
  function highlightBoard(boardId: string): void {
    const board = boards.get(boardId);
    if (!board?.placed) return;
    for (const other of boards.values()) other.wrap.classList.toggle("dc-focus", other === board);
    // The ring starts to fade at 1300 ms and is gone by 1600 ms (styles.ts sets the 300 ms fade).
    setTimeout(() => board.wrap.classList.remove("dc-focus"), 1300);
  }

  /** Rings a board and glides to it, centred: a page's link to another page. */
  function focusBoard(boardId: string): void {
    const board = boards.get(boardId);
    if (!board?.placed) return;
    highlightBoard(boardId);
    const { width, height } = visibleSize();
    const top = { ...board.placed, height: Math.min(board.placed.height, height / view.zoom) };
    glide(centerOn(view, top, width, height - DOCK_RESERVE - 48));
  }

  /** Glides to one artboard at 100%, or fitted to the viewport when it does not fit at 100%. */
  function zoomToBoard(boardId: string): void {
    const board = boards.get(boardId);
    if (!board?.placed) return;
    const { width, height } = visibleSize();
    const { x, y, width: w, height: h } = board.placed;
    // The margin leaves room for the label (and a group heading) above the board.
    glide(fitView({ x, y: y - LABEL_HEIGHT, width: w, height: h + LABEL_HEIGHT }, width, height, 72));
  }

  // ---- Pins and comments -------------------------------------------------------------------

  function visibleComments(): Comment[] {
    // The pages as they were had other pins, if any; the look shows none.
    if (looking) return [];
    // Resolved pins stay on the boards for the latest round (where the agent acted), as well as under "Show resolved".
    const latest = rounds && rounds.slug === slug ? rounds.data.rounds[rounds.data.rounds.length - 1] : undefined;
    const recent = new Set(latest ? latest.comments.map((comment) => comment.id) : []);
    return comments.filter((comment) => showResolved || isOpen(comment) || unseen.has(comment.id) || recent.has(comment.id));
  }

  function sendPins(): void {
    const selectedId = popover?.state.kind === "existing" ? popover.state.id : null;
    for (const board of boards.values()) {
      if (!board.ready) continue;
      const pins: Pin[] = visibleComments()
        .filter((comment) => comment.anchor.artboardId === board.view.id)
        .map((comment) => ({
          id: comment.id,
          number: comment.number,
          status: comment.status,
          ...(comment.anchor.dcId ? { dcId: comment.anchor.dcId } : {}),
          path: comment.anchor.path,
          rect: comment.anchor.rect,
          ...(comment.anchor.region ? { region: comment.anchor.region } : {}),
        }));
      post(board, { type: "pins", pins, selectedId, ...(pinPaint ? { pendingColor: pinPaint } : {}) });
    }
  }

  function pending(): Comment[] {
    return comments.filter((comment) => comment.status === "pending");
  }

  /** What was typed in a resolved comment's reply field, kept across redraws of the list and the popover. */
  const replyDrafts = new Map<string, string>();

  /** A line of the exchange on a reopened comment: who said it, then what. */
  function exchangeLine(entry: ThreadEntry): string {
    return `${entry.by === "agent" ? speaker() : t("you")}: ${entry.text}`;
  }

  /**
   * The reply field and Reopen button of a resolved comment. Reopen with the field empty sends the comment back
   * as it is; with text it carries the reply. Enter in the field does the same as the button.
   */
  function reopenControls(comment: Comment, className: string): HTMLElement {
    const wrap = el("div", className);
    const field = el("input", "dc-input dc-reply");
    field.type = "text";
    field.maxLength = 1000;
    // Without a name the agent is "the agent", which reads wrongly capitalised after "Reply to".
    const label = speaker() === t("bannerAgentFallback") ? t("replyToAgent") : t("replyTo", { agent: speaker() });
    field.placeholder = label;
    field.setAttribute("aria-label", label);
    field.value = replyDrafts.get(comment.id) ?? "";
    field.addEventListener("input", () => replyDrafts.set(comment.id, field.value));
    const go = button(t("reopen"), "reopen", () => void reopen(), "dc-btn");
    async function reopen(): Promise<void> {
      const owner = slug;
      if (!owner || go.disabled) return;
      const reply = field.value.trim();
      go.disabled = true;
      field.disabled = true;
      try {
        const updated = await api.reopenComment(owner, comment.id, reply || undefined);
        if (slug !== owner) return;
        replyDrafts.delete(comment.id);
        comments = comments.map((candidate) => (candidate.id === updated.id ? updated : candidate));
        refreshComments();
      } catch (error) {
        go.disabled = false;
        field.disabled = false;
        fail(error);
      }
    }
    field.addEventListener("keydown", (event) => {
      // The canvas's own keys (tools, zoom) must not fire while typing.
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter") {
        event.preventDefault();
        void reopen();
      } else if (event.key === "Escape") {
        // Escape leaves the field as it leaves the comment box: the popover closes, and on a card the focus leaves the field. What was typed is kept.
        event.preventDefault();
        if (popover?.node.contains(field)) closePopover();
        else field.blur();
      }
    });
    wrap.addEventListener("click", (event) => event.stopPropagation());
    wrap.append(field, go);
    return wrap;
  }

  /** Comments whose long body is shown in full in the side list. */
  const expandedItems = new Set<string>();

  const toldSaved = new Set<string>();

  /** One comment as a card of the side list: its pin number, where it sits, the note, and the agent's resolution under it. */
  function buildItem(comment: Comment, dim = false): HTMLElement {
    const item = el("div", "dc-item");
    item.dataset.comment = comment.id;
    const hit = el("button", "dc-item-hit");
    item.classList.toggle("dc-draft", comment.status === "pending");
    hit.type = "button";
    const expanded = expandedItems.has(comment.id);
    if (popover?.state.kind === "existing" && popover.state.id === comment.id) item.classList.add("dc-on");
    if (flash.has(comment.id)) item.classList.add("dc-flash");
    const artboard = design?.artboards.find((candidate) => candidate.id === comment.anchor.artboardId);
    const num = el("span", `dc-num ${comment.status}`, String(comment.number));
    num.append(el("span", "dc-sr", t(`status_${comment.status}`)));
    // The breadcrumb line: where the note sits (element, then artboard), then the note itself.
    const head = el("div", "dc-item-head");
    const metaText = elementName(t, comment.anchor);
    let where = metaText;
    if (artboard) where = `${metaText} · ${artboard.title}`;
    else where = `${metaText} · ${comment.anchor.artboardId} (${t("artboardRemoved")})`;
    const whereNode = el("span", "dc-item-where", where);
    whereNode.title = where;
    head.append(whereNode);
    if (unseen.has(comment.id)) head.append(el("span", "dc-new", t("newBadge")));
    if (dim) {
      const done = el("span", "dc-item-done");
      done.insertAdjacentHTML("beforeend", icon("check"));
      done.append(el("span", "dc-sr", t("status_resolved")));
      head.append(done);
    }
    const bodyNode = el("div", "dc-item-body", comment.body);
    const text = el("div", "dc-item-text");
    text.append(head, bodyNode);
    hit.append(num, text);
    if (comment.thread?.length) {
      // The earlier exchange, oldest first, above the agent's latest note.
      const earlier = el("div", "dc-item-meta dc-exchange");
      for (const entry of comment.thread) earlier.append(el("div", `dc-exchange-line dc-by-${entry.by}`, exchangeLine(entry)));
      text.append(earlier);
    }
    if (comment.resolution) {
      // The agent's note sits under the comment as a reply: its mark and name, a Resolved pill, then what it did.
      const note = el("div", "dc-item-meta dc-resolved-note");
      note.title = comment.resolution;
      const who = el("div", "dc-resolved-who");
      if (/claude/i.test(speaker())) who.insertAdjacentHTML("beforeend", claudeMark());
      const resolved = el("span", "dc-pill");
      resolved.dataset.tone = "done";
      resolved.insertAdjacentHTML("beforeend", icon("check"));
      resolved.append(t("status_resolved"));
      who.append(el("span", "", speaker()), resolved);
      note.append(who, el("div", "dc-resolved-text", comment.resolution));
      if (comment.resolvedAt) note.title = `${speaker()} · ${ago(comment.resolvedAt)}: ${comment.resolution}`;
      text.append(note);
    }
    item.append(hit);
    // Beside the button, not in it: a thumbnail is a button of its own.
    const pictures = pictureRow(comment, "dc-pics dc-item-pics");
    if (pictures) item.append(pictures);
    if (comment.status === "resolved") item.append(reopenControls(comment, "dc-reopen-row"));
    // Long bodies are clamped to three lines; the selected comment and "Show more" open them.
    const long = comment.body.length > 160 || comment.body.split("\n").length > 3;
    if (long) {
      item.classList.toggle("dc-expanded", expanded);
      const more = el("button", "dc-btn dc-mini dc-item-more", t(expanded ? "showLess" : "showMore"));
      more.type = "button";
      more.setAttribute("aria-expanded", String(expanded));
      more.addEventListener("click", (event) => {
        event.stopPropagation();
        if (expandedItems.has(comment.id)) expandedItems.delete(comment.id);
        else expandedItems.add(comment.id);
        renderSide();
      });
      item.append(more);
    }
    item.addEventListener("click", () => revealComment(comment.id));
    item.classList.toggle("dc-dim", dim);
    return item;
  }

  /** "just now", "20 min ago", "3 hr. ago", "2 d ago". */
  function ago(ms: number): string {
    const minutes = Math.max(0, Math.round((Date.now() - ms) / 60_000));
    if (minutes < 1) return t("agoNow");
    if (minutes < 60) return t("agoMin", { n: String(minutes) });
    if (minutes < 1440) return t("agoHour", { n: String(Math.round(minutes / 60)) });
    return t("agoDay", { n: String(Math.round(minutes / 1440)) });
  }

  /**
   * The Review tab as a thread: the comments not sent yet first, then each round the person sent,
   * oldest first. The cards are the live comments (the rounds only say how they were grouped), so a
   * status that changed since the rounds were read shows at once.
   */
  /** A warning card for a design file that can't be read, saying what to do (C9). */
  function storageCallout(message: string): HTMLElement {
    const card = el("section", "dc-group dc-callout dc-warning dc-storage-error");
    const row = el("div", "dc-side-empty", message);
    row.insertAdjacentHTML("afterbegin", icon("alert"));
    card.append(row);
    return card;
  }

  /** One card of the thread: a title row (icon, name, a count or a note), optional fact labels, then its comments. */
  function threadCard(
    mark: IconName,
    title: string,
    extra: string,
    options: { round?: number; tone?: "warning" | "info"; spin?: boolean; late?: boolean; facts?: Array<[string, string, string?]> } = {},
  ): HTMLElement {
    const card = el("section", options.tone ? `dc-group dc-callout dc-${options.tone}` : "dc-group");
    const heading = el("div", "dc-side-section");
    heading.insertAdjacentHTML("beforeend", icon(mark));
    if (options.spin) heading.querySelector("svg")?.classList.add("dc-spinning");
    heading.append(title);
    if (options.round !== undefined) {
      heading.dataset.round = String(options.round);
      heading.tabIndex = -1;
    }
    heading.append(el("span", options.late ? "dc-count-n dc-when" : "dc-count-n", extra));
    card.append(heading);
    if (options.facts?.length) {
      const facts = el("div", "dc-facts");
      for (const [label, value, className] of options.facts) {
        const fact = el("span", className ? `dc-fact ${className}` : "dc-fact");
        fact.append(el("span", "dc-fact-label", label), el("span", "dc-fact-value", value));
        facts.append(fact);
      }
      card.append(facts);
    }
    sideList.append(card);
    return card;
  }

  /**
   * The Review tab as a thread: the comments not sent yet first, then each round the person sent,
   * oldest first. The cards are the live comments (the rounds only say how they were grouped), so a
   * status that changed since the rounds were read shows at once.
   */
  function renderThread(data: CommentRounds): number {
    const live = new Map(comments.map((comment) => [comment.id, comment]));
    let shown = 0;
    const notSent = comments.filter((comment) => comment.status === "pending").sort((a, b) => a.number - b.number);
    if (notSent.length) {
      const card = threadCard("send", t("sectionPending"), String(notSent.length), { tone: "warning" });
      for (const comment of notSent) {
        shown++;
        card.append(buildItem(comment));
      }
    }
    const groups: { n: number; sentAt: number; request: string | null; items: Comment[] }[] = data.rounds.map((round: CommentRound) => ({
      n: round.n,
      sentAt: round.sentAt,
      request: round.request,
      items: round.comments.map((comment) => live.get(comment.id)).filter((comment): comment is Comment => !!comment && comment.status !== "pending"),
    }));
    const placed = new Set(groups.flatMap((group) => group.items.map((comment) => comment.id)));
    // Only the worker's rounds make a Round group. A comment in none (resolved by the person while unsent,
    // or everything before the rounds have answered) goes under a plain group with no "sent" time.
    const loose = comments.filter((comment) => comment.status !== "pending" && !placed.has(comment.id)).sort((a, b) => a.number - b.number);
    // The agent revising the comments of this design right now: the latest round is the one in progress.
    const working = wsStatus && (wsStatus.run ?? wsStatus.agent).state === "working" && wsStatus.drawing?.slug === slug && wsStatus.drawing.mode === "revising" ? wsStatus.drawing : null;
    const latest = groups.reduce((n, group) => (group.items.length ? Math.max(n, group.n) : n), 0);
    for (const group of groups) {
      if (group.items.length === 0) continue;
      const inProgress = !!working?.comments && group.n === latest;
      const resolvedCount = group.items.filter((comment) => comment.status === "resolved").length;
      const facts: Array<[string, string, string?]> = inProgress
        ? [[t("factSent"), ago(group.sentAt)], [t("factDone"), t("factOf", { done: String(working!.comments!.done), total: String(working!.comments!.total) })]]
        : [
            [t("factSent"), countText("sentComments", group.items.length)],
            [t("factResolved"), t("factOf", { done: String(resolvedCount), total: String(group.items.length) })],
            [t("factAgent"), speaker(), "dc-fact-agent"],
          ];
      const card = inProgress
        ? threadCard("loader", t("roundN", { n: String(group.n) }), t("roundRevising", { agent: speaker() }), { round: group.n, tone: "info", spin: true, late: true, facts })
        : threadCard("history", t("roundN", { n: String(group.n) }), t("roundSent", { time: ago(group.sentAt) }), { round: group.n, late: true, facts });
      // The pages as they were before this round, when the worker kept them.
      const kept = snapshotOf(group);
      if (kept) card.append(snapshotRow(group.n, kept));
      for (const comment of group.items) {
        shown++;
        card.append(buildItem(comment, comment.status === "resolved"));
      }
    }
    for (const [statusName, title] of [["sent", t("sectionSent")], ["resolved", t("sectionResolved")]] as const) {
      const items = loose.filter((comment) => comment.status === statusName);
      if (items.length === 0) continue;
      const card = threadCard(statusName === "sent" ? "send" : "check", title, String(items.length));
      for (const comment of items) {
        shown++;
        card.append(buildItem(comment, statusName === "resolved"));
      }
    }
    // The pages each restore replaced: no round names them, so they are their own rows, oldest first like the rounds.
    for (const info of restoredSnapshots().slice().reverse()) {
      const card = threadCard("history", t("beforeRestoring", { time: clockOf(info.at) }), ago(info.at), { late: true });
      card.dataset.restored = info.id;
      card.append(snapshotRow(null, info));
    }
    return shown;
  }

  function renderSide(): void {
    const scrollTop = sideList.scrollTop;
    const focused = (doc.activeElement as HTMLElement | null)?.closest?.<HTMLElement>(".dc-item")?.dataset.comment;
    const refocus = focused && sideList.contains(doc.activeElement) ? (doc.activeElement as HTMLElement).className : null;
    sideList.innerHTML = "";
    const sections: Array<[CommentStatus, string]> = [
      ["pending", t("sectionPending")],
      ["sent", t("sectionSent")],
      ["resolved", t("sectionResolved")],
    ];
    let shown = 0;
    // Before dc.rounds answers the thread is drawn from the comments alone, so the layout does not jump when it does.
    const answered = rounds && rounds.slug === slug ? rounds.data : null;
    const thread = api.rounds && design?.manifest && (answered || !roundsFailed) ? (answered ?? { notSent: [], rounds: [] }) : null;
    if (thread) shown = renderThread(thread);
    else for (const [statusName, title] of sections) {
      const items = comments.filter(
        (comment) => comment.status === statusName && (statusName !== "resolved" || showResolved || unseen.has(comment.id)),
      );
      if (items.length === 0) continue;
      const card = threadCard(statusName === "pending" ? "send" : statusName === "sent" ? "send" : "check", title, String(items.length), statusName === "pending" ? { tone: "warning" } : {});
      for (const comment of items) {
        shown++;
        card.append(buildItem(comment));
      }
    }
    flash.clear();
    sideList.scrollTop = scrollTop;
    if (focused && refocus) {
      const same = [...sideList.querySelectorAll<HTMLElement>(".dc-item")].find((node) => node.dataset.comment === focused);
      (same?.querySelector<HTMLElement>(`.${refocus.split(" ")[0]}`) ?? null)?.focus({ preventScroll: true });
    }
    if (design?.manifest && design.commentsError) sideList.prepend(storageCallout(t("commentsUnreadable")));
    if (shown === 0 && design && !design.manifest) sideList.append(el("div", "dc-side-empty", t("sideUnreadable")));
    else if (shown === 0 && design?.manifest && !design.commentsError) sideList.append(el("div", "dc-side-empty", t(mode === "comment" ? "noCommentsYetComment" : "noCommentsYet")));
    const count = pending().length;
    const running = agentStatus === "running" || agentStatus === "initializing";
    const name = agentName();
    // No agent is known yet: the native picker opens next, so the label says so instead of naming one.
    const asking = pickFirst && !running && !chosenAgent && !sheetPicks;
    sendLabel.textContent = sending && sendConfirmed
      ? t("sending")
      : sentFlash
        ? t("sentDone")
        : count
          ? asking
            ? t(count === 1 ? "sendPick_one" : "sendPick_other", { count: String(count) })
            : t(running ? "sendToBusy" : "sendTo", { count: String(count), agent: sendAgentName() })
          : t("sendNone");
    // An unreadable design has nothing to send; the error card offers the fix.
    sideFoot.hidden = !!design && !design.manifest;
    sendButton.classList.toggle("dc-success", sentFlash && !sending);
    sendButton.disabled = count === 0 && !sentFlash ? true : sending || !slug || !!looking;
    sendCaret.disabled = count === 0 || sending || !slug || !!looking;
    commentBadge.textContent = count ? String(count) : "";
    sendHint.textContent = running && count ? t("agentBusyHint", { agent: name }) : "";
    renderReview();
    renderPill();
    // The look turns off sending, the tweaks and every comment; only History's own buttons stay.
    const frozen = !!looking;
    sideFoot.toggleAttribute("inert", frozen);
    tweaksPane.toggleAttribute("inert", frozen);
    // The checks read the pages as they are now and add comments to them; the look shows other pages.
    checksPane.toggleAttribute("inert", frozen);
    checksTab.disabled = frozen;
    for (const item of sideList.querySelectorAll(".dc-item")) item.toggleAttribute("inert", frozen);
    const open = comments.filter(isOpen).length;
    const items = open + declaredTweaks().length;
    sideBadge.textContent = items ? String(items) : "";
    commentsCount.textContent = open ? String(open) : "";
    const tweakTotal = declaredTweaks().length;
    sideButton.setAttribute(
      "aria-label",
      items ? `${t("sidePanel")}, ${t("sidePanelCounts", { comments: countText("openComments", open), tweaks: countText("tweakCount", tweakTotal) })}` : t("sidePanel"),
    );
    renderTweakButtons();
    renderChecks();
  }

  /** Reads whether the Send button must say it will ask for an agent; the label follows once it is known. */
  async function refreshAgentChoice(): Promise<void> {
    const asked = slug;
    let found: Awaited<ReturnType<NonNullable<typeof api.sendAgents>>> = null;
    try {
      found = (await api.sendAgents?.(asked)) ?? null;
    } catch {
      // Without the list the label keeps the agent's name.
    }
    // Another design opened meanwhile asks for its own list.
    if (destroyed || slug !== asked) return;
    const nextPick = found?.nativePicker === true;
    const nextSheet = found ? sheetModel(found.rows, found.preferred).selected !== null : false;
    if (nextPick === pickFirst && nextSheet === sheetPicks) return;
    pickFirst = nextPick;
    sheetPicks = nextSheet;
    renderSide();
  }

  function refreshComments(): void {
    renderSide();
    void refreshAgentChoice();
    if (slug) loadRounds(slug);
    sendPins();
    if (popover?.state.kind === "existing" && !comments.some((comment) => popover?.state.kind === "existing" && comment.id === popover.state.id)) {
      closePopover();
    } else if (popover?.state.kind === "existing") {
      renderPopover();
    }
  }

  function revealComment(id: string): void {
    const comment = comments.find((candidate) => candidate.id === id);
    if (!comment) return;
    if (!(popover?.state.kind === "existing" && popover.state.id === id) && guardDraft()) return;
    const board = boards.get(comment.anchor.artboardId);
    if (!board) {
      toast(t("artboardGone"));
      return;
    }
    if (!board.placed) return;
    const { width, height } = visibleSize();
    const rect = comment.anchor.rect;
    const target = { x: board.placed.x + rect.x, y: board.placed.y + rect.y, width: rect.width, height: rect.height };
    // A popover already open would sweep across the canvas with the glide, so it closes first, unless
    // it holds a draft that closing would lose.
    if (popover && !draftAtRisk()) closePopover();
    // The popover opens when the glide lands, so it does not float over empty canvas on the way; if the
    // person's own input stops the glide, it opens where the view stopped.
    const open = () => openPopover({ kind: "existing", id, boardId: board.view.id, viewport: rect, editing: false });
    // The view moves only when the element is out of sight, and then by the least amount that
    // brings it in (the side panel is not part of the viewport, so it is already left out).
    const next = revealRect(view, target, width, height - DOCK_RESERVE, 48);
    if (next.x === view.x && next.y === view.y) open();
    else glide(next, 240, open, open);
  }

  // ---- Popover -----------------------------------------------------------------------------

  /** Removing the popover (or the part of it with focus) would drop focus to the page body, where no shortcut listens: the canvas takes it back. */
  function focusAfterRemoving(hadFocus: boolean): void {
    if (hadFocus && (!doc.activeElement || doc.activeElement === doc.body)) root.focus({ preventScroll: true });
  }

  function closePopover(): void {
    if (!popover) return;
    const hadFocus = popover.node.contains(doc.activeElement);
    popover.node.remove();
    focusAfterRemoving(hadFocus);
    popover = null;
    selectedBoardId = null;
    broadcast({ type: "clear-selection" });
    sendPins();
    renderSide();
  }

  function openPopover(state: Popover): void {
    if (looking) return;
    const hadFocus = !!popover && popover.node.contains(doc.activeElement);
    popover?.node.remove();
    focusAfterRemoving(hadFocus);
    popover = { state, node: el("div", "dc-popover") };
    popover.node.dataset.testid = "design-canvas-popover";
    popover.node.setAttribute("role", "dialog");
    popover.node.setAttribute("aria-label", t("commentDialog"));
    popover.node.addEventListener("pointerdown", (event) => event.stopPropagation());
    popover.node.addEventListener("wheel", (event) => event.stopPropagation());
    viewport.append(popover.node);
    renderPopover();
    sendPins();
    renderSide();
    queueMounts();
  }

  function positionPopover(): void {
    if (!popover) return;
    const screen = toScreen(popover.state.boardId, popover.state.viewport);
    if (!screen) return;
    const { width, height } = viewportSize();
    const boxWidth = Math.min(300, width - 16);
    const boxHeight = popover.node.offsetHeight || 160;
    const left = Math.min(Math.max(8, screen.x), Math.max(8, width - boxWidth - 8));
    let top = screen.y + screen.height + 8;
    const above = top + boxHeight > height - 8;
    if (above) top = Math.max(8, screen.y - boxHeight - 8);
    popover.node.dataset.side = above ? "above" : "below";
    popover.node.style.left = `${left}px`;
    popover.node.style.top = `${top}px`;
    popover.node.style.maxWidth = `${Math.max(0, width - 16)}px`;
  }

  /** A background click while a draft is open: flash the popover instead of throwing the text away. */
  /** True while the open popover holds text that would be lost (a new draft, or an edit not saved yet). */
  function draftAtRisk(): boolean {
    if (!popover) return false;
    const { state, node } = popover;
    if (state.kind === "new") return state.draft.trim() !== "" || state.pics.files.length > 0;
    if (!state.editing) return false;
    const comment = comments.find((candidate) => candidate.id === state.id);
    const area = node.querySelector("textarea");
    if (state.pics && (state.pics.files.length > 0 || state.pics.removed.length > 0)) return true;
    return !!comment && !!area && area.value.trim() !== "" && area.value !== comment.body;
  }

  /** Pulses the popover and returns true when something would be lost, so the caller leaves it open. */
  function guardDraft(): boolean {
    if (!draftAtRisk()) return false;
    pulsePopover();
    return true;
  }

  function pulsePopover(): void {
    const node = popover?.node;
    if (!node) return;
    node.classList.remove("dc-pulse");
    void node.offsetWidth;
    node.classList.add("dc-pulse");
    setTimeout(() => node.classList.remove("dc-pulse"), 160);
    // After the click that caused this has finished, or it takes the focus straight back.
    setTimeout(() => node.querySelector("textarea")?.focus(), 0);
  }

  // ---- Pictures on comments ----------------------------------------------------------------

  /** A comment's pictures as data: URLs, read from the worker in chunks, kept for a while so reopening a popover does not read them again. */
  const imageCache = new Map<string, Promise<string>>();
  const IMAGE_CACHE_MAX = 24;
  function commentImageSrc(owner: string, name: string): Promise<string> {
    const key = `${owner}/${name}`;
    let found = imageCache.get(key);
    if (!found) {
      found = (api.commentImage ? api.commentImage(owner, name) : Promise.reject(new Error("No way to read images"))).then(({ type, base64 }) => `data:${type};base64,${base64}`);
      found.catch(() => imageCache.delete(key));
      imageCache.set(key, found);
      for (const oldest of imageCache.keys()) {
        if (imageCache.size <= IMAGE_CACHE_MAX) break;
        imageCache.delete(oldest);
      }
    }
    return found;
  }

  /** A picked or pasted file as a data: URL, for its thumbnail before anything is sent. */
  const fileUrls = new WeakMap<File, Promise<string>>();
  function fileSrc(file: File): Promise<string> {
    let found = fileUrls.get(file);
    if (!found) {
      found = new Promise<string>((resolve, reject) => {
        const reader = new win!.FileReader();
        reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Not readable")));
        reader.onerror = () => reject(new Error("Not readable"));
        reader.readAsDataURL(file);
      });
      fileUrls.set(file, found);
    }
    return found;
  }

  /** A comment's picture, read as a data: URL, as a file again: what Undo of a delete sends back to the worker. */
  function dataUrlFile(url: string, name: string): File | null {
    const found = /^data:([^;,]+);base64,(.*)$/.exec(url);
    if (!found) return null;
    const binary = atob(found[2]!);
    const bytes = new Uint8Array(binary.length);
    for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at);
    return new win!.File([bytes], name, { type: found[1]! });
  }

  let lightbox: HTMLDivElement | null = null;
  let releaseLightbox = () => {};

  function closeLightbox(): void {
    const gone = lightbox;
    lightbox = null;
    releaseLightbox();
    releaseLightbox = () => {};
    if (!gone) return;
    gone.classList.add("dc-leaving");
    gone.toggleAttribute("inert", true);
    setTimeout(() => gone.remove(), 100);
  }

  /** A picture shown larger over the canvas: Escape, the close button or a click outside it puts it away. */
  function openLightbox(src: string, label: string): void {
    closeLightbox();
    const veil = el("div", "dc-modal dc-lightbox");
    veil.dataset.testid = "design-canvas-lightbox";
    const card = el("div", "dc-lightbox-card");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-label", t("imageDialog"));
    const img = el("img");
    img.src = src;
    img.alt = label;
    const close = button(t("close"), "close", closeLightbox, "dc-btn dc-icon dc-lightbox-close");
    card.append(img, close);
    veil.append(card);
    veil.addEventListener("pointerdown", (event) => {
      event.stopPropagation();
      if (event.target === veil) closeLightbox();
    });
    veil.addEventListener("wheel", (event) => event.stopPropagation());
    root.append(veil);
    lightbox = veil;
    releaseLightbox = holdModal(veil, card, closeLightbox);
    close.focus();
  }

  /** One thumbnail: a button that opens the picture larger. A picture that can't be read says so in place of the thumbnail. */
  function pictureButton(src: Promise<string>, n: number, total: number): HTMLButtonElement {
    const open = el("button", "dc-pic-open");
    open.type = "button";
    open.setAttribute("aria-label", t("viewImage", { n: String(n) }));
    const img = el("img");
    img.alt = "";
    open.append(img);
    src.then(
      (url) => {
        img.src = url;
      },
      () => {
        open.classList.add("dc-pic-broken");
        open.innerHTML = icon("image");
        open.title = t("imageUnavailable");
        open.setAttribute("aria-label", t("imageUnavailable"));
        open.disabled = true;
      },
    );
    open.addEventListener("click", (event) => {
      event.stopPropagation();
      void src.then((url) => openLightbox(url, t("imageAlt", { n: String(n), total: String(total) })), () => {});
    });
    return open;
  }

  /** The pictures of a saved comment, as thumbnails; null when it has none. */
  function pictureRow(comment: Comment, className: string): HTMLElement | null {
    const owner = slug;
    if (!owner || !comment.images?.length) return null;
    const row = el("div", className);
    const total = comment.images.length;
    comment.images.forEach((name, index) => row.append(pictureButton(commentImageSrc(owner, name), index + 1, total)));
    return row;
  }

  function submitHint(): string {
    return t(/mac|iphone|ipad/i.test(win?.navigator.platform ?? "") ? "submitHintMac" : "submitHintOther");
  }
  function composer(
    initial: string,
    submitLabel: string,
    pendingLabel: string,
    onSubmit: (text: string) => Promise<void>,
    onCancel: () => void,
    /** The pictures: what the person added or took off, and the names the comment already has (a saved comment being edited). */
    pictures: { draft: PicDraft; saved: readonly string[] },
  ): HTMLElement {
    const wrap = el("div");
    const area = el("textarea", "dc-textarea");
    area.value = initial;
    area.placeholder = t("commentPlaceholder");
    area.maxLength = COMMENT_LIMIT;
    const row = el("div", "dc-row");
    const hint = el("span", "dc-hint", submitHint());
    let armed = false;
    // Near the limit the hint shows the count, in the warning colour above 3900.
    const count = (): void => {
      const used = area.value.length;
      hint.style.color = used > 3900 ? "var(--dc-warning)" : "";
      hint.textContent = armed ? t("discardHint") : used < 3500 ? submitHint() : `${digits(used)} / ${digits(COMMENT_LIMIT)}`;
    };
    area.addEventListener("input", () => {
      armed = false;
      count();
    });
    count();
    const cancel = button(t("cancel"), null, onCancel);
    const submit = button(submitLabel, null, () => void go(), "dc-btn dc-primary");
    // Nothing to add until there is something written.
    const sync = (): void => {
      submit.disabled = !area.value.trim();
    };
    sync();
    area.addEventListener("input", sync);
    async function go(): Promise<void> {
      const text = area.value.trim();
      if (!text || submit.disabled) return;
      submit.disabled = true;
      submit.textContent = pendingLabel;
      try {
        await onSubmit(text);
      } catch (error) {
        submit.textContent = submitLabel;
        sync();
        fail(error);
      }
    }
    area.addEventListener("keydown", (event) => {
      event.stopPropagation();
      // The key that confirms or cancels an IME candidate is the input method's, not a request to send or discard.
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        void go();
      } else if (event.key === "Escape") {
        event.preventDefault();
        // A typed change is not thrown away by one stray Escape: the first press asks, the second discards.
        if (area.value.trim() && area.value !== initial && !armed) {
          armed = true;
          count();
        } else onCancel();
      }
    });
    // ---- Pictures: paste, drop, or the Attach image button; each shows as a thumbnail with a button that takes it off.
    const { draft } = pictures;
    const picker = el("input");
    picker.type = "file";
    picker.accept = COMMENT_IMAGE_TYPES.join(",");
    picker.multiple = true;
    picker.hidden = true;
    picker.tabIndex = -1;
    picker.setAttribute("aria-hidden", "true");
    const strip = el("div", "dc-pics");
    const problem = el("div", "dc-pic-msg");
    problem.setAttribute("role", "alert");
    const attach = button(t("attachImage"), "image", () => picker.click(), "dc-btn dc-icon");
    const keptNames = () => pictures.saved.filter((name) => !draft.removed.includes(name));
    function renderPictures(): void {
      strip.innerHTML = "";
      const names = keptNames();
      const total = names.length + draft.files.length;
      const add = (src: Promise<string>, n: number, drop: () => void) => {
        const cell = el("div", "dc-pic");
        const gone = button(t("removeImage", { n: String(n) }), "close", () => {
          drop();
          problem.textContent = "";
          renderPictures();
          attach.focus();
        }, "dc-btn dc-icon dc-mini dc-pic-x");
        cell.append(pictureButton(src, n, total), gone);
        strip.append(cell);
      };
      const owner = slug;
      names.forEach((name, index) => owner && add(commentImageSrc(owner, name), index + 1, () => draft.removed.push(name)));
      draft.files.forEach((file, index) => add(fileSrc(file), names.length + index + 1, () => draft.files.splice(draft.files.indexOf(file), 1)));
      strip.hidden = total === 0;
      positionPopover();
    }
    function take(files: File[]): void {
      problem.textContent = "";
      for (const file of files) {
        if (keptNames().length + draft.files.length >= COMMENT_IMAGE_LIMIT) {
          problem.textContent = t("commentImageMax");
          break;
        }
        const wrong = commentImageProblem(file);
        if (wrong) {
          problem.textContent = t(wrong === "type" ? "commentImageType" : wrong === "size" ? "commentImageSize" : "commentImageEmpty");
          continue;
        }
        draft.files.push(file);
      }
      renderPictures();
    }
    picker.addEventListener("change", () => {
      take(Array.from(picker.files ?? []));
      picker.value = "";
    });
    const imageFiles = (transfer: DataTransfer | null) => Array.from(transfer?.files ?? []).filter((file) => file.type.startsWith("image/"));
    // Pasted words still go to the comment; only a pasted picture is taken.
    area.addEventListener("paste", (event) => {
      const files = imageFiles((event as ClipboardEvent).clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      take(files);
    });
    const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
    wrap.addEventListener("dragover", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      wrap.classList.add("dc-pic-over");
    });
    wrap.addEventListener("dragleave", (event) => {
      if (!event.relatedTarget || !wrap.contains(event.relatedTarget as Node)) wrap.classList.remove("dc-pic-over");
    });
    wrap.addEventListener("drop", (event) => {
      wrap.classList.remove("dc-pic-over");
      const files = imageFiles(event.dataTransfer);
      // A zip dropped here is still an import: the page's own drop handler takes it.
      if (!event.dataTransfer?.files.length || Array.from(event.dataTransfer.files).some((file) => /\.zip$/i.test(file.name))) return;
      event.preventDefault();
      event.stopPropagation();
      if (files.length === 0) problem.textContent = t("commentImageType");
      else take(files);
    });
    renderPictures();
    row.append(hint, attach, cancel, submit);
    wrap.append(area, strip, problem, row, picker);
    setTimeout(() => area.focus(), 0);
    return wrap;
  }

  function renderPopover(): void {
    if (!popover) return;
    const { state, node } = popover;
    const hadFocus = node.contains(doc.activeElement);
    node.innerHTML = "";
    if (hadFocus) queueMicrotask(() => focusAfterRemoving(true));
    if (state.kind === "new") {
      const head = el("div", "dc-popover-head");
      const target = elementName(t, state.picked);
      const boardTitle = design?.artboards.find((candidate) => candidate.id === state.boardId)?.title ?? state.boardId;
      // The place leads as one label, as in the family mockup: the artboard, then the element ("DESKTOP, PRICING VARIANT › HEADING"). The ↑ ↓ that step to the parent or the child sit at its end, so nothing overlaps.
      const where = el("span", "dc-popover-where", `${boardTitle} › ${target}`);
      where.title = [boardTitle, ...(state.crumbs.length && !state.picked.region ? crumbNames(t, state.crumbs, state.picked) : [target])].join(" › ");
      // Orca: step to the parent (↑) or back to the child (↓), also with Alt+↑/↓ while typing.
      const board = boards.get(state.boardId);
      const step = (dir: "parent" | "child") => {
        if (board) post(board, { type: "pick-step", dir });
      };
      head.append(el("b", "", t("newComment")), where);
      // A box the person drew has no parent or child to step to.
      if (!state.picked.region) {
        head.append(
          button(t("pickParent"), "arrowUp", () => step("parent"), "dc-btn dc-icon dc-mini"),
          button(t("pickChild"), "arrowDown", () => step("child"), "dc-btn dc-icon dc-mini"),
        );
      }
      const box = composer(state.draft, t("addComment"), t("adding"), async (text) => {
          const owner = slug;
          if (!owner) return;
          const comment = await api.addComment(owner, text, { artboardId: state.boardId, ...state.picked }, state.pics.files);
          if (slug !== owner) return;
          comments = [...comments, comment];
          closePopover();
          refreshComments();
          // The comment waits in the list, with Send: show it, or say where it is when the panel was closed on purpose.
          if (!sideOpen() && sideManual !== false && host.clientWidth >= 900) setSide("comments");
          else if (!sideOpen()) {
            sideTab = "comments";
            // Said once per design: after the first, the badge on the panel button is enough.
            if (!toldSaved.has(owner)) {
              toldSaved.add(owner);
              toast(t("commentSaved"), { ok: true });
            }
          }
          else if (sideTab !== "comments") setSide("comments");
        }, closePopover, { draft: state.pics, saved: [] });
      const area = box.querySelector("textarea");
      area?.addEventListener("input", () => {
        state.draft = area.value;
      });
      area?.addEventListener("keydown", (event) => {
        if (state.picked.region || !event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
        event.preventDefault();
        step(event.key === "ArrowUp" ? "parent" : "child");
      });
      node.append(head, box);
      area?.focus();
    } else {
      const comment = comments.find((candidate) => candidate.id === state.id);
      if (!comment) return;
      const head = el("div", "dc-popover-head");
      head.append(el("span", `dc-num ${comment.status}`, String(comment.number)), el("b", "", t(`status_${comment.status}`)));
      head.append(el("span", "dc-spacer"), button(t("close"), "close", closePopover, "dc-btn dc-icon"));
      const boardTitle = design?.artboards.find((candidate) => candidate.id === comment.anchor.artboardId)?.title ?? comment.anchor.artboardId;
      const targetText = elementName(t, comment.anchor);
      const sub = el("div", "dc-popover-sub", t("commentOn", { artboard: boardTitle, target: targetText }));
      sub.title = sub.textContent ?? "";
      node.append(head, sub);
      if (state.editing) {
        const pics = (state.pics ??= { files: [], removed: [] });
        node.append(
          composer(comment.body, t("save"), t("saving"), async (text) => {
            const owner = slug;
            if (!owner) return;
            // An edited comment the agent already saw goes out again with the next batch.
            const patch = comment.status === "sent" ? { body: text, status: "pending" as const } : { body: text };
            const updated = await api.updateComment(owner, comment.id, { ...patch, ...(pics.files.length ? { addImages: pics.files } : {}), ...(pics.removed.length ? { removeImages: pics.removed } : {}) });
            if (slug !== owner) return;
            // A name that was taken off may be given to a new picture later: the old one must not show in its place.
            for (const name of pics.removed) imageCache.delete(`${owner}/${name}`);
            comments = comments.map((candidate) => (candidate.id === updated.id ? updated : candidate));
            state.editing = false;
            state.pics = undefined;
            refreshComments();
          }, () => {
            state.editing = false;
            state.pics = undefined;
            renderPopover();
          }, { draft: pics, saved: comment.images ?? [] }),
        );
      } else {
        const bodyNode = el("div", "dc-popover-body", comment.body);
        bodyNode.tabIndex = 0;
        node.append(bodyNode);
        const pictures = pictureRow(comment, "dc-pics");
        if (pictures) node.append(pictures);
        if (comment.thread?.length) {
          const earlier = el("div", "dc-resolution dc-exchange");
          for (const entry of comment.thread) earlier.append(el("div", `dc-exchange-line dc-by-${entry.by}`, exchangeLine(entry)));
          earlier.tabIndex = 0;
          node.append(earlier);
        }
        if (comment.resolution) {
          const note = el("div", "dc-resolution", `✓ ${speaker()}: ${comment.resolution}`);
          note.tabIndex = 0;
          node.append(note);
        }
        if (comment.status === "resolved") node.append(reopenControls(comment, "dc-reopen-row"));
        const row = el("div", "dc-row");
        const change = async (patch: { status: CommentStatus }) => {
          const owner = slug;
          if (!owner) return;
          try {
            const updated = await api.updateComment(owner, comment.id, patch);
            if (slug !== owner) return;
            comments = comments.map((candidate) => (candidate.id === updated.id ? updated : candidate));
            refreshComments();
          } catch (error) {
            fail(error);
          }
        };
        row.append(
          button(t("delete"), "trash", () => {
            if (!slug) return;
            const deleted = slug;
            // The worker removes a deleted comment's pictures, so they are read first (the thumbnails usually have them
            // already) and held for Undo, which sends them again with the comment it puts back.
            const held = Promise.all((comment.images ?? []).map((name) => commentImageSrc(deleted, name).then((url) => dataUrlFile(url, name), () => null)));
            held.then(() => api.deleteComment(deleted, comment.id)).then(() => {
              if (slug !== deleted) return;
              comments = comments.filter((candidate) => candidate.id !== comment.id);
              closePopover();
              refreshComments();
              toast(t("commentDeleted"), { action: {
                label: t("undo"),
                run: () => {
                  if (slug !== deleted) return;
                  // The API takes a status but not a resolution note: a resolved comment comes back resolved, without its note.
                  held.then((files) => api.addComment(deleted, comment.body, comment.anchor, files.filter((file): file is File => file !== null))).then(async (back) => {
                    if (comment.status !== "pending") back = await api.updateComment(deleted, back.id, { status: comment.status });
                    if (slug !== deleted) return;
                    comments = [...comments, back];
                    refreshComments();
                  }).catch(fail);
                },
              } });
            }, fail);
          }, "dc-btn dc-icon dc-danger-hover"),
          el("span", "dc-spacer"),
        );
        if (comment.status !== "resolved") {
          row.append(
            button(t("edit"), "edit", () => {
              state.editing = true;
              renderPopover();
            }),
            button(t("resolve"), "check", () => void change({ status: "resolved" })),
          );
        }
        node.append(row);
      }
    }
    positionPopover();
  }

  // ---- Sending -----------------------------------------------------------------------------

  /** The send sheet's top row: how many comments, on which design, and on which artboard when they share one. */
  function sendFacts(batch: Comment[]): Array<[string, string]> {
    const boardIds = new Set(batch.map((comment) => comment.anchor.artboardId));
    const titleOf = (id: string) => design?.artboards.find((candidate) => candidate.id === id)?.title ?? id;
    return [
      [t("factComments"), String(batch.length)],
      [t("factDesign"), design?.manifest?.title ?? slug ?? ""],
      boardIds.size === 1 ? [t("factArtboard"), titleOf([...boardIds][0]!)] : [t("factArtboards"), String(boardIds.size)],
    ];
  }

  async function sendComments(): Promise<void> {
    const batch = pending();
    // Everything the request says is fixed here, before anything is awaited: the batch, its design, the
    // agent picked for it and the sheet's facts stay this design's even when another is shown meanwhile.
    const owner = slug;
    const manifest = design?.manifest ?? null;
    if (!owner || batch.length === 0 || sending || looking) return;
    let target = chosenAgent;
    const facts = sendFacts(batch);
    const text = commentsPrompt(owner, manifest, batch);
    const summary = commentsSummary(manifest, batch, (anchor) => elementName(t, anchor));
    sending = true;
    sendConfirmed = false;
    renderSide();
    try {
      if (target) {
        const found = await api.sendAgents?.(owner).catch(() => null);
        if (found) {
          const model = sheetModel(found.rows, found.preferred);
          if (!model.options.some((option) => option.terminalId === target)) target = null;
          if (slug === owner) dropGoneAgent(model);
        }
      }
      await api.sendToAgent(
        { text, kind: "comments", slug: owner, summary, ...(target ? { terminalId: target } : {}), facts },
        () => {
          sendConfirmed = true;
          renderSide();
        },
      );
      await api.markSent(owner, batch.map((comment) => comment.id));
      const sentIds = new Set(batch.map((comment) => comment.id));
      const now = Date.now();
      // Another design shown meanwhile keeps its own comments and state; this one's are read again when it is opened.
      if (slug === owner) {
        comments = comments.map((comment) => (sentIds.has(comment.id) ? { ...comment, status: "sent" as const, sentAt: now } : comment));
        for (const id of sentIds) flash.add(id);
        sentBatch = { slug: owner, ids: sentIds };
        setFinished(null);
        settled = false;
        sawWorking = false;
        sentFlash = true;
        if (sentFlashTimer) clearTimeout(sentFlashTimer);
        sentFlashTimer = setTimeout(() => {
          sentFlash = false;
          renderSide();
        }, 600);
      }
      toast(t(batch.length === 1 ? "sent_one" : "sent_other", { count: String(batch.length) }), { ok: true });
    } catch (error) {
      fail(error);
    } finally {
      sending = false;
      refreshComments();
      renderStatus();
      // The side panel was drawn again while the sheet was open, so focus fell to the page: it goes back to the Send button that opened the sheet.
      const active = doc.activeElement;
      if (!active || active === doc.body || active === root) root.querySelector<HTMLElement>('[data-testid="design-canvas-send"]')?.focus();
    }
  }

  // ---- Modes -------------------------------------------------------------------------------

  /** Where the pointer last was over the canvas, for the board Preview starts on. */
  let pointer: { x: number; y: number } | null = null;

  /** The tool Preview was entered from, which P (or a second Preview) goes back to. */
  let previewReturn: CanvasMode = "move";

  function setMode(next: CanvasMode): void {
    // The look at earlier pages writes and points at nothing: Move and Comment are Hand there, so leaving Preview (which goes back to
    // the tool it came from) still ends in a tool the look allows.
    if (looking && (next === "move" || next === "comment")) next = "hand";
    const wasMove = mode === "move";
    const enteringPreview = next === "preview" && mode !== "preview";
    if (enteringPreview) {
      previewReturn = mode;
      previewZoom();
    }
    mode = next;
    root.dataset.mode = mode;
    for (const board of boards.values()) board.handle.hidden = mode === "preview" || !!looking;
    if (mode === "preview") closePopup();
    // The move grip takes room in each label, so the labels are fitted again.
    if (wasMove !== (mode === "move")) {
      for (const board of boards.values()) board.labelZoom = NaN;
      queueLabels();
    }
    for (const [name, node] of tools) {
      node.classList.toggle("dc-on", name === mode);
      node.setAttribute("aria-pressed", String(name === mode));
    }
    // Hand: the artboards stop taking the pointer, so a drag anywhere pans
    const panning = mode === "hand" || spaceHeld;
    viewport.classList.toggle("dc-grab", panning);
    world.classList.toggle("dc-panning", panning);
    broadcast({ type: "mode", mode });
    if (mode !== "comment" && popover?.state.kind === "new" && !draftAtRisk()) closePopover();
    renderSide();
  }

  function setGuides(on: boolean): void {
    guides = on;
    guidesButton.classList.toggle("dc-on", on);
    guidesButton.setAttribute("aria-pressed", String(on));
    broadcast({ type: "guides", on });
  }

  /** True on narrow editors, where the open side panel floats over the canvas. */
  function sideOverlays(): boolean {
    return sideOpen() && win?.getComputedStyle(side).position === "absolute";
  }

  function sideOpen(): boolean {
    return !side.classList.contains("dc-closed");
  }

  /** A manual open or close: remembered for the workspace, and the design's own default no longer applies. */
  /** The person opened the Review tab: "Claude resolved N · review" has been seen. */
  function seenReview(): void {
    if (resolvedNews === 0) return;
    resolvedNews = 0;
    if (resolvedNewsTimer) clearTimeout(resolvedNewsTimer);
    resolvedNewsTimer = null;
    renderPill();
  }

  function userSide(tab: SideTab | null): void {
    if (tab === "comments") seenReview();
    sideManual = tab !== null;
    options.onSideChange?.(sideManual);
    setSide(tab);
  }

  /** The tab to open on: the wanted one, unless it is empty and the other has something in it. */
  function tabWithItems(wanted: SideTab): SideTab {
    const comments_ = comments.filter(isOpen).length;
    const tweaks_ = declaredTweaks().length;
    if (wanted === "comments" && comments_ === 0 && tweaks_ > 0) return "tweaks";
    if (wanted === "tweaks" && tweaks_ === 0 && comments_ > 0) return "comments";
    return wanted;
  }

  /** The panel for a freshly shown design: the person's last choice, else open only when there is something in it. */
  function autoSide(): void {
    const comments_ = comments.filter(isOpen).length;
    const tweaks_ = declaredTweaks().length;
    const wide = host.clientWidth >= 900;
    // A design with neither comments nor tweaks keeps the panel shut, whatever was remembered.
    const open = comments_ + tweaks_ > 0 && (sideManual ?? wide);
    if (!open) return setSide(null);
    setSide(tabWithItems(sideTab));
  }

  /** Entering Preview with the whole design under 50%: glide to the board under the pointer, else the first board. */
  function previewZoom(): void {
    const { width, height } = visibleSize();
    if (view.zoom >= 0.5 || fitView(contentBounds(), width, height - DOCK_RESERVE).zoom >= 0.5) return;
    let target: Board | undefined;
    if (pointer) {
      const rect = viewport.getBoundingClientRect();
      const wx = (pointer.x - rect.left - view.x) / view.zoom;
      const wy = (pointer.y - rect.top - view.y) / view.zoom;
      for (const board of boards.values()) {
        const at = board.placed;
        if (at && wx >= at.x && wx <= at.x + at.width && wy >= at.y - LABEL_HEIGHT && wy <= at.y + at.height) target = board;
      }
    }
    target ??= design?.artboards.map((artboard) => boards.get(artboard.id)).find((board) => board?.placed) ?? undefined;
    if (target) zoomToBoard(target.view.id);
  }

  function setSide(tab: SideTab | null): void {
    if (tab === "checks" && looking) return;
    // Leaving the Comments list counts as having looked at the new resolutions.
    if (sideOpen() && sideTab === "comments" && tab !== "comments" && unseen.size > 0) {
      unseen.clear();
      renderSide();
    }
    // Still at the last Fit: the design follows the visible area (a docked panel resizes the canvas, a floating one covers it).
    const wasOpen = sideOpen();
    const refit = !userMoved && (tab !== null) !== wasOpen && [...boards.values()].some((board) => board.placed);
    // Closed, the panel slides shut and is inert: its controls can take no focus or clicks while hidden.
    side.classList.toggle("dc-closed", tab === null);
    side.toggleAttribute("inert", tab === null);
    if (tab) sideTab = tab;
    commentsPane.hidden = sideTab !== "comments";
    tweaksPane.hidden = sideTab !== "tweaks";
    checksPane.hidden = sideTab !== "checks";
    commentsTab.classList.toggle("dc-on", sideTab === "comments");
    tweaksTab.classList.toggle("dc-on", sideTab === "tweaks");
    checksTab.classList.toggle("dc-on", sideTab === "checks");
    commentsTab.setAttribute("aria-selected", String(sideTab === "comments"));
    tweaksTab.setAttribute("aria-selected", String(sideTab === "tweaks"));
    checksTab.setAttribute("aria-selected", String(sideTab === "checks"));
    commentsTab.tabIndex = sideTab === "comments" ? 0 : -1;
    tweaksTab.tabIndex = sideTab === "tweaks" ? 0 : -1;
    checksTab.tabIndex = sideTab === "checks" ? 0 : -1;
    sideButton.classList.toggle("dc-on", tab !== null);
    sideButton.setAttribute("aria-expanded", String(tab !== null));
    placeDock();
    if (refit) {
      if (sideOverlays() || (!sideOpen() && win?.getComputedStyle(side).position === "absolute")) fitGlide();
      else {
        // Docked: the canvas resizes over the panel's slide, and each resize re-fits.
        fitFollows = true;
        if (fitFollowsTimer) clearTimeout(fitFollowsTimer);
        fitFollowsTimer = setTimeout(() => (fitFollows = false), 400);
      }
    }
    sendTweakScan();
    // Opening Checks starts them; leaving it lets pages that were loaded only for the checks go again.
    queueMounts();
    pumpChecks();
    renderChecks();
  }

  function handleKey(key: string, meta: boolean, shift: boolean): boolean {
    // A dialog is open: only its Escape is taken, so a key forwarded from an artboard cannot undo or retool behind it (RR2-3).
    if (modal && key !== "Escape") return false;
    // Tools, zoom and guides wait until a design is on the canvas.
    if (!design?.manifest && key !== "Escape" && !(meta && (key === "z" || key === "Z" || key === "y" || key === "Y"))) return false;
    // Zoom takes the bare keys as well as Cmd/Ctrl: Orca can keep Cmd+= and Cmd+- for its own zoom, so these are the ones that reliably arrive.
    if (key === "=" || key === "+") zoomStep(1);
    else if (key === "-") zoomStep(-1);
    else if (key === "0") fit();
    else if (key === "1") zoomTo100();
    else if (shift && (key === "G" || key === "g")) setGuides(!guides);
    else if (meta && (key === "z" || key === "Z")) void (shift ? redo() : undo());
    // Ctrl+Y is the redo that Windows and Linux people expect (Ctrl+Shift+Z works too).
    else if (meta && !shift && (key === "y" || key === "Y")) void redo();
    else if (!meta && !shift && key === "v") setMode("move");
    else if (!meta && !shift && key === "h") setMode("hand");
    else if (!meta && !shift && key === "c") setMode("comment");
    else if (!meta && !shift && key === "p") setMode(mode === "preview" ? previewReturn : "preview");
    else if (key === "Escape") {
      if (popup) closePopup();
      else if (menu) closeMenu();
      else if (modal) closeModal();
      else if (restoreAsk) cancelRestore();
      else if (looking) void endLook(true);
      else if (popover) closePopover();
      else if (sideOverlays()) userSide(null);
      else if (mode === "comment") setMode("move");
      else return false;
    } else return false;
    return true;
  }

  // ---- Moving ------------------------------------------------------------------------------

  /** The Undo and Redo lists of one design. */
  function history(owner: string): { undo: UndoEntry[]; redo: UndoEntry[] } {
    let found = histories.get(owner);
    if (!found) histories.set(owner, (found = { undo: [], redo: [] }));
    return found;
  }

  /** A change made in `owner` that Undo can take back; a new change ends what Redo had. */
  function remember(owner: string, entry: UndoEntry): void {
    const list = history(owner);
    list.undo.push(entry);
    list.redo.length = 0;
  }

  /**
   * Runs one write to a page of `owner` after earlier writes to it, keeping the page's source hash current.
   * The board is the one the change was made on, so the write goes to that design even after another is shown.
   * On failure it puts the page back with `revert` and reloads the design, when it is still the one shown.
   */
  function writePage(
    board: Board,
    owner: string,
    write: (owner: string, expected: string) => Promise<{ source: string; version: string }>,
    revert: () => void,
    errors: { conflict: string; failed: string },
  ): Promise<boolean> {
    const run = async (): Promise<boolean> => {
      try {
        const result = await write(owner, board.view.source);
        board.view = { ...board.view, source: result.source };
        board.selfVersion = result.version;
        return true;
      } catch (error) {
        const shown = slug === owner;
        if (shown) revert();
        const message = describeFailure(error);
        toast(/changed on disk/.test(message) ? t(errors.conflict, { file: board.view.file }) : t(errors.failed, { error: message }), { error: true });
        if (shown) void loadDesign();
        return false;
      }
    };
    const next = board.writing.then(run, run);
    board.writing = next.then(() => undefined);
    return next;
  }

  /** Writes one element's style. */
  function writeElement(board: Board, owner: string, dcId: string, style: MoveStyle, revert: MoveStyle): Promise<boolean> {
    return writePage(
      board,
      owner,
      (to, expected) => api.moveElement(to, board.view.id, dcId, style, expected),
      () => post(board, { type: "set-style", dcId, style: revert }),
      { conflict: "moveConflict", failed: "moveFailed" },
    );
  }

  /**
   * A new version waited while text was typed in this page. The typed text is written first, and the page then loads from
   * what the file holds, so it shows the new version and the typing; loading the version that came would drop the typing
   * from the screen while the file keeps it.
   */
  async function reloadAfterTyping(board: Board): Promise<void> {
    const frame = board.frame;
    const wrote = board.selfVersion;
    await board.writing;
    if (board.frame !== frame || !board.frame) return;
    // Typing began again while the write was going: it waits for that typing too.
    if (board.editing) {
      board.reloadWaiting = true;
      return;
    }
    if (board.selfVersion === wrote) {
      loadFrame(board);
      return;
    }
    board.selfVersion = null;
    await loadDesign();
  }

  /** Writes one text node's text, which the page shows already. */
  function writeText(board: Board, owner: string, target: TextTarget, from: string, to: string): Promise<boolean> {
    return writePage(
      board,
      owner,
      (into, expected) => api.editText(into, board.view.id, target, from, to, expected),
      () => post(board, { type: "set-text", target, text: from }),
      { conflict: "textConflict", failed: "textFailed" },
    );
  }

  async function textEdited(board: Board, target: TextTarget, before: string, after: string): Promise<void> {
    const owner = slug;
    if (!owner) return;
    if (await writeText(board, owner, target, before, after)) remember(owner, { kind: "text", boardId: board.view.id, target, before, after });
  }

  /** Nudges and drags arrive as they happen: merge them and write once they go quiet (first before, last after, per property). */
  function queueMove(board: Board, dcId: string, before: MoveStyle, after: MoveStyle): void {
    if (!slug) return;
    const key = `${board.view.id}\u0000${dcId}`;
    const existing = pendingMoves.get(key);
    if (existing) clearTimeout(existing.timer);
    const entry = {
      slug,
      board,
      dcId,
      before: { ...before, ...existing?.before },
      after: { ...existing?.after, ...after },
      timer: setTimeout(() => void flush(key), 250),
    };
    pendingMoves.set(key, entry);
  }

  async function flush(key: string): Promise<void> {
    const entry = pendingMoves.get(key);
    if (!entry) return;
    pendingMoves.delete(key);
    clearTimeout(entry.timer);
    if (await writeElement(entry.board, entry.slug, entry.dcId, entry.after, entry.before)) {
      remember(entry.slug, { kind: "element", boardId: entry.board.view.id, dcId: entry.dcId, before: entry.before, after: entry.after });
    }
  }

  /**
   * Writes now the moves still waiting, each to its own design (before another design is shown, or the canvas closes),
   * and waits until every write to a page has landed: Undo and Redo start from what is in the file.
   */
  async function flushMoves(): Promise<void> {
    await Promise.all([...pendingMoves.keys()].map((key) => flush(key)));
    await Promise.all([...boards.values()].map((board) => commitWidth(board)));
    await Promise.all([...boards.values()].map((board) => board.writing));
  }

  async function applyEntry(owner: string, entry: UndoEntry, side: "before" | "after"): Promise<boolean> {
    const board = boards.get(entry.boardId);
    if (!board || slug !== owner) return false;
    if (entry.kind === "element") {
      const style = entry[side];
      post(board, { type: "set-style", dcId: entry.dcId, style: style as Record<string, string> });
      return writeElement(board, owner, entry.dcId, style, side === "before" ? entry.after : entry.before);
    }
    if (entry.kind === "text") {
      const [from, to] = side === "before" ? [entry.after, entry.before] : [entry.before, entry.after];
      post(board, { type: "set-text", target: entry.target, text: to });
      const written = await writeText(board, owner, entry.target, from, to);
      // A refused change leaves the page showing text the file does not have: the board is loaded again from the design.
      if (!written && slug === owner) void reloadBoard(board);
      return written;
    }
    if (entry.kind === "width") {
      const width = entry[side];
      try {
        await api.resizeArtboard(owner, entry.boardId, width);
        if (slug === owner) setBoardWidth(board, width);
        return true;
      } catch (error) {
        toast(t("resizeFailed", { error: describeFailure(error) }), { error: true });
        return false;
      }
    }
    const position = entry[side];
    try {
      await api.moveArtboard(owner, entry.boardId, position);
      if (slug === owner) setBoardPosition(board, position);
      return true;
    } catch (error) {
      toast(t("moveFailed", { error: describeFailure(error) }), { error: true });
      return false;
    }
  }

  async function undo(): Promise<void> {
    const owner = slug;
    // Undo changes the pages as they are now, which the look at earlier pages does not show.
    if (!owner || looking) return;
    await flushMoves();
    const list = history(owner);
    const entry = list.undo.pop();
    if (!entry) return;
    if (await applyEntry(owner, entry, "before")) list.redo.push(entry);
  }

  async function redo(): Promise<void> {
    const owner = slug;
    if (!owner || looking) return;
    await flushMoves();
    const list = history(owner);
    const entry = list.redo.pop();
    if (!entry) return;
    if (await applyEntry(owner, entry, "after")) list.undo.push(entry);
  }

  function setBoardPosition(board: Board, position: { x: number; y: number } | null): void {
    const { x: _x, y: _y, ...rest } = board.view;
    board.view = position ? { ...rest, x: position.x, y: position.y } : rest;
    queueLayout();
  }

  /** A single press rings the board once the double-click window has passed; only a double-click zooms to it, and the camera never moves on a single press. */
  let focusTimer: ReturnType<typeof setTimeout> | null = null;
  function focusSoon(boardId: string): void {
    if (focusTimer) clearTimeout(focusTimer);
    focusTimer = setTimeout(() => {
      focusTimer = null;
      highlightBoard(boardId);
    }, DOUBLE_PRESS_MS);
  }
  function openBoard(boardId: string): void {
    if (focusTimer) clearTimeout(focusTimer);
    focusTimer = null;
    zoomToBoard(boardId);
  }

  /** In the Move tool an artboard's title drags the artboard; elsewhere a click on it rings it. */
  const DOUBLE_PRESS_MS = 250;
  let lastPress: { id: string; at: number; x: number; y: number } | null = null;
  function startBoardDrag(board: Board, event: PointerEvent): void {
    if (event.button !== 0) return;
    event.stopPropagation();
    // A double-click may not reach the label (the second press can land off it), so the second press itself
    // is the request to go to the board.
    // Chromium reports detail 0 on pointerdown, so the presses are counted here: same board, within 400 ms and 4 px.
    const last = lastPress;
    lastPress = { id: board.view.id, at: event.timeStamp, x: event.clientX, y: event.clientY };
    const again = !!last && last.id === board.view.id && event.timeStamp - last.at <= DOUBLE_PRESS_MS && Math.hypot(event.clientX - last.x, event.clientY - last.y) <= 4;
    if (again && board.placed && !(event.target as HTMLElement).closest("button.dc-board-reload, button.dc-board-size")) {
      lastPress = null;
      event.preventDefault();
      openBoard(board.view.id);
      return;
    }
    if (mode !== "move" || !board.placed) {
      if (mode !== "hand") focusSoon(board.view.id);
      return;
    }
    event.preventDefault();
    if (focusTimer) clearTimeout(focusTimer);
    focusTimer = null;
    const start = { x: board.placed.x, y: board.placed.y };
    const before = board.view.x !== undefined && board.view.y !== undefined ? { x: board.view.x, y: board.view.y } : null;
    const from = { x: event.clientX, y: event.clientY };
    let moved = false;
    board.label.setPointerCapture(event.pointerId);
    world.classList.add("dc-panning");
    const move = (next: PointerEvent) => {
      const dx = (next.clientX - from.x) / view.zoom;
      const dy = (next.clientY - from.y) / view.zoom;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 3 / view.zoom) return;
      moved = true;
      if (!board.placed) return;
      board.placed = { ...board.placed, x: Math.round(start.x + dx), y: Math.round(start.y + dy) };
      board.wrap.style.left = `${board.placed.x}px`;
      board.wrap.style.top = `${board.placed.y}px`;
      positionPopover();
    };
    const up = () => {
      board.label.removeEventListener("pointermove", move);
      board.label.removeEventListener("pointerup", up);
      board.label.removeEventListener("pointercancel", up);
      if (mode !== "hand" && !spaceHeld) world.classList.remove("dc-panning");
      if (!moved) {
        focusSoon(board.view.id);
        return;
      }
      if (!board.placed || !slug) return;
      const owner = slug;
      const after = { x: board.placed.x, y: board.placed.y };
      userMoved = true;
      setBoardPosition(board, after);
      api.moveArtboard(owner, board.view.id, after).then(
        () => remember(owner, { kind: "artboard", boardId: board.view.id, before, after }),
        (error) => {
          if (slug === owner) setBoardPosition(board, before);
          toast(t("moveFailed", { error: describeFailure(error) }), { error: true });
        },
      );
    };
    board.label.addEventListener("pointermove", move);
    board.label.addEventListener("pointerup", up);
    board.label.addEventListener("pointercancel", up);
  }

  // ---- Artboard width ----------------------------------------------------------------------
  // The strip on an artboard's right edge changes its width live (the page reflows as in a narrower or wider browser);
  // the width is saved once, on release, a menu choice, or a moment after the last key.

  const MIN_WIDTH = 160;
  const MAX_WIDTH = 4096;
  /** A drag snaps to a device width when it is this close on screen. */
  const SNAP_PX = 8;
  const KEY_SAVE_MS = 500;
  const DEVICES = [
    { name: "sizeMobile", width: SIZE_PRESETS.mobile.width },
    { name: "sizeTablet", width: SIZE_PRESETS.tablet.width },
    { name: "sizeDesktop", width: SIZE_PRESETS.desktop.width },
  ] as const;

  function deviceName(width: number): string | null {
    const found = DEVICES.find((device) => device.width === width);
    return found ? t(found.name) : null;
  }

  /** Shows a width that is not saved yet: the frame, the readout, the label and the handle's value. */
  function showLiveWidth(board: Board, width: number): void {
    board.liveWidth = width;
    board.wrap.style.width = `${width}px`;
    if (board.frame) board.frame.style.width = `${width}px`;
    if (board.idle) board.idle.style.width = `${width}px`;
    const device = deviceName(width);
    board.readout.textContent = device ? t("widthReadoutDevice", { width: String(width), device }) : t("widthReadout", { width: String(width) });
    board.readout.hidden = false;
    board.handle.setAttribute("aria-valuenow", String(width));
    board.handle.setAttribute("aria-valuetext", board.readout.textContent);
    boardLabel(board);
    positionPopover();
  }

  /** Makes a width the artboard's own, in memory: the neighbours are laid out again around it. */
  function setBoardWidth(board: Board, width: number): void {
    board.view = { ...board.view, width };
    board.liveWidth = null;
    board.readout.hidden = true;
    board.handle.setAttribute("aria-valuenow", String(width));
    board.handle.removeAttribute("aria-valuetext");
    board.wrap.style.width = `${width}px`;
    if (board.frame) board.frame.style.width = `${width}px`;
    if (board.idle) board.idle.style.width = `${width}px`;
    userMoved = true;
    boardLabel(board);
    queueLayout();
  }

  /** Saves the width on show (or `to`, a menu choice) and remembers it for Undo. A width equal to the saved one writes nothing. */
  async function commitWidth(board: Board, to = board.liveWidth): Promise<void> {
    if (board.resizeTimer) clearTimeout(board.resizeTimer);
    board.resizeTimer = null;
    const owner = slug;
    if (to === null || !owner) return;
    // The look at earlier pages shows a snapshot's widths: nothing there is saved into the design.
    if (looking) return setBoardWidth(board, board.view.width);
    const from = board.view.width;
    setBoardWidth(board, to);
    if (to === from) return;
    try {
      await api.resizeArtboard(owner, board.view.id, to);
      remember(owner, { kind: "width", boardId: board.view.id, before: from, after: to });
    } catch (error) {
      if (slug === owner) setBoardWidth(board, from);
      toast(t("resizeFailed", { error: describeFailure(error) }), { error: true });
    }
  }

  function wireResize(board: Board): void {
    const { handle } = board;
    handle.setAttribute("aria-valuenow", String(board.view.width));
    let drag: { x: number; width: number; zoom: number } | null = null;
    handle.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.preventDefault();
      if (board.resizeTimer) clearTimeout(board.resizeTimer);
      closePopup();
      drag = { x: event.clientX, width: board.liveWidth ?? board.view.width, zoom: view.zoom };
      handle.setPointerCapture?.(event.pointerId);
      // The pages stop taking the pointer, so the drag goes on over them.
      world.classList.add("dc-panning");
      board.wrap.classList.add("dc-resizing");
    });
    handle.addEventListener("pointermove", (event) => {
      if (!drag) return;
      let width = Math.round(drag.width + (event.clientX - drag.x) / drag.zoom);
      width = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width));
      const near = DEVICES.filter((device) => Math.abs(device.width - width) * drag!.zoom <= SNAP_PX).sort((a, b) => Math.abs(a.width - width) - Math.abs(b.width - width))[0];
      showLiveWidth(board, near ? near.width : width);
    });
    const end = (save: boolean) => {
      if (!drag) return;
      drag = null;
      board.wrap.classList.remove("dc-resizing");
      if (mode !== "hand" && !spaceHeld) world.classList.remove("dc-panning");
      if (save) void commitWidth(board);
      else setBoardWidth(board, board.view.width);
    };
    handle.addEventListener("pointerup", () => end(true));
    handle.addEventListener("pointercancel", () => end(false));
    // A capture lost without a release (the window lost the pointer) ends the drag where it is, rather than leaving it stuck.
    handle.addEventListener("lostpointercapture", () => end(true));
    handle.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter" || event.key === "ContextMenu") {
        event.preventDefault();
        event.stopPropagation();
        // The menu hangs from the label, where a pointer would have found it: the handle is as tall as the page.
        toggleBoardMenu(board, board.nodes.size.hidden ? board.nodes.name : board.nodes.size);
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      event.preventDefault();
      event.stopPropagation();
      const step = (event.shiftKey ? 1 : 10) * (event.key === "ArrowRight" ? 1 : -1);
      showLiveWidth(board, Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, (board.liveWidth ?? board.view.width) + step)));
      if (board.resizeTimer) clearTimeout(board.resizeTimer);
      board.resizeTimer = setTimeout(() => void commitWidth(board), KEY_SAVE_MS);
    });
    // Leaving the handle saves what was keyed: nothing waits on a timer once the focus is elsewhere.
    handle.addEventListener("blur", () => {
      if (board.resizeTimer) void commitWidth(board);
    });
  }

  /** What an artboard's menu offers. Entries for more actions are added here. */
  function boardMenuEntries(board: Board): PopupItem[] {
    // The look at earlier pages changes nothing: a picture of the page as it was is all its menu offers.
    if (looking) return [{ label: t("exportPng"), icon: "download", onPick: () => void exportPng(board) }];
    const current = board.view.width;
    const entries: PopupItem[] = DEVICES.map((device) => ({
      label: t(device.name),
      meta: String(device.width),
      checked: current === device.width,
      onPick: () => void commitWidth(board, device.width),
    }));
    if (board.openedWidth !== current) {
      entries.push(null, { label: t("sizeBack", { width: String(board.openedWidth) }), onPick: () => void commitWidth(board, board.openedWidth) });
    }
    entries.push(null, { label: t("variantsAsk"), icon: "sparkles", onPick: () => void askVariants(board) });
    if (groupOf(board.view)) entries.push({ label: t("variantKeep"), icon: "check", onPick: () => keepThisOne(board) });
    entries.push(null, { label: t("buildArtboard"), icon: "terminal", onPick: () => void askBuild(board.view.id, board.view.title) });
    entries.push(null, { label: t("exportPng"), icon: "download", onPick: () => void exportPng(board) });
    return entries;
  }

  // ---- Variants ----------------------------------------------------------------------------

  let askingVariants = false;

  /** Opens the send sheet for 2 or 3 alternatives of this artboard; the sheet shows the request as the choices change it. */
  async function askVariants(board: Board): Promise<void> {
    // The request is this design's and this artboard's, whatever is shown while the sheet is open.
    const owner = slug;
    const manifest = design?.manifest ?? null;
    const id = board.view.id;
    // The look at earlier pages shows a snapshot's manifest: a request is about the pages as they are now.
    if (!owner || !manifest || looking || askingVariants || !manifest.artboards.some((artboard) => artboard.id === id)) return;
    // A design holds MAX_ARTBOARDS artboards; the agent's validate refuses more, so the sheet only offers what fits.
    const room = MAX_ARTBOARDS - manifest.artboards.length;
    if (room < 2) {
      toast(t("variantsNoRoom", { count: String(manifest.artboards.length), max: String(MAX_ARTBOARDS) }), { error: true });
      return;
    }
    askingVariants = true;
    const compose = (count: number, explore: string) => variantsPrompt(owner, manifest, id, count, explore);
    try {
      await api.sendToAgent({
        text: compose(2, ""),
        kind: "variants",
        slug: owner,
        ...(chosenAgent ? { terminalId: chosenAgent } : {}),
        facts: [
          [t("factDesign"), manifest.title],
          [t("factArtboard"), board.view.title],
        ],
        variants: { count: 2, explore: "", compose, max: Math.min(3, room) },
      });
      toast(t("variantsAsked", { title: board.view.title }), { ok: true });
    } catch (error) {
      fail(error);
    } finally {
      askingVariants = false;
    }
  }

  let askingBuild = false;

  /** Opens the send sheet for building the design (or one artboard of it) in the project; it warns, without blocking, of comments still open. */
  async function askBuild(artboardId: string | null, artboardTitle?: string): Promise<void> {
    const owner = slug;
    const manifest = design?.manifest ?? null;
    if (!owner || !manifest || looking || askingBuild) return;
    askingBuild = true;
    const open = comments.filter((comment) => comment.status !== "resolved").length;
    try {
      await api.sendToAgent({
        text: buildPrompt(owner, manifest, { ...tweakValues }, comments, artboardId),
        kind: "build",
        slug: owner,
        ...(chosenAgent ? { terminalId: chosenAgent } : {}),
        facts: [
          [t("factDesign"), manifest.title],
          ...(artboardId ? [[t("factArtboard"), artboardTitle ?? artboardId] as [string, string]] : []),
        ],
        ...(open > 0 ? { note: t(open === 1 ? "buildOpen_one" : "buildOpen_other", { count: String(open) }) } : {}),
        review: true,
      });
      toast(t("buildAsked", { what: artboardId ? (artboardTitle ?? artboardId) : manifest.title }), { ok: true });
    } catch (error) {
      fail(error);
    } finally {
      askingBuild = false;
    }
  }

  /** Asks once, in plain words, what keeping this artboard removes; then keeps it. */
  function keepThisOne(board: Board): void {
    const owner = slug;
    const mates = groupOf(board.view)?.filter((mate) => mate.id !== board.view.id);
    if (!owner || looking || keeping || !mates?.length) return;
    const ids = new Set(mates.map((mate) => mate.id));
    const going = comments.filter((comment) => ids.has(comment.anchor.artboardId)).length;
    closeModal();
    modal = el("div", "dc-modal");
    const card = el("div", "dc-card dc-keep");
    card.setAttribute("role", "alertdialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", "dc-keep-title");
    card.setAttribute("aria-describedby", "dc-keep-body");
    const title = el("h2", "", t("keepTitle", { title: board.view.title }));
    title.id = "dc-keep-title";
    const body = el("div", "dc-keep-body");
    body.id = "dc-keep-body";
    const names = mates.map((mate) => mate.title).join(", ");
    body.append(
      el("p", "", t(mates.length === 1 ? "keepArtboards_one" : "keepArtboards_other", { count: String(mates.length), names })),
      el("p", "", going === 0 ? t("keepNoComments") : t(going === 1 ? "keepComments_one" : "keepComments_other", { count: String(going) })),
      el("p", "", t("keepUndoHint")),
    );
    const row = el("div", "dc-row");
    const confirm = button(t("keepConfirm"), "check", () => {
      closeModal();
      void keepNow(owner, board.view.id, board.view.title);
    }, "dc-btn dc-primary");
    row.append(el("span", "dc-spacer"), button(t("cancel"), null, closeModal), confirm);
    card.append(title, body, row);
    modal.append(card);
    modal.addEventListener("pointerdown", (event) => {
      if (event.target === modal) closeModal();
    });
    root.append(modal);
    releaseModal = holdModal(modal, card, closeModal);
    setTimeout(() => confirm.focus(), 0);
  }

  /** A keep on its way: a second one would ask about a group the first is changing. */
  let keeping = false;

  async function keepNow(owner: string, artboardId: string, title: string): Promise<void> {
    if (keeping || looking) return;
    keeping = true;
    try {
      const kept = await api.keepArtboard(owner, artboardId);
      if (slug === owner) await loadDesign();
      toast(t(kept.removedArtboards === 1 ? "keepDone_one" : "keepDone_other", { title, count: String(kept.removedArtboards) }), {
        ok: true,
        action: { label: t("undo"), run: () => void undoKeepNow(owner, kept.undoId) },
      });
    } catch (error) {
      toast(t("keepFailed", { title, error: describeFailure(error) }), { error: true });
    } finally {
      keeping = false;
    }
  }

  async function undoKeepNow(owner: string, undoId: string): Promise<void> {
    // Like Undo, it changes the pages as they are now, which the look at earlier pages does not show.
    if (looking) {
      toast(t("keepUndoLooking"), { error: true });
      return;
    }
    try {
      await api.undoKeep(owner, undoId);
      if (slug === owner) await loadDesign();
      toast(t("keepUndone"), { ok: true });
    } catch (error) {
      toast(t("keepUndoFailed", { error: describeFailure(error) }), { error: true });
    }
  }

  // ---- Export a picture or a file -----------------------------------------------------------

  /** Orca's Save As works from a click, which stays "recent" for a few seconds: work that takes longer shows a Save button. */
  const SAVE_GESTURE_MS = 3000;
  const CAPTURE_MS = 30_000;

  const PAGE_READY_MS = 15_000;

  /** Starts the artboard's page if it is not running, and resolves true once it is ready; false when it cannot load. */
  async function pageReady(board: Board): Promise<boolean> {
    const until = Date.now() + PAGE_READY_MS;
    queueMounts();
    while (!destroyed && boards.get(board.view.id) === board && board.view.html !== null && Date.now() < until) {
      if (board.frame && board.ready && !board.left) return true;
      await new Promise((done) => setTimeout(done, 50));
    }
    return false;
  }

  /** The PNG's own header says how big it is: a picture that does not match what was asked is not saved. */
  function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
    const signature = [137, 80, 78, 71, 13, 10, 26, 10];
    if (bytes.length < 24 || signature.some((byte, i) => bytes[i] !== byte)) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }

  /** Saves in Orca's Save As now, or, when the work outlasted the click, says it is ready and saves from a Save button (a fresh click). */
  async function saveOrOffer(fileName: string, bytes: Uint8Array, mimeType: string, startedAt: number): Promise<void> {
    // The Save button stays until it is used or dismissed, and takes the focus when the person is in the canvas, so it is one key away.
    const offer = () => {
      const inCanvas = !!doc.activeElement && (doc.activeElement === doc.body || root.contains(doc.activeElement));
      toast(t("fileReady", { file: fileName }), { sticky: true, action: { label: t("fileSave"), run: () => void save(false) } });
      if (inCanvas) root.querySelector<HTMLButtonElement>(".dc-toast:not(.dc-leaving) button")?.focus({ preventScroll: true });
    };
    const save = async (inClick: boolean) => {
      try {
        await api.saveFile?.(fileName, bytes, mimeType);
        toast(t("fileSaved", { file: fileName }), { ok: true });
      } catch (error) {
        if ((error as { cancelled?: boolean } | null)?.cancelled) return;
        // Orca refuses a Save As that no recent click asked for; a fresh click on Save is one. Only a refusal of that click is shown.
        if (inClick) return offer();
        toast(t("exportFailed", { error: describeExportFailure(error) }), { error: true });
      }
    };
    if (Date.now() - startedAt <= SAVE_GESTURE_MS) return save(true);
    offer();
  }

  /** Asks the artboard's page for a picture of the whole artboard at 2x, and saves it. A page that can not be drawn whole says why and saves nothing. */
  async function exportPng(board: Board): Promise<void> {
    const startedAt = Date.now();
    const owner = slug;
    const title = board.view.title;
    if (!owner || board.view.html === null) {
      toast(t("pngNotLoaded", { title }), { error: true });
      return;
    }
    // A second click while the first picture is being drawn draws nothing more.
    if (exporting.has(board.view.id)) return;
    exporting.add(board.view.id);
    let failure: string | null = null;
    let bytes: Uint8Array | null = null;
    let width = board.view.width;
    let height = 0;
    try {
      // An artboard off screen has no page running: it is started (inUse keeps it), and drawn once it is ready.
      if (!(await pageReady(board))) {
        if (boards.get(board.view.id) === board && slug === owner) toast(t("pngNotLoaded", { title }), { error: true });
        return;
      }
      if (slug !== owner) return;
      width = board.view.width;
      height = Math.round(board.view.height ?? board.height);
      const id = crypto.randomUUID();
      bytes = await new Promise<Uint8Array>((resolve, reject) => {
        const timer = setTimeout(() => {
          captures.delete(id);
          reject("timeout");
        }, CAPTURE_MS);
        captures.set(id, { board, resolve, reject: (code) => reject(code), timer });
        post(board, { type: "capture", id, width, height, scale: 2 });
      });
    } catch (code) {
      failure = typeof code === "string" ? code : "failed";
    } finally {
      exporting.delete(board.view.id);
      queueMounts();
    }
    if (destroyed || slug !== owner) return;
    const size = bytes ? pngSize(bytes) : null;
    if (bytes && (!size || size.width !== width * 2 || size.height !== height * 2)) failure = "failed";
    if (failure || !bytes) {
      const key = `pngWhy_${["unsupported", "tainted", "too-large", "timeout", "reloaded"].includes(failure ?? "") ? failure : "failed"}`;
      toast(t("pngFailed", { title, reason: t(key as "pngWhy_failed") }), {
        error: true,
        action: { label: t("exportDesignHtml"), run: () => void exportHtmlFromMenu(owner) },
      });
      return;
    }
    const names = [design?.manifest?.title ?? owner, title].map((text, i) => safeFileName(text, i === 0 ? owner : board.view.id));
    await saveOrOffer(`${names[0]} - ${names[1]}.png`, bytes, "image/png", startedAt);
  }

  /** The design as one HTML file, saved in the click, or offered once it is ready. */
  async function exportHtmlFromMenu(target: string): Promise<void> {
    const startedAt = Date.now();
    try {
      const { fileName, html } = await api.exportDesignHtml(target);
      await saveOrOffer(fileName, new TextEncoder().encode(html), "text/html", startedAt);
    } catch (error) {
      if ((error as { cancelled?: boolean } | null)?.cancelled) return;
      toast(t("exportFailed", { error: describeExportFailure(error) }), { error: true });
    }
  }

  function toggleBoardMenu(board: Board, anchor: HTMLElement, point?: { x: number; y: number }): void {
    // A right-click somewhere else moves the open menu there; anything else on the same anchor closes it.
    if (popup?.anchor === anchor && !point) return closePopup();
    openPopup(anchor, boardMenuEntries(board), false, false, point);
  }

  // ---- Tweaks ------------------------------------------------------------------------------

  function declaredTweaks(): Tweak[] {
    return design?.manifest?.tweaks ?? [];
  }

  /** Variables this design's pages were given, so a tweak that goes away is cleared too. */
  const sentVars = new Set<string>();

  function sendTweaks(board?: Board): void {
    const vars: Record<string, string> = Object.fromEntries([...sentVars].map((name) => [name, ""]));
    Object.assign(vars, overrides(declaredTweaks(), tweakValues));
    for (const name of Object.keys(vars)) sentVars.add(name);
    if (board) post(board, { type: "tweaks", vars });
    else broadcast({ type: "tweaks", vars });
  }

  function colorHex(value: string): string | null {
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
    if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
    return /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
  }

  function tweakRow(tweak: Tweak): HTMLElement {
    const row = el("div", "dc-tweak");
    row.dataset.tweak = tweak.id;
    const head = el("div", "dc-tweak-head");
    const valueLabel = el("span", "dc-tweak-value");
    const name = el("span", "dc-tweak-name", tweak.label);
    name.title = tweak.label;
    // Shown while the value differs from its default; the row is rebuilt so the control follows.
    const resetRow = button("", "reopen", () => {
      setTweak(tweak, tweak.default);
      renderTweaks(true);
      const again = tweakRows.get(tweak.var)?.row;
      (again?.querySelector<HTMLElement>("input, select, button.dc-segment[tabindex=\"0\"]") ?? again)?.focus();
      void persistTweaks();
    }, "dc-btn dc-icon dc-reset");
    const resetTip = t("tweakResetTo", { default: formatValue(tweak, tweak.default) });
    resetRow.dataset.tip = resetTip;
    resetRow.setAttribute("aria-label", `${tweak.label}: ${resetTip}`);
    head.append(name, valueLabel, resetRow);
    row.append(head);
    const show = (value: TweakValue) => {
      valueLabel.textContent = tweak.type === "toggle" ? "" : formatValue(tweak, value);
      row.classList.toggle("dc-changed", value !== tweak.default);
    };
    const value = effectiveValue(tweak, tweakValues);
    show(value);
    const change = (next: TweakValue) => {
      const checked = setTweak(tweak, next);
      if (checked !== null) show(checked);
      return checked;
    };
    if (tweak.type === "color") {
      const wrap = el("div", "dc-tweak-color");
      const swatch = el("input");
      swatch.type = "color";
      swatch.setAttribute("aria-label", tweak.label);
      swatch.value = colorHex(String(value)) ?? "#000000";
      const field = el("input", "dc-input");
      field.value = String(value);
      field.spellcheck = false;
      field.setAttribute("aria-label", tweak.label);
      swatch.addEventListener("input", () => {
        field.value = swatch.value;
        change(swatch.value);
      });
      field.addEventListener("change", () => {
        const checked = change(field.value.trim());
        if (checked === null) field.value = String(effectiveValue(tweak, tweakValues));
        else swatch.value = colorHex(String(checked)) ?? swatch.value;
      });
      wrap.append(swatch, field);
      row.append(wrap);
    } else if (tweak.type === "range") {
      const range = el("input", "dc-range");
      range.type = "range";
      range.setAttribute("aria-label", tweak.label);
      range.min = String(tweak.min);
      range.max = String(tweak.max);
      range.step = String(tweak.step ?? "any");
      range.value = String(value);
      range.addEventListener("input", () => change(Number(range.value)));
      row.append(range);
    } else if (tweak.type === "toggle") {
      const label = el("label", "dc-switch");
      const box = el("input");
      box.type = "checkbox";
      box.setAttribute("aria-label", tweak.label);
      box.checked = value === true;
      box.addEventListener("change", () => change(box.checked));
      label.append(box, el("span"));
      head.append(label);
    } else if (tweak.options.length <= 4) {
      const group = el("div", "dc-segments");
      group.setAttribute("role", "radiogroup");
      group.setAttribute("aria-label", tweak.label);
      const buttons = tweak.options.map((option) => {
        const node = button(option.label, null, () => {
          if (change(option.value) === null) return;
          for (const other of buttons) {
            other.classList.toggle("dc-on", other === node);
            other.setAttribute("aria-checked", String(other === node));
            other.tabIndex = other === node ? 0 : -1;
          }
        }, "dc-segment");
        node.setAttribute("role", "radio");
        node.title = option.label;
        node.textContent = option.label;
        node.classList.toggle("dc-on", option.value === value);
        node.setAttribute("aria-checked", String(option.value === value));
        node.tabIndex = option.value === value ? 0 : -1;
        return node;
      });
      if (!buttons.some((b) => b.tabIndex === 0)) buttons[0]!.tabIndex = 0;
      group.addEventListener("keydown", (event) => {
        const keys: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
        const step = keys[event.key];
        if (step === undefined) return;
        event.preventDefault();
        const at = buttons.indexOf(doc.activeElement as HTMLButtonElement);
        const next = buttons[(Math.max(at, 0) + step + buttons.length) % buttons.length]!;
        next.focus();
        next.click();
      });
      group.append(...buttons);
      row.append(group);
    } else {
      const select = el("select", "dc-select");
      for (const option of tweak.options) {
        const node = el("option", "", option.label);
        node.value = option.value;
        select.append(node);
      }
      select.setAttribute("aria-label", tweak.label);
      select.value = String(value);
      select.addEventListener("change", () => change(select.value));
      row.append(select);
    }
    // What this tweak drives: counted by each page, outlined on hover.
    const uses = el("div", "dc-tweak-uses");
    row.append(uses);
    tweakRows.set(tweak.var, { row, uses, tweak });
    row.addEventListener("mouseenter", () => hoverTweak(tweak.var));
    row.addEventListener("mouseleave", () => {
      if (!tweakDragging) hoverTweak(null);
    });
    row.addEventListener("focusin", () => showTweak(tweak.var));
    row.addEventListener("focusout", (event) => {
      if (!tweakDragging && !row.contains(event.relatedTarget as Node | null)) showTweak(null);
    });
    row.addEventListener("pointerdown", (event) => {
      if ((event.target as HTMLElement).closest("input")) tweakDragging = true;
    });
    return row;
  }

  function renderTweakButtons(): void {
    const tweaks = declaredTweaks();
    const changed = Object.keys(prune(tweaks, tweakValues)).length > 0;
    const running = agentStatus === "running" || agentStatus === "initializing";
    // Changed values: writing them in is the one primary action, with Reset and asking as text buttons; untouched: asking is the primary one.
    const empty = tweaks.length === 0;
    placeChildren(tweakActions, [changed || empty ? applyButton : suggestButton]);
    placeChildren(tweakQuiet, changed ? [resetButton, suggestButton] : empty ? [suggestButton] : []);
    applyButton.disabled = applyingTweaks || !changed || Boolean(design?.tweaksError);
    resetButton.disabled = Boolean(design?.tweaksError);
    suggestButton.classList.toggle("dc-primary", !changed && !empty);
    suggestButton.classList.toggle("dc-ghost", changed || empty);
    suggestButton.disabled = askingTweaks || !slug || !design?.manifest;
    tweakHint.textContent = running ? t("agentBusyHint", { agent: agentName() }) : tweaks.length ? t("tweaksHint") : "";
    tweaksCount.textContent = tweaks.length ? String(tweaks.length) : "";
    tweaksTab.replaceChildren(t("tweaks"), tweaksCount);
  }

  /** Sets a slot's buttons, moving nothing when they are already there (so a focused button keeps its focus). */
  function placeChildren(slot: HTMLElement, nodes: HTMLElement[]): void {
    if (slot.children.length === nodes.length && nodes.every((node, i) => slot.children[i] === node)) return;
    slot.replaceChildren(...nodes);
  }

  /** Rebuilds the panel when the tweaks or their values changed; a control being dragged is left alone. */
  function renderTweaks(force = false): void {
    const tweaks = declaredTweaks();
    const signature = JSON.stringify([tweaks, tweakValues, design?.tweaksError ?? null]);
    // A control being dragged is left alone until it is let go.
    if (tweakDragging && !force) {
      renderTweakButtons();
      return;
    }
    if (force || signature !== tweaksRendered) {
      tweaksRendered = signature;
      const scrollTop = tweakList.scrollTop;
      tweakList.innerHTML = "";
      tweakRows.clear();
      // Controls would show the defaults as if they were the saved values, and a change would overwrite the file (C9).
      if (design?.tweaksError) tweakList.append(storageCallout(t("tweaksUnreadable")));
      else if (tweaks.length === 0) tweakList.append(el("div", "dc-side-empty", t("tweaksEmpty")));
      else for (const tweak of tweaks) tweakList.append(tweakRow(tweak));
      renderUses();
      tweakList.scrollTop = scrollTop;
    }
    renderTweakButtons();
  }

  function countText(kind: "elements" | "artboards" | "openComments" | "tweakCount" | "sentComments", n: number): string {
    return t(`${kind}_${n === 1 ? "one" : "other"}`, { count: String(n) });
  }

  /** Each tweak's reach, as the pages counted it; before they say, a quick look at their CSS. */
  function renderUses(): void {
    for (const { row, uses, tweak } of tweakRows.values()) {
      const reported = [...boards.values()].filter((board) => board.tweakCounts && tweak.var in board.tweakCounts);
      let total = 0;
      let onBoards = 0;
      for (const board of reported) {
        const n = board.tweakCounts![tweak.var]!;
        total += n;
        if (n > 0) onBoards++;
      }
      const unused = reported.length
        ? total === 0
        : !design?.artboards.some((artboard) => artboard.html !== null && usesVariable(artboard.html, tweak.var));
      uses.className = unused ? "dc-tweak-warn" : "dc-tweak-uses";
      uses.textContent = unused
        ? t("tweakUnused", { var: tweak.var })
        : reported.length
          ? `${countText("elements", total)} · ${countText("artboards", onBoards)}`
          : "";
      row.classList.toggle("dc-linked", tweakHoverNames.includes(tweak.var));
    }
  }

  function tweaksVisible(): boolean {
    return sideOpen() && sideTab === "tweaks" && declaredTweaks().length > 0;
  }

  /** Tells the pages which variables the open panel lists, or [] when it is closed. */
  function sendTweakScan(board?: Board): void {
    const names = tweaksVisible() ? declaredTweaks().map((tweak) => tweak.var) : [];
    if (!names.length) {
      tweakHoverNames = [];
      showTweak(null);
    }
    // The labels name each tweak on its chip on the page, in the words the panel uses.
    const labels = Object.fromEntries(declaredTweaks().map((tweak) => [tweak.var, tweak.label]));
    if (board) post(board, { type: "tweak-scan", names, labels });
    else broadcast({ type: "tweak-scan", names, labels });
  }

  function refreshBadges(): void {
    for (const board of boards.values()) {
      const n = tweakShown && board.tweakCounts ? board.tweakCounts[tweakShown] ?? 0 : 0;
      board.nodes.badge.textContent = String(n);
      board.nodes.badge.classList.toggle("dc-on", n > 0);
    }
  }

  /** The hover outline waits 60 ms, so sweeping down a long list sends one message, not one per row. */
  let tweakHoverTimer: ReturnType<typeof setTimeout> | null = null;
  function hoverTweak(name: string | null): void {
    if (tweakHoverTimer) clearTimeout(tweakHoverTimer);
    tweakHoverTimer = setTimeout(() => showTweak(name), 60);
  }

  /** Outlines on every artboard what a tweak drives; null clears. */
  function showTweak(name: string | null): void {
    if (tweakHoverTimer) clearTimeout(tweakHoverTimer);
    tweakHoverTimer = null;
    if (tweakShown === name) return;
    tweakShown = name;
    broadcast({ type: "tweak-show", name });
    refreshBadges();
  }

  function setTweak(tweak: Tweak, value: TweakValue): TweakValue | null {
    if (design?.tweaksError || looking) return null;
    const checked = checkValue(tweak, value);
    if (checked === null) return null;
    tweakValues = { ...tweakValues, [tweak.id]: checked };
    // The panel shows this value already; don't rebuild it under the pointer.
    tweaksRendered = JSON.stringify([declaredTweaks(), tweakValues, design?.tweaksError ?? null]);
    sendTweaks();
    renderTweakButtons();
    if (tweakSave) clearTimeout(tweakSave.timer);
    tweakSave = null;
    // The design and its values are taken now, so a switch before the save can't send them to another design.
    if (slug) tweakSave = { slug, values: prune(declaredTweaks(), tweakValues), timer: setTimeout(flushTweaks, 400) };
    return checked;
  }

  /** Saves at once a tweak change still waiting, to the design it was made in. */
  function flushTweaks(): void {
    const waiting = tweakSave;
    if (!waiting) return;
    clearTimeout(waiting.timer);
    tweakSave = null;
    void persistTweaks(waiting.slug, waiting.values);
  }

  const savingTweaks = (owner: string) => (tweakSave?.slug === owner ? 1 : 0) + (tweaksInFlight.get(owner) ?? 0) > 0;

  /** Saves the values on screen (or the given values of the given design), after earlier saves. */
  function persistTweaks(wanted: string | null = slug, values?: TweakValues): Promise<boolean> {
    // The tweak values on screen are the snapshot's during the look: they are never written.
    if (looking) return Promise.resolve(false);
    if (tweakSave && tweakSave.slug === wanted) {
      clearTimeout(tweakSave.timer);
      tweakSave = null;
    }
    if (!wanted) return Promise.resolve(false);
    values ??= prune(declaredTweaks(), tweakValues);
    tweaksInFlight.set(wanted, (tweaksInFlight.get(wanted) ?? 0) + 1);
    const run = async (): Promise<boolean> => {
      try {
        const result = await api.saveTweaks(wanted, values!);
        if (slug === wanted) {
          for (const [id, version] of Object.entries(result.versions)) {
            const board = boards.get(id);
            if (board) board.selfVersion = version;
          }
        }
        return true;
      } catch (error) {
        toast(t("tweaksSaveFailed", { error: describeFailure(error) }), { error: true });
        return false;
      } finally {
        const left = (tweaksInFlight.get(wanted) ?? 1) - 1;
        if (left > 0) tweaksInFlight.set(wanted, left);
        else tweaksInFlight.delete(wanted);
      }
    };
    const next = tweakSaving.then(run, run);
    tweakSaving = next.then(() => undefined);
    return next;
  }

  async function resetTweaks(): Promise<void> {
    if (looking) return;
    const owner = slug;
    const before = tweakValues;
    const kept = prune(declaredTweaks(), before);
    const count = Object.keys(kept).length;
    tweakValues = {};
    sendTweaks();
    renderTweaks(true);
    // The Reset button hides once nothing differs: keep focus in the panel on the next control.
    (tweakList.querySelector<HTMLElement>("input, select, button.dc-segment[tabindex=\"0\"]") ?? suggestButton).focus();
    if (count > 0) {
      toast(t(count === 1 ? "tweaksReset_one" : "tweaksReset_other", { count: String(count) }), {
        action: {
          label: t("undo"),
          run: () => {
            // The toast can outlive the design: Undo then puts that design's values back without touching this one.
            if (slug !== owner) {
              if (owner) void persistTweaks(owner, kept);
              return;
            }
            tweakValues = before;
            sendTweaks();
            renderTweaks(true);
            resetButton.focus();
            void persistTweaks();
          },
        },
      });
    }
    await persistTweaks();
  }

  /** The page's CSS is the agent's, so writing values into the design is the agent's job. */
  async function applyTweaks(): Promise<void> {
    if (looking || applyingTweaks || !slug || !design?.manifest || !Object.keys(prune(declaredTweaks(), tweakValues)).length) return;
    // The request is this design's even if another is opened while the values are saved.
    const owner = slug;
    const manifest = design.manifest;
    const values = { ...tweakValues };
    // Set until the request is on its way: the footer is redrawn meanwhile (the agent's status, say), which would make the button clickable again.
    applyingTweaks = true;
    applyButton.disabled = true;
    try {
      await persistTweaks();
      await api.sendToAgent({ text: applyTweaksPrompt(owner, manifest, values), kind: "apply-tweaks", slug: owner });
      toast(t("tweaksApplying"));
    } catch (error) {
      fail(error);
    } finally {
      applyingTweaks = false;
      renderTweakButtons();
    }
  }

  async function suggestTweaks(): Promise<void> {
    if (looking || askingTweaks || !slug) return;
    askingTweaks = true;
    suggestButton.disabled = true;
    try {
      await api.sendToAgent({ text: tweaksPrompt(slug, design?.manifest ?? null), kind: "tweaks", slug });
      toast(t("tweaksAsked"));
    } catch (error) {
      fail(error);
    } finally {
      askingTweaks = false;
      renderTweakButtons();
    }
  }

  // ---- Designs -----------------------------------------------------------------------------

  function clearBoards(): void {
    for (const board of boards.values()) {
      stopStall(board);
      board.wrap.remove();
    }
    boards.clear();
    selectedBoardId = null;
    // Group headings belong to the boards: none may outlive them on the error card or empty canvas.
    for (const { node } of headings) node.remove();
    headings = [];
    closePopover();
  }

  /** What the canvas says about a comments.json or tweaks.json that can't be read, with what to do; null when both read. */
  function storageNotice(view: DesignView): string | null {
    const parts = [view.commentsError ? t("commentsUnreadable") : "", view.tweaksError ? t("tweaksUnreadable") : ""].filter(Boolean);
    return parts.length ? parts.join(" ") : null;
  }

  function showBanner(message: string | null): void {
    banner?.remove();
    banner = null;
    if (!message) return;
    banner = el("div", "dc-banner");
    banner.setAttribute("role", "alert");
    const mark = el("span", "dc-banner-icon");
    mark.innerHTML = icon("alert");
    const text = el("span", "dc-banner-text", message);
    text.title = message;
    banner.append(
      mark,
      text,
      button(t("retry"), null, () => void loadDesign(), "dc-btn dc-mini"),
      button(t("close"), "close", () => showBanner(null), "dc-btn dc-icon dc-mini"),
    );
    viewport.append(banner);
  }

  /** Where design.json is, to copy when the host can't open it. */
  async function openManifestFile(): Promise<void> {
    if (!slug) return;
    try {
      if (api.openManifest) {
        await api.openManifest(slug);
        return;
      }
      const file = `${DESIGN_DIR}/${slug}/design.json`;
      await win?.navigator.clipboard?.writeText(file);
      toast(t("designJsonPath", { path: file }));
    } catch (error) {
      fail(error);
    }
  }

  /** The empty state for a design.json that can't be read: the reason in words and two ways forward. */
  function showUnreadable(raw: string | null): void {
    // Nothing is on the canvas to measure, so the zoom readout is blank until the design reads again.
    zoomLabel.textContent = raw ? "–" : `${Math.round(view.zoom * 100)}%`;
    if (!raw) {
      unreadable?.remove();
      unreadable = null;
      return;
    }
    const reason = describeDesignError(raw);
    if (unreadable?.dataset.reason === raw) return;
    unreadable?.remove();
    unreadable = el("div", "dc-empty dc-unreadable");
    unreadable.dataset.reason = raw;
    unreadable.dataset.testid = "design-canvas-unreadable";
    const card = el("div", "dc-card");
    const mark = el("span", "dc-banner-icon");
    mark.innerHTML = icon("alert");
    const title = el("h2", "", t("cantReadTitle"));
    const text = el("p", "", reason);
    text.setAttribute("role", "alert");
    const row = el("div", "dc-row");
    const fix = button(t("askAgentFix"), "sparkles", () => void askToFix(reason), "dc-btn dc-primary");
    row.append(el("span", "dc-spacer"), button(t("openDesignJson"), null, () => void openManifestFile(), "dc-btn"), fix);
    card.append(mark, title, text, row);
    unreadable.append(card);
    viewport.append(unreadable);
  }

  async function askToFix(reason: string): Promise<void> {
    if (looking || askingFix || !slug) return;
    askingFix = true;
    try {
      await api.sendToAgent({ text: fixDesignPrompt(slug, reason), kind: "fix", slug });
    } catch (error) {
      fail(error);
    } finally {
      askingFix = false;
    }
  }

  /** Tools, zoom and the comment hint wait until a design is on the canvas. */
  function syncLoaded(): void {
    const loaded = !!design?.manifest;
    for (const [, node] of tools) node.disabled = !loaded;
    renderChip();
    for (const node of [zoomOut, zoomLabel, zoomIn, fitButton, guidesButton, ...headZoom]) node.disabled = !loaded;
    root.classList.toggle("dc-unloaded", !loaded);
    // A disabled Comment button must not stay marked on.
    if (!loaded && mode !== "move") setMode("move");
  }

  /** "4 artboards · High fidelity": what the design is, from the list and the design on screen. */
  function renderChip(): void {
    const current = list?.designs.find((summary) => summary.slug === slug);
    const count = design?.manifest ? design.artboards.length : current?.artboards;
    if (!current || count === undefined || current.error) {
      chip.hidden = true;
      return;
    }
    const kind = current.kind === "wireframe" ? t("kind_wireframe") : current.kind === "prototype" ? t("highFidelity") : "";
    const artboards = countText("artboards", count);
    chip.textContent = kind ? t("headerChip", { artboards, kind }) : artboards;
    chip.hidden = false;
  }

  /** Sets the design's state pill beside the title ("Claude resolved 2 · review"); null clears it. */
  function setStatePill(text: string | null, tone: PillTone = "quiet", mark?: IconName): void {
    statePill.hidden = !text;
    statePill.textContent = text ?? "";
    statePill.dataset.tone = tone;
    // The family pill carries an icon with its state (guide 3.2): sending for what waits, the loader while the agent works, the check when it is done.
    const name = mark ?? (tone === "live" ? "loader" : tone === "done" ? "check" : tone === "danger" ? "octagon" : null);
    if (text && name) statePill.insertAdjacentHTML("afterbegin", icon(name));
  }

  // ---- What the agent changed ------------------------------------------------------------

  function resetNews(): void {
    for (const timer of changedBoards.values()) clearTimeout(timer);
    changedBoards.clear();
    resolvedNews = 0;
    if (resolvedNewsTimer) clearTimeout(resolvedNewsTimer);
    resolvedNewsTimer = null;
  }

  /** The person has looked at this artboard (or acted on it): its "Changed" tag goes. */
  function clearChanged(boardId: string): void {
    const timer = changedBoards.get(boardId);
    if (timer === undefined) return;
    clearTimeout(timer);
    changedBoards.delete(boardId);
    const board = boards.get(boardId);
    if (board) boardLabel(board);
    renderPill();
  }

  /** What `dc.opened` said had changed since the person last looked: tags for ten minutes, or until they touch the board. */
  function keepNews(state: DesignState): void {
    // A design the agent drew and the person never opened is new, not "changed": no tags, no pill.
    if (state.reasons.isNew) {
      renderPill();
      return;
    }
    for (const id of state.reasons.changedArtboards) {
      const was = changedBoards.get(id);
      if (was !== undefined) clearTimeout(was);
      changedBoards.set(id, setTimeout(() => clearChanged(id), CHANGED_MS));
      const board = boards.get(id);
      if (board) boardLabel(board);
    }
    if (state.reasons.resolved > 0) {
      resolvedNews += state.reasons.resolved;
      if (resolvedNewsTimer) clearTimeout(resolvedNewsTimer);
      resolvedNewsTimer = setTimeout(() => {
        resolvedNews = 0;
        renderPill();
      }, CHANGED_MS);
    }
    renderPill();
  }

  /** Tells the worker the person is looking at this design (it leaves "needs you"), and keeps what had changed. */
  function noteOpened(wanted: string, next: DesignView): void {
    if (!api.opened || !next.manifest) return;
    const mark = `${wanted}\0${next.version}`;
    if (mark === openedMark) return;
    openedPending = { wanted, mark };
    scheduleOpened();
  }

  /** A trailing 1.5 s delay, so a burst of changes is one call; nothing is sent while the editor is hidden. */
  function scheduleOpened(): void {
    if (openedTimer) clearTimeout(openedTimer);
    openedTimer = setTimeout(flushOpened, OPENED_DELAY_MS);
  }

  function flushOpened(): void {
    openedTimer = null;
    const pendingOpen = openedPending;
    if (!pendingOpen || destroyed || !api.opened) return;
    if (pendingOpen.wanted !== slug) {
      openedPending = null;
      return;
    }
    // Hidden: it waits for the editor to be shown (syncHidden schedules it again).
    if (doc.hidden) return;
    openedPending = null;
    openedMark = pendingOpen.mark;
    api.opened(pendingOpen.wanted).then(
      (state) => {
        if (!destroyed && slug === pendingOpen.wanted) keepNews(state);
      },
      () => {
        // A failed call is tried again with the next load.
        if (openedMark === pendingOpen.mark) openedMark = "";
      },
    );
  }

  function loadRounds(wanted: string): void {
    if (!api.rounds) return;
    const key = `${wanted}\0${comments.map((comment) => `${comment.id}:${comment.status}:${comment.resolution ?? ""}`).join("|")}`;
    if (key === roundsKey) return;
    roundsKey = key;
    api.rounds(wanted).then(
      (data) => {
        if (destroyed || slug !== wanted) return;
        rounds = { slug: wanted, data };
        roundsFailed = false;
        renderSide();
        loadSnapshots(wanted);
      },
      () => {
        if (roundsKey === key) roundsKey = "";
        if (!destroyed && slug === wanted && !rounds) {
          roundsFailed = true;
          renderSide();
        }
      },
    );
  }

  /** The history button: the Review tab, scrolled to the rounds. */
  function showHistory(): void {
    if ((!rounds || rounds.data.rounds.length === 0) && restoredSnapshots().length === 0) {
      toast(t("historyEmpty"));
      return;
    }
    const wasOpen = sideOpen() && sideTab === "comments";
    setSide("comments");
    const first = sideList.querySelector<HTMLElement>("[data-round]") ?? sideList.querySelector<HTMLElement>("[data-restored] .dc-side-section");
    first?.scrollIntoView?.({ block: "start" });
    first?.focus?.({ preventScroll: true });
    // Already on screen: a brief highlight shows where it is, instead of nothing visibly happening.
    if (wasOpen && first) {
      first.classList.remove("dc-round-flash");
      void first.offsetWidth;
      first.classList.add("dc-round-flash");
      win?.setTimeout(() => first.classList.remove("dc-round-flash"), 1000);
    }
  }

  // ---- Looking before a round --------------------------------------------------------------
  // History's See before puts the canvas in a read-only look at the pages as a snapshot kept them, with a bar across the
  // top to leave it or to restore them. The live design waits in `looking.live` and is shown again by Back to now,
  // Escape, or switching design.

  /** The snapshots are looked up again each time the rounds are; a design without any (an older one) has none to offer. */
  function loadSnapshots(wanted: string): void {
    if (!api.snapshots) return;
    api.snapshots(wanted).then(
      (list) => {
        if (destroyed || slug !== wanted) return;
        snapshots = { slug: wanted, list };
        renderSide();
      },
      () => {},
    );
  }

  /** The snapshot kept before this round's request, if there is one. */
  function snapshotOf(round: { request: string | null }): SnapshotInfo | null {
    if (!round.request || !snapshots || snapshots.slug !== slug) return null;
    return snapshots.list.find((info) => info.requests.includes(round.request!)) ?? null;
  }

  /** The pages a restore replaced ("Before restoring"), which no round names: History lists them on their own, newest first. */
  function restoredSnapshots(): SnapshotInfo[] {
    if (!snapshots || snapshots.slug !== slug) return [];
    return snapshots.list.filter((info) => info.kind === "restore");
  }

  /** The time of day a snapshot was taken, as "14:02". */
  function clockOf(at: number): string {
    return new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }

  /**
   * What the buttons, the bar and the question say about a snapshot: `n` is the round it came before, or null for the pages
   * a restore replaced.
   */
  function keptWords(n: number | null, info: SnapshotInfo): { title: string; see: string; restore: string; ask: string; done: string } {
    if (n !== null) {
      const round = { n: String(n) };
      return { title: t("lookBefore", round), see: t("snapshotSeeBeforeLabel", round), restore: t("snapshotRestoreLabel", round), ask: t("restoreAsk", round), done: t("restored", round) };
    }
    const time = { time: clockOf(info.at) };
    return { title: t("lookBeforeRestoring", time), see: t("restoringSeeBeforeLabel", time), restore: t("restoringRestoreLabel", time), ask: t("restoringAsk", time), done: t("restoringDone", time) };
  }

  /** A round's See before and Restore (or a "Before restoring" row's), or the question a Restore asks. */
  function snapshotRow(n: number | null, info: SnapshotInfo): HTMLElement {
    const words = keptWords(n, info);
    const row = el("div", "dc-snap");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", words.title);
    row.addEventListener("click", (event) => event.stopPropagation());
    // While these pages are on the canvas the question is asked in the bar across the top, once.
    if (restoreAsk === info.id && looking?.id !== info.id) {
      row.classList.add("dc-asking");
      row.append(...restoreQuestion(n, info));
      return row;
    }
    const see = button(t("snapshotSeeBefore"), null, () => void startLook(n, info), "dc-btn dc-mini");
    see.setAttribute("aria-label", words.see);
    see.dataset.snapshot = info.id;
    see.classList.toggle("dc-on", looking?.id === info.id);
    see.setAttribute("aria-pressed", String(looking?.id === info.id));
    // The earlier pages are being read: a second press would only start the same read again.
    see.disabled = opening;
    see.setAttribute("aria-busy", String(opening));
    const restore = button(t("snapshotRestore"), null, () => askRestore(info), "dc-btn dc-mini");
    restore.setAttribute("aria-label", words.restore);
    restore.disabled = restoring;
    row.append(see, restore);
    return row;
  }

  /** "1 file was too large to keep and stays as it is now: hero.mp4"; null when the snapshot kept every file its pages use. */
  function skippedNote(info: SnapshotInfo): string | null {
    const skipped = info.skipped ?? [];
    if (!skipped.length) return null;
    const names = skipped.length > 3 ? `${skipped.slice(0, 3).join(", ")} ${t("lookSkippedMore", { count: String(skipped.length - 3) })}` : skipped.join(", ");
    return t(skipped.length === 1 ? "lookSkipped_one" : "lookSkipped_other", { count: String(skipped.length), names });
  }

  /**
   * How many artboards the design has now that the snapshot does not: a restore puts its design.json back, so they leave the
   * canvas (their pages stay in the folder). While looking, the look's own copy of the snapshot is the one compared.
   */
  function addedSince(info: SnapshotInfo): number {
    const lookingAt = looking?.id === info.id ? looking : null;
    const then = lookingAt ? design?.artboards.map((artboard) => artboard.id) : info.artboards;
    const now = lookingAt ? (lookingAt.latest ?? lookingAt.live) : design;
    if (!then || !now) return 0;
    const kept = new Set(then);
    return now.artboards.filter((artboard) => !kept.has(artboard.id)).length;
  }

  /** The one question a Restore asks, with its two answers; the same in the round and in the bar. */
  function restoreQuestion(n: number | null, info: SnapshotInfo): HTMLElement[] {
    const left = skippedNote(info);
    const added = addedSince(info);
    const leaving = added ? t(added === 1 ? "restoreAdded_one" : "restoreAdded_other", { count: String(added) }) : null;
    const text = el("span", "dc-snap-ask", [keptWords(n, info).ask, leaving, left ? `${left}.` : null].filter(Boolean).join(" "));
    text.id = `dc-restore-ask-${info.id}`;
    const yes = button(restoring ? t("restoring") : t("restoreAskYes"), null, () => void restoreFrom(n, info), "dc-btn dc-mini dc-primary");
    yes.setAttribute("aria-describedby", text.id);
    yes.dataset.testid = "design-canvas-restore-confirm";
    yes.disabled = restoring;
    const no = button(t("cancel"), null, () => cancelRestore(), "dc-btn dc-mini");
    no.disabled = restoring;
    return [text, yes, no];
  }

  function askRestore(info: SnapshotInfo): void {
    restoreAsk = info.id;
    renderSide();
    renderLookBar();
    // The question is a new line of the card or the bar: focus goes to its answer, so a keyboard needs no search.
    win?.setTimeout(() => (root.querySelector<HTMLElement>('[data-testid="design-canvas-restore-confirm"]') ?? null)?.focus(), 0);
  }

  function cancelRestore(): void {
    if (restoring) return;
    const id = restoreAsk;
    restoreAsk = null;
    renderSide();
    renderLookBar();
    root.querySelector<HTMLElement>(`[data-snapshot="${id}"]`)?.focus();
  }

  async function restoreFrom(n: number | null, info: SnapshotInfo): Promise<void> {
    const owner = slug;
    if (!owner || !api.restoreSnapshot || restoring) return;
    restoring = true;
    renderSide();
    renderLookBar();
    try {
      const done = await api.restoreSnapshot(owner, info.id);
      restoring = false;
      restoreAsk = null;
      if (slug !== owner) return;
      if (looking) await endLook(false);
      await loadDesign();
      loadSnapshots(owner);
      renderSide();
      toast(keptWords(n, info).done, {
        ok: true,
        action: { label: t("restoredUndo"), run: () => void undoRestore(owner, done.before) },
      });
    } catch (error) {
      restoring = false;
      restoreAsk = null;
      renderSide();
      renderLookBar();
      fail(error);
    }
  }

  /** Puts back the pages the restore replaced: they were kept as "Before restoring" first. */
  async function undoRestore(owner: string, before: string): Promise<void> {
    if (!api.restoreSnapshot || slug !== owner) return;
    try {
      await api.restoreSnapshot(owner, before);
      if (slug !== owner) return;
      await loadDesign();
      loadSnapshots(owner);
      toast(t("restoreUndone"), { ok: true });
    } catch (error) {
      fail(error);
    }
  }

  async function startLook(n: number | null, info: SnapshotInfo): Promise<void> {
    const owner = slug;
    if (!owner || !api.lookBefore || opening || !design?.manifest || looking?.id === info.id) return;
    // A comment being written would be lost behind the look.
    if (guardDraft()) return;
    opening = true;
    renderSide();
    try {
      // What the person just moved or typed is written to the live pages before they are put away.
      if (!looking) {
        await flushMoves();
        flushTweaks();
      }
      const before = await api.lookBefore(owner, info.id);
      if (destroyed || slug !== owner) return;
      const live = looking ? looking.live : design;
      const differs = new Map<string, "differs" | "gone">();
      for (const board of before.artboards) {
        const now = live?.artboards.find((candidate) => candidate.id === board.id);
        if (!now) differs.set(board.id, "gone");
        // `source` is the page's own text; a stylesheet, script or image it uses that differs is told apart by the worker.
        else if (now.source !== board.source || before.filesDiffer?.includes(board.id)) differs.set(board.id, "differs");
      }
      const shown: DesignView = {
        ...(live ?? design!),
        manifest: before.manifest,
        error: null,
        artboards: before.artboards,
        comments: [],
        commentsError: null,
        tweaksError: null,
        tweakValues: before.tweakValues,
        version: `snapshot:${info.id}`,
      };
      looking = {
        slug: owner,
        id: info.id,
        round: n,
        live: live ?? null,
        liveTweaks: looking ? looking.liveTweaks : tweakValues,
        latest: looking?.latest ?? null,
        returnMode: looking ? looking.returnMode : mode,
        differs,
        // What the pages see of the values is the CSS made from them, the same as tweaks.css.
        tweaksDiffer:
          renderTweaksCss(before.manifest.tweaks ?? [], before.tweakValues) !== renderTweaksCss(live?.manifest?.tweaks ?? [], looking ? looking.liveTweaks : tweakValues),
      };
      restoreAsk = null;
      design = shown;
      tweakValues = before.tweakValues;
      root.classList.add("dc-looking");
      closePopover();
      // Move and Comment write or point; the look takes neither.
      if (mode === "move" || mode === "comment") setMode("hand");
      for (const [name, node] of tools) if (name === "move" || name === "comment") node.disabled = true;
      closePopup();
      syncBoards(shown);
      // The width handles would save a width into the design.
      for (const board of boards.values()) board.handle.hidden = true;
      markLooked();
      sendTweaks();
      sendTweakScan();
      sendPins();
      renderTweaks(true);
      renderSide();
      renderLookBar();
      win?.setTimeout(() => lookBar.querySelector<HTMLElement>("[data-look-back]")?.focus(), 0);
    } catch (error) {
      fail(error);
    } finally {
      opening = false;
      renderSide();
    }
  }

  /** Marks the boards that differ from the pages now: a ring, and a tag in the label (see boardLabel), which reads at any zoom. */
  function markLooked(): void {
    for (const board of boards.values()) {
      board.wrap.classList.toggle("dc-differs", !!looking?.differs.has(board.view.id));
      board.labelZoom = NaN;
    }
    queueLabels();
  }

  /** The bar across the top while looking: what is shown, how many pages differ, and the two ways out. */
  function renderLookBar(): void {
    lookBar.replaceChildren();
    lookBar.hidden = !looking;
    if (!looking) return;
    const { round, id, differs, tweaksDiffer } = looking;
    const info = snapshots?.list.find((candidate) => candidate.id === id);
    const heading = info ? keptWords(round, info).title : t("lookBefore", { n: String(round) });
    lookBar.setAttribute("aria-label", heading);
    lookBar.insertAdjacentHTML("beforeend", icon("history"));
    if (restoreAsk === id && info) {
      lookBar.classList.add("dc-asking");
      lookBar.append(...restoreQuestion(round, info));
      return;
    }
    lookBar.classList.remove("dc-asking");
    const title = el("strong", "dc-look-title", heading);
    const count = differs.size;
    const pages = count ? t(count === 1 ? "lookDiffers_one" : "lookDiffers_other", { count: String(count) }) : null;
    // Artboards added since are not on the canvas in the look, and a restore takes them off: never "Nothing differs" then.
    const added = info ? addedSince(info) : 0;
    const extra = added ? t(added === 1 ? "lookAdded_one" : "lookAdded_other", { count: String(added) }) : null;
    const listed = [pages, extra].filter(Boolean).join(", ");
    const what = listed ? (tweaksDiffer ? `${listed}, ${t("lookTweaksToo")}` : listed) : tweaksDiffer ? t("lookOnlyTweaks") : t("lookSame");
    const left = info ? skippedNote(info) : null;
    const note = el("span", "dc-look-note", `${what} · ${left ? `${left} · ` : ""}${t("lookReadOnly")}`);
    const back = button(t("lookBackToNow"), null, () => void endLook(true), "dc-btn dc-mini");
    back.dataset.lookBack = "";
    const restore = button(t("lookRestore"), null, () => info && askRestore(info), "dc-btn dc-mini dc-primary");
    restore.disabled = !info || restoring;
    lookBar.append(title, note, el("span", "dc-spacer"), back, restore);
  }

  /** Leaves the look. `show`: put the live pages back on the canvas (not needed when the design is being switched or reloaded). */
  async function endLook(show: boolean): Promise<void> {
    const was = looking;
    if (!was) return;
    looking = null;
    restoreAsk = null;
    root.classList.remove("dc-looking");
    lookBar.hidden = true;
    lookBar.replaceChildren();
    for (const [name, node] of tools) if (name === "move" || name === "comment") node.disabled = false;
    closePopup();
    for (const board of boards.values()) {
      board.wrap.classList.remove("dc-differs");
      board.handle.hidden = mode === "preview";
      board.labelZoom = NaN;
    }
    queueLabels();
    if (mode === "hand" && was.returnMode !== "hand" && was.returnMode !== "preview") setMode(was.returnMode);
    if (show && slug === was.slug) {
      const next = was.latest ?? was.live;
      design = next;
      tweakValues = was.liveTweaks;
      if (next?.manifest) syncBoards(next);
      sendTweaks();
      sendTweakScan();
      sendPins();
      renderTweaks(true);
      renderSide();
      const refocus = () => root.querySelector<HTMLElement>(`[data-snapshot="${was.id}"]`)?.focus();
      refocus();
      // The poll's view may have moved on while the look lasted; reading it draws the list again, so the focus is put back after.
      await loadDesign();
      if (!looking && slug === was.slug) refocus();
    }
  }

  /**
   * The header pill: the agent revising now (live, from `dc.status`), else what it changed that the person
   * has not looked at, else the comments not sent yet; nothing when idle and clean.
   */
  function renderPill(): void {
    const agent = speaker();
    const drawing = wsStatus && (wsStatus.run ?? wsStatus.agent).state === "working" && wsStatus.drawing?.slug === slug ? wsStatus.drawing : null;
    if (drawing) {
      if (drawing.mode === "creating") {
        setStatePill(t("pillDrawing", { agent, position: String(drawing.position), total: String(drawing.total) }), "live");
      } else {
        const done = drawing.comments ? drawing.comments.done : drawing.artboards.filter((item) => item.state === "done").length;
        const total = drawing.comments ? drawing.comments.total : drawing.total;
        setStatePill(done > 0 || drawing.comments ? t("pillRevising", { agent, done: String(done), total: String(total) }) : t("pillRevisingNow", { agent }), "live");
      }
      return;
    }
    if (resolvedNews > 0) {
      setStatePill(t(resolvedNews === 1 ? "pillResolved_one" : "pillResolved_other", { agent, count: String(resolvedNews) }), "done");
      return;
    }
    if (changedBoards.size > 0) {
      setStatePill(t(changedBoards.size === 1 ? "pillChanged_one" : "pillChanged_other", { agent, count: String(changedBoards.size) }), "done");
      return;
    }
    const unsent = pending().length;
    setStatePill(unsent > 0 ? t("pillUnsent", { count: String(unsent) }) : null, "needs", "send");
  }

  /** Who to name in a sentence that starts with the agent: "Claude", else its terminal's name, else "The agent". */
  function speaker(): string {
    return wsStatus?.run?.name || wsStatus?.agent.name || wsStatus?.drewBy || agentTitle || t("bannerAgentFallback");
  }

  function applyPinColor(): void {
    if (pinPaint) root.style.setProperty("--dc-pin", pinPaint);
    else root.style.removeProperty("--dc-pin");
  }

  function renderPicker(): void {
    const designs = list?.designs ?? [];
    const current = designs.find((summary) => summary.slug === slug);
    pickerLabel.textContent = current ? (current.error ? `${current.slug} ⚠` : current.title) : "";
    picker.title = current ? (current.error ? `${current.slug}: ${t("designHasError")}` : current.title) : "";
    // With no designs the title reads "New design" and opens the brief card, as the empty canvas draws it.
    if (designs.length === 0) pickerLabel.textContent = t("newDesign");
    // The label says what the button shows: its own text is hidden from a screen reader by an aria-label, so the name goes in it too.
    picker.setAttribute("aria-label", pickerLabel.textContent ? `${t("designPicker")}: ${pickerLabel.textContent}` : t("designPicker"));
    renderChip();
    if (menu) renderMenu();
  }

  // ---- Design menu -------------------------------------------------------------------------
  // One row per design, by its name. Hovering a row shows ⋯ with rename, export and delete;
  // renaming and confirming a delete happen in the row.

  function openMenu(): void {
    closeMenu();
    menuRenaming = null;
    menuAsking = null;
    menu = el("div", "dc-menu");
    menu.setAttribute("role", "menu");
    menu.id = "dc-design-menu";
    menuFilter = "";
    menu.addEventListener("scroll", closeRowMenu);
    menu.dataset.testid = "design-canvas-menu";
    menu.addEventListener("pointerdown", (event) => event.stopPropagation());
    menu.addEventListener("keydown", menuKey);
    root.append(menu);
    // Thumbnails load as their rows come into view.
    thumbWatch = win!.IntersectionObserver
      ? new win!.IntersectionObserver((entries) => {
          for (const entry of entries) if (entry.isIntersecting) loadMenuThumb(entry.target as HTMLElement);
        }, { root: menu })
      : null;
    renderMenu();
    void refreshHome();
    const at = picker.getBoundingClientRect();
    const box = root.getBoundingClientRect();
    menu.style.left = `${at.left - box.left}px`;
    menu.style.top = `${at.bottom - box.top + 4}px`;
    picker.classList.add("dc-on");
    picker.setAttribute("aria-expanded", "true");
    (menu.querySelector<HTMLElement>(".dc-current .dc-menu-pick") ?? menu.querySelector<HTMLElement>(".dc-menu-pick"))?.focus();
  }

  function closeMenu(): void {
    closeRowMenu();
    closePopup();
    if (!menu) return;
    menu.remove();
    menu = null;
    thumbWatch?.disconnect();
    thumbWatch = null;
    menuRenaming = null;
    menuAsking = null;
    picker.classList.remove("dc-on");
    picker.setAttribute("aria-expanded", "false");
  }

  function titleOf(summary: DesignSummary): string {
    return summary.error ? summary.slug : summary.title;
  }

  function menuRow(summary: DesignSummary): HTMLElement {
    const current = summary.slug === slug;
    const item = el("div", "dc-menu-item");
    item.dataset.design = summary.slug;
    item.classList.toggle("dc-current", current);
    item.classList.toggle("dc-open", rowMenu?.slug === summary.slug);
    const mark = el("span", "dc-menu-icon");

    // Deleting asks in the row: the name becomes the question, the actions its answers.
    if (menuAsking === summary.slug) {
      item.classList.add("dc-asking");
      mark.innerHTML = icon("alert");
      const no = button(t("cancel"), null, () => {
        menuAsking = null;
        renderMenu();
      }, "dc-btn dc-mini");
      const yes = button(t("deleteConfirm"), null, () => void deleteFromMenu(summary, yes), "dc-btn dc-mini dc-mini-danger");
      // Orca: the buttons sit on their own line, right-aligned, so the question is never squeezed.
      const actions = el("div", "dc-asking-actions");
      actions.append(no, yes);
      const question = el("span", "dc-menu-title", t("deleteDesignTitle", { title: titleOf(summary) }));
      question.title = titleOf(summary);
      item.append(mark, question, actions);
      setTimeout(() => no.focus(), 0);
      return item;
    }

    if (current) mark.innerHTML = icon("check");
    if (menuRenaming === summary.slug) {
      item.classList.add("dc-renaming");
      const field = el("input", "dc-menu-field");
      field.value = titleOf(summary);
      field.maxLength = 200;
      field.setAttribute("aria-label", t("renameDesign"));
      let done = false;
      const finish = (keep: boolean) => {
        if (done) return;
        done = true;
        const title = field.value.trim();
        menuRenaming = null;
        if (keep && title && title !== titleOf(summary)) void renameFromMenu(summary, title);
        else renderMenu();
      };
      field.addEventListener("keydown", (event) => {
        event.stopPropagation();
        // Enter that picks a Japanese or Chinese candidate is not the rename's Enter.
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === "Enter") {
          event.preventDefault();
          finish(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(false);
          menu?.querySelector<HTMLElement>(`[data-design="${summary.slug}"] .dc-menu-pick`)?.focus();
        }
      });
      field.addEventListener("blur", () => finish(true));
      item.append(mark, field);
      setTimeout(() => {
        field.focus();
        field.select();
      }, 0);
      return item;
    }

    const pick = el("button", "dc-menu-pick");
    pick.type = "button";
    pick.setAttribute("role", "menuitemradio");
    pick.setAttribute("aria-checked", String(current));
    const label = el("span", "dc-menu-title", titleOf(summary));
    label.title = titleOf(summary);
    const info = home?.designs.get(summary.slug);
    pick.append(mark);
    if (info) pick.append(menuThumb(summary, info));
    pick.append(label);
    if (info && !summary.error) {
      // The state tag ("1 to send", "To review"), or else how long ago it changed.
      const row = stateOfRow(info, wsStatus?.drawing ?? null);
      if (row.pill) pick.append(el("span", `dc-menu-tag dc-tag-${row.pill.tone}`, row.pill.text));
      else pick.append(el("span", "dc-menu-age", short(info.updatedAt)));
    }
    if (summary.error) {
      pick.title = t("designHasError");
      pick.setAttribute("aria-label", `${titleOf(summary)}: ${t("designHasError")}`);
    }
    pick.addEventListener("click", () => {
      closeMenu();
      void selectDesign(summary.slug);
    });
    const actions = el("span", "dc-menu-actions");
    const more = button(t("moreActions"), "more", () => openRowMenu(summary, more), "dc-btn dc-icon dc-act dc-more");
    more.setAttribute("aria-haspopup", "menu");
    more.setAttribute("aria-expanded", String(rowMenu?.slug === summary.slug));
    if (rowMenu?.slug === summary.slug) rowMenu.anchor = more;
    actions.append(more);
    item.append(pick, actions);
    return item;
  }

  function openRowMenu(summary: DesignSummary, anchor: HTMLElement): void {
    if (rowMenu?.slug === summary.slug) {
      closeRowMenu();
      return;
    }
    closeRowMenu();
    const node = el("div", "dc-menu dc-row-menu");
    node.setAttribute("role", "menu");
    node.dataset.testid = "design-canvas-row-menu";
    node.addEventListener("pointerdown", (event) => event.stopPropagation());
    node.addEventListener("keydown", rowMenuKey);
    const entry = (label: string, iconName: IconName, onPick: () => void, danger = false) => {
      const pick = el("button", "dc-menu-pick");
      pick.type = "button";
      pick.setAttribute("role", "menuitem");
      const mark = el("span", "dc-menu-icon");
      mark.innerHTML = icon(iconName);
      pick.append(mark, el("span", "dc-menu-title", label));
      pick.addEventListener("click", (event) => {
        event.stopPropagation();
        closeRowMenu();
        onPick();
      });
      const row = el("div", danger ? "dc-menu-item dc-menu-danger" : "dc-menu-item");
      row.append(pick);
      return row;
    };
    node.append(
      entry(t("renameDesign"), "edit", () => startRename(summary.slug)),
      entry(t("exportDesign"), "download", () => void exportFromMenu(summary)),
      entry(t("exportDesignHtml"), "download", () => void exportHtmlFromMenu(summary.slug)),
      // The request is made from the open design's pages, comments and tweaks, so only that design's row offers it.
      ...(summary.slug === slug && !summary.error && !looking ? [entry(t("buildDesign"), "terminal", () => void askBuild(null))] : []),
      el("div", "dc-menu-sep"),
      entry(t("deleteConfirm"), "trash", () => {
        menuAsking = summary.slug;
        renderMenu();
      }, true),
    );
    root.append(node);
    rowMenu = { slug: summary.slug, node, anchor };
    // Beside the design menu, level with the row; over it when there is no room on the right.
    const box = root.getBoundingClientRect();
    const at = anchor.getBoundingClientRect();
    const beside = (menu?.getBoundingClientRect().right ?? at.right) - box.left + 4;
    const width = node.offsetWidth;
    const alongside = beside + width <= box.width;
    node.style.left = `${alongside ? beside : Math.max(4, at.right - box.left - width)}px`;
    node.style.transformOrigin = alongside ? "top left" : "top right";
    node.style.top = `${Math.min(at.top - box.top - 4, Math.max(4, box.height - node.offsetHeight - 4))}px`;
    const row = anchor.closest(".dc-menu-item");
    row?.classList.add("dc-open");
    anchor.setAttribute("aria-expanded", "true");
    node.querySelector<HTMLElement>(".dc-menu-pick")?.focus();
  }

  // ---- Header and footer menus -------------------------------------------------------------

  /** A small menu under (or above) a header or footer button: More, and the Send button's choice of agent. */
  let popup: { node: HTMLDivElement; anchor: HTMLElement } | null = null;
  /** The agent picked beside the Send button (null: the send sheet asks), with its name for the label. */
  let chosenAgent: string | null = null;
  let chosenName: string | null = null;
  /** The person picked "Choose in the next step" on purpose: the menu then keeps its check there instead of on the agent that would be preselected. */
  let askFirst = false;
  /** Orca's native agent picker is offered, and the send sheet has no agent chosen yet (so Send asks first). */
  let pickFirst = false;
  /** The send sheet's own pick, read when the list is refreshed: a running agent or a single one counts as chosen. */
  let sheetPicks = false;

  interface PopupEntry {
    label: string;
    icon?: IconName;
    /** A mark drawn as it is (an agent's own), in place of `icon`. */
    markHtml?: string;
    /** A quiet note after the label ("new terminal"). */
    meta?: string;
    /** The key that does the same, at the end of the row. */
    keys?: string;
    danger?: boolean;
    checked?: boolean;
    onPick(): void;
  }

  /** A menu is entries, separators (null) and fact-label headings. */
  type PopupItem = PopupEntry | { head: string } | null;

  function closePopup(): void {
    if (!popup) return;
    popup.node.remove();
    popup.anchor.setAttribute("aria-expanded", "false");
    popup = null;
  }

  function openPopup(anchor: HTMLElement, entries: PopupItem[], above: boolean, centred = false, point?: { x: number; y: number }): void {
    closePopup();
    closeMenu();
    const node = el("div", "dc-menu dc-popup");
    node.setAttribute("role", "menu");
    node.addEventListener("pointerdown", (event) => event.stopPropagation());
    for (const entry of entries) {
      if (!entry) {
        node.append(el("div", "dc-menu-sep"));
        continue;
      }
      if ("head" in entry) {
        const head = el("div", "dc-menu-head", entry.head);
        head.setAttribute("role", "presentation");
        node.append(head);
        continue;
      }
      const pick = el("button", "dc-menu-pick");
      pick.type = "button";
      pick.setAttribute("role", entry.checked === undefined ? "menuitem" : "menuitemradio");
      if (entry.checked !== undefined) pick.setAttribute("aria-checked", String(entry.checked));
      const mark = el("span", "dc-menu-icon");
      mark.innerHTML = entry.markHtml ?? (entry.checked && !entry.icon ? icon("check") : entry.icon ? icon(entry.icon) : "");
      const title = el("span", "dc-menu-title", entry.label);
      if (entry.meta) title.append(" ", el("span", "dc-menu-sub", entry.meta));
      pick.append(mark, title);
      if (entry.keys) pick.append(el("span", "dc-menu-meta", entry.keys));
      if (entry.checked !== undefined && (entry.icon || entry.markHtml)) {
        const tick = el("span", "dc-menu-icon dc-menu-tick");
        tick.innerHTML = entry.checked ? icon("check") : "";
        pick.append(tick);
      }
      pick.addEventListener("click", (event) => {
        event.stopPropagation();
        const back = anchor;
        closePopup();
        back.focus();
        entry.onPick();
      });
      const row = el("div", entry.danger ? "dc-menu-item dc-menu-danger" : "dc-menu-item");
      row.append(pick);
      node.append(row);
    }
    node.addEventListener("keydown", (event) => {
      event.stopPropagation();
      const items = [...node.querySelectorAll<HTMLElement>(".dc-menu-pick")];
      const at = items.indexOf(doc.activeElement as HTMLElement);
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      } else if (event.key === "Escape" || event.key === "Tab") {
        if (event.key === "Escape") event.preventDefault();
        closePopup();
        anchor.focus();
      }
    });
    root.append(node);
    const box = root.getBoundingClientRect();
    const at = anchor.getBoundingClientRect();
    const left = centred ? (at.left + at.right) / 2 - box.left - node.offsetWidth / 2 : at.right - box.left - node.offsetWidth;
    node.style.left = `${Math.min(Math.max(4, left), Math.max(4, box.width - node.offsetWidth - 4))}px`;
    node.style.top = `${above ? Math.max(4, at.top - box.top - node.offsetHeight - 6) : at.bottom - box.top + 6}px`;
    node.style.transformOrigin = `${above ? "bottom" : "top"} ${centred ? "center" : "right"}`;
    // Opened by a right-click: the menu starts at the pointer, kept inside the canvas.
    if (point) {
      node.style.left = `${Math.min(Math.max(4, point.x - box.left), Math.max(4, box.width - node.offsetWidth - 4))}px`;
      node.style.top = `${Math.min(Math.max(4, point.y - box.top), Math.max(4, box.height - node.offsetHeight - 4))}px`;
      node.style.transformOrigin = "top left";
    }
    anchor.setAttribute("aria-expanded", "true");
    popup = { node, anchor };
    (node.querySelector<HTMLElement>('[aria-checked="true"]') ?? node.querySelector<HTMLElement>(".dc-menu-pick"))?.focus();
  }

  /** The zoom readout opens the zoom menu: the same four moves as the keys, and the only way to zoom when the dock is narrow. */
  function toggleZoomMenu(): void {
    if (popup?.anchor === zoomLabel) return closePopup();
    openPopup(
      zoomLabel,
      [
        { label: t("zoomMenuIn"), keys: "+ or =", onPick: () => zoomStep(1) },
        { label: t("zoomMenuOut"), keys: "-", onPick: () => zoomStep(-1) },
        { label: t("zoom100"), keys: "1", onPick: () => zoomTo100() },
        { label: t("zoomMenuFit"), keys: "0", onPick: () => fitGlide() },
      ],
      true,
      true,
    );
  }

  function toggleMore(): void {
    if (popup?.anchor === moreButton) return closePopup();
    const current = list?.designs.find((summary) => summary.slug === slug && !summary.error);
    // What the current design offers (the same rename, export and delete as its row in the design menu), then the design-wide actions.
    const own: PopupItem[] = current
      ? [
          { label: t("renameDesign"), icon: "edit", onPick: () => { openMenu(); startRename(current.slug); } },
          { label: t("exportDesign"), icon: "download", onPick: () => void exportFromMenu(current) },
          { label: t("exportDesignHtml"), icon: "download", onPick: () => void exportHtmlFromMenu(current.slug) },
          ...(looking ? [] : [{ label: t("buildDesign"), icon: "terminal" as const, onPick: () => void askBuild(null) }]),
        ]
      : [];
    openPopup(
      moreButton,
      [
        ...own,
        { label: t("importDesign"), icon: "upload", onPick: () => void importFromFile() },
        { label: t("newDesign"), icon: "plus", onPick: () => openNewDesign() },
        null,
        { label: t("guides"), icon: "grid", checked: guides, onPick: () => setGuides(!guides) },
        ...(current ? [null, { label: t("deleteConfirm"), icon: "trash" as const, danger: true, onPick: () => { openMenu(); menuAsking = current.slug; renderMenu(); } }] : []),
      ],
      false,
    );
  }

  /** The picked agent is forgotten once it is no longer in the list (its terminal closed). */
  function dropGoneAgent(model: { options: { terminalId: string }[] } | null): void {
    if (!chosenAgent || !model || model.options.some((option) => option.terminalId === chosenAgent)) return;
    chosenAgent = null;
    chosenName = null;
    askFirst = false;
    renderSide();
  }

  /** The agents the send sheet would list, so the person can pick one before pressing Send. */
  async function toggleSendMenu(): Promise<void> {
    if (popup?.anchor === sendCaret) return closePopup();
    const asked = slug;
    let found: { rows: AgentRow[]; preferred: string | null } | null = null;
    try {
      found = (await api.sendAgents?.(asked)) ?? null;
    } catch {
      // The list is a convenience: the sheet still asks.
    }
    if (destroyed || popup?.anchor === sendCaret || slug !== asked) return;
    const model = found ? sheetModel(found.rows, found.preferred) : null;
    dropGoneAgent(model);
    // Nothing picked by hand: the check sits where the sheet would start, the agent that drew the design (or the only one), and on "Choose in the next step" when no agent qualifies.
    const current = chosenAgent ?? (askFirst ? null : model?.selected ?? null);
    const kindOf = (terminalId: string) => found?.rows.find((row) => row.terminalId === terminalId)?.agent ?? null;
    const entries: PopupItem[] = [{ head: t("sendMenuHeading") }];
    for (const option of model?.options ?? []) entries.push({
      label: option.label,
      // An agent keeps its own mark (guide 3.5): Claude's, or a terminal for any other.
      ...(kindOf(option.terminalId) === "claude" ? { markHtml: claudeMark() } : { icon: "terminal" as const }),
      checked: current === option.terminalId,
      onPick() {
        chosenAgent = option.terminalId;
        askFirst = false;
        chosenName = found ? pickedName(model!, found.rows, option.terminalId) : null;
        renderSide();
      },
    });
    entries.push(null, {
      label: t("sendMenuSheet"),
      checked: current === null,
      onPick() {
        chosenAgent = null;
        askFirst = true;
        chosenName = null;
        renderSide();
      },
    });
    openPopup(sendCaret, entries, true);
  }

  function closeRowMenu(): void {
    if (!rowMenu) return;
    rowMenu.node.remove();
    rowMenu.anchor.closest(".dc-menu-item")?.classList.remove("dc-open");
    rowMenu.anchor.setAttribute("aria-expanded", "false");
    rowMenu = null;
  }

  function rowMenuKey(event: KeyboardEvent): void {
    if (!rowMenu) return;
    event.stopPropagation();
    const items = [...rowMenu.node.querySelectorAll<HTMLElement>(".dc-menu-pick")];
    const at = items.indexOf(doc.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
    } else if (event.key === "Escape" || event.key === "ArrowLeft") {
      event.preventDefault();
      const anchor = rowMenu.anchor;
      closeRowMenu();
      anchor.focus();
    }
  }

  async function exportFromMenu(summary: DesignSummary): Promise<void> {
    const view = win;
    if (!view) return;
    try {
      // Orca: the api offers the zip in Orca's save dialog.
      const { fileName } = await api.exportDesign(summary.slug);
      toast(t("designExported", { file: fileName }));
    } catch (error) {
      if ((error as { cancelled?: boolean } | null)?.cancelled) return;
      toast(t("exportFailed", { error: describeExportFailure(error) }), { error: true });
    }
  }

  function startRename(target: string): void {
    menuAsking = null;
    menuRenaming = target;
    renderMenu();
  }

  /** The filter text of the design menu (shown with more than 10 designs). */
  let menuFilter = "";
  /** What the panel knows of this workspace's designs (age, state) and its name: the picker's heading, order, tags and ages. */
  let home: { label: string | null; designs: Map<string, HomeDesign> } | null = null;
  /** Thumbnails fetched, by design and update time; at most MENU_COVER_CAP. */
  const MENU_COVER_CAP = 40;
  const menuCovers = new Map<string, Promise<{ text: string; width: number } | null>>();
  let thumbWatch: IntersectionObserver | null = null;

  async function refreshHome(): Promise<void> {
    if (!api.homeDesigns) return;
    try {
      const found = await api.homeDesigns();
      if (destroyed) return;
      home = { label: found.label, designs: new Map(found.designs.map((design) => [design.slug, design])) };
      if (menu && !menuRenaming && !menuAsking) {
        // The rows are drawn again in their new order: focus stays on the same design.
        const focused = (doc.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-design]")?.dataset.design;
        renderMenu();
        if (focused) menu.querySelector<HTMLElement>(`[data-design="${focused}"] .dc-menu-pick`)?.focus();
      }
    } catch {
      // The extras are a convenience: the picker works without them.
    }
  }

  const THUMB_W = 36;
  const THUMB_H = 24;
  function loadMenuThumb(thumb: HTMLElement): void {
    const { design: slugOf, key } = thumb.dataset;
    if (!slugOf || !key || thumb.querySelector("iframe") || !api.cover) return;
    let cover = menuCovers.get(key);
    if (!cover) {
      cover = api.cover(slugOf).catch(() => null);
      menuCovers.set(key, cover);
      for (const old of menuCovers.keys()) {
        if (menuCovers.size <= MENU_COVER_CAP) break;
        menuCovers.delete(old);
      }
      void cover.then((found) => {
        if (!found) menuCovers.delete(key);
      });
    }
    void cover.then((found) => {
      if (!found || !thumb.isConnected || thumb.querySelector("iframe")) return;
      const frame = el("iframe");
      frame.title = t("previewOf", { title: list?.designs.find((design) => design.slug === slugOf)?.title ?? slugOf });
      // A thumbnail is drawn, never run: an empty sandbox under the preview policy, as in the panel.
      frame.setAttribute("sandbox", "");
      frame.setAttribute("scrolling", "no");
      frame.tabIndex = -1;
      // Scaled to the thumbnail's width, as the panel's thumbnails are; a narrow page is not scaled up.
      const scale = Math.min(1, THUMB_W / found.width);
      frame.style.cssText = `width:${found.width}px;height:${Math.ceil(THUMB_H / scale)}px;transform:scale(${scale});left:${Math.max(0, (THUMB_W - found.width * scale) / 2)}px`;
      frame.addEventListener("load", () => frame.classList.add("dc-on"));
      frame.srcdoc = buildPreviewSrcdoc(found.text);
      thumb.append(frame);
    });
  }

  function menuThumb(summary: DesignSummary, info: HomeDesign): HTMLElement {
    const thumb = el("span", "dc-menu-thumb");
    thumb.dataset.design = summary.slug;
    thumb.dataset.key = `${summary.slug}/${info.updatedAt}`;
    if (!summary.error && api.cover) thumbWatch?.observe(thumb);
    return thumb;
  }

  function renderMenu(): void {
    if (!menu) return;
    // The filter input stays in place while the rows are rebuilt, so typing (and IME composition) is not interrupted.
    const existing = menu.querySelector<HTMLInputElement>(".dc-menu-filter");
    // Newest first once the panel's data is in (a design it does not list yet counts as oldest); by name until then.
    const changed = (summary: DesignSummary) => home?.designs.get(summary.slug)?.updatedAt ?? 0;
    const all = [...(list?.designs ?? [])].sort((a, b) => (home ? changed(b) - changed(a) : 0) || COLLATOR.compare(titleOf(a), titleOf(b)));
    const needFilter = all.length > 10;
    for (const child of [...menu.children]) if (child !== existing || !needFilter) child.remove();
    // Orca: sorted by title, not by folder name. The current design is still checked.
    if (needFilter && !existing) {
      const filter = el("input", "dc-menu-filter");
      filter.type = "search";
      filter.value = menuFilter;
      filter.placeholder = t("filterDesigns");
      filter.setAttribute("aria-label", t("filterDesigns"));
      filter.addEventListener("input", () => {
        menuFilter = filter.value;
        renderMenu();
      });
      menu.prepend(filter);
    }
    const needle = all.length > 10 ? menuFilter.trim().toLowerCase() : "";
    const designs = needle ? all.filter((summary) => titleOf(summary).toLowerCase().includes(needle)) : all;
    // The heading is the workspace, as the panel names it ("tea-shop · main").
    if (designs.length) menu.append(el("div", "dc-menu-head", home?.label || t("designsHeading")));
    for (const summary of designs) menu.append(menuRow(summary));
    if (needle && designs.length === 0) menu.append(el("div", "dc-side-empty", t("noMatchingDesigns")));
    const foot = el("div", "dc-menu-foot");
    menu.append(foot);
    const add = el("button", "dc-menu-pick dc-menu-new");
    add.type = "button";
    add.setAttribute("role", "menuitem");
    const plus = el("span", "dc-menu-icon");
    plus.innerHTML = icon("plus");
    add.append(plus, el("span", "dc-menu-title", t("newDesign")));
    add.addEventListener("click", () => {
      closeMenu();
      openNewDesign();
    });
    const load = el("button", "dc-menu-pick dc-menu-new");
    load.type = "button";
    load.setAttribute("role", "menuitem");
    load.dataset.testid = "design-canvas-import";
    const arrow = el("span", "dc-menu-icon");
    arrow.innerHTML = icon("upload");
    load.append(arrow, el("span", "dc-menu-title", t("importDesign")));
    load.addEventListener("click", () => {
      closeMenu();
      void importFromFile();
    });
    // In rows like the designs', so their hover spans the same width.
    for (const action of [add, load]) {
      const row = el("div", "dc-menu-item");
      row.append(action);
      foot.append(row);
    }
  }

  let importing = false;
  async function importFromFile(): Promise<void> {
    if (importing) return;
    const file = await api.pickZip();
    if (!file) return;
    importing = true;
    try {
      const { slug: imported, title, kept, droppedImages = 0 } = await api.importDesign(await fileToBase64(file));
      const note = droppedImages ? t(droppedImages === 1 ? "importedImages_one" : "importedImages_other", { count: String(droppedImages) }) : "";
      const said = kept.length ? t("designImportedKept", { title, files: kept.join(", ") }) : t("designImported", { title });
      // The note is a sentence of its own: "Imported “X”" has no full stop of its own, the kept-files line has.
      toast(note ? `${said}${said.endsWith(".") ? "" : "."} ${note}` : said);
      await loadList();
      hideEmpty();
      await selectDesign(imported);
    } catch (error) {
      fail(error);
    } finally {
      importing = false;
    }
  }

  async function renameFromMenu(summary: DesignSummary, title: string): Promise<void> {
    try {
      await api.renameDesign(summary.slug, title);
      if (list) list = { ...list, designs: list.designs.map((d) => (d.slug === summary.slug ? { ...d, title } : d)) };
      renderPicker();
      await loadList();
    } catch (error) {
      fail(error);
      renderMenu();
    }
  }

  async function deleteFromMenu(summary: DesignSummary, confirm: HTMLButtonElement): Promise<void> {
    if (confirm.disabled) return;
    confirm.disabled = true;
    try {
      const where = await api.deleteDesign(summary.slug);
      menuAsking = null;
      toast(t("designDeleted", { title: titleOf(summary), path: where }));
      if (slug === summary.slug) await selectDesign(null);
      await loadList();
      renderMenu();
    } catch (error) {
      confirm.disabled = false;
      fail(error);
    }
  }

  let menuTypeahead = "";
  let menuTypeaheadTimer: ReturnType<typeof setTimeout> | null = null;

  function menuKey(event: KeyboardEvent): void {
    if (!menu) return;
    event.stopPropagation();
    const items = [...menu.querySelectorAll<HTMLElement>(".dc-menu-pick")];
    if (event.target instanceof win!.HTMLInputElement) {
      if (event.target.classList.contains("dc-menu-filter")) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          items[0]?.focus();
        } else if (event.key === "Escape") {
          event.preventDefault();
          closeMenu();
          picker.focus();
        }
      }
      return;
    }
    const at = items.indexOf(doc.activeElement as HTMLElement);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      items[(at + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      items[event.key === "Home" ? 0 : items.length - 1]?.focus();
    } else if (event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey && !event.altKey && !menuAsking) {
      // Typeahead: letters typed in a row jump to the design whose name starts with them.
      menuTypeahead = (menuTypeahead + event.key).toLowerCase();
      if (menuTypeaheadTimer) clearTimeout(menuTypeaheadTimer);
      menuTypeaheadTimer = setTimeout(() => (menuTypeahead = ""), 600);
      const ordered = [...items.slice(at + 1), ...items.slice(0, at + 1)];
      const hit = ordered.find((item) => item.textContent?.trim().toLowerCase().startsWith(menuTypeahead));
      if (hit) {
        event.preventDefault();
        hit.focus();
      }
    } else if (event.key === "F2" && at >= 0) {
      const design = items[at]!.closest<HTMLElement>(".dc-menu-item")?.dataset.design;
      if (design) {
        event.preventDefault();
        startRename(design);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (rowMenu) closeRowMenu();
      else if (menuAsking) {
        menuAsking = null;
        renderMenu();
      } else {
        closeMenu();
        picker.focus();
      }
    }
  }

  function showEmpty(): void {
    // While Claude draws the first design the waiting placeholder takes the card's place.
    if (expectingNew && !expectSlow) {
      hideEmpty();
      return;
    }
    // The list is polled; keep the card that is up, or a half-typed brief would be lost.
    if (empty) return;
    empty = el("div", "dc-empty");
    empty.dataset.testid = "design-canvas-start";
    const start = el("div", "dc-start");
    const mark = el("span", "dc-start-mark");
    mark.innerHTML = PLUGIN_ICON_SVG;
    start.append(mark, el("h2", "", t("emptyHead")), el("p", "", t("emptyIntro")));
    const lane = el("ol", "dc-lane");
    const steps = [
      [t("emptyStep1"), t("emptyStep1Body")],
      [t("emptyStep2"), t("emptyStep2Body")],
      [t("emptyStep3"), t("emptyStep3Body")],
    ] as const;
    steps.forEach(([name, body], at) => {
      const step = el("li");
      step.append(el("span", "dc-lane-n", String(at + 1)), el("b", "", name), el("span", "", body));
      lane.append(step);
    });
    const cta = el("div", "dc-cta");
    cta.append(
      button(t("newDesign"), "sparkles", () => openNewDesign(), "dc-btn dc-primary dc-big"),
      button(t("importZip"), "upload", () => void importFromFile(), "dc-btn dc-big dc-outline"),
    );
    start.append(lane, cta);
    empty.append(start);
    viewport.append(empty);
  }

  function hideEmpty(): void {
    empty?.remove();
    empty = null;
  }

  /** The brief and kind of the new-design card survive closing it, so a stray click never loses a paragraph. */
  let lastBrief = "";
  let lastKind: StartKind = options.startKind ?? DEFAULT_KIND;

  function newDesignCard(inModal: boolean): HTMLElement {
    const card = el("div", "dc-card");
    card.dataset.testid = "design-canvas-new";
    const title = el("h2", "", t(inModal ? "newDesignTitle" : "emptyTitle"));
    card.append(title);
    if (inModal) {
      title.id = "dc-new-title";
      card.setAttribute("role", "dialog");
      card.setAttribute("aria-modal", "true");
      card.setAttribute("aria-labelledby", title.id);
    }
    card.append(el("p", "", t("emptyLead")));
    const area = el("textarea", "dc-textarea");
    area.value = lastBrief;
    area.maxLength = 20_000;
    area.placeholder = t(KIND_PLACEHOLDER_KEY[lastKind]);
    area.setAttribute("aria-label", t("briefLabel"));
    area.addEventListener("input", () => {
      lastBrief = area.value;
      setBusy(submit.getAttribute("aria-busy") === "true");
    });
    const kinds = createKindControl({
      label: (key) => t(key),
      className: "dc-seg",
      initial: lastKind,
      onChange(next) {
        lastKind = next;
        area.placeholder = t(KIND_PLACEHOLDER_KEY[next]);
      },
    });
    // Something to start from besides words: a template fills the brief, a screenshot or an address rides along with it.
    const starters = createStarters({
      t,
      brief: {
        value: () => area.value,
        set: (text) => {
          area.value = text;
          lastBrief = text;
        },
        focus: () => area.focus(),
      },
      setKind: (next) => kinds.set(next),
      changed: () => setBusy(submit.getAttribute("aria-busy") === "true"),
      idPrefix: "dc-new",
    });
    starters.attach(card);
    const row = el("div", "dc-row");
    const submit = button(t("startDesign"), "sparkles", () => void go(), "dc-btn dc-primary");
    const idle = [...submit.childNodes];
    function setBusy(busy: boolean): void {
      submit.disabled = busy || (!area.value.trim() && !starters.hasSource());
      submit.setAttribute("aria-busy", String(busy));
      submit.replaceChildren(...(busy ? [el("span", "dc-spin"), doc.createTextNode(t("startDesignBusy"))] : idle));
    }
    async function go(): Promise<void> {
      const brief = area.value.trim();
      if (submit.disabled) return;
      // An address that cannot be used is said at its field, before anything is sent.
      if (!starters.checkUrl()) return;
      const image = starters.image();
      const url = starters.url();
      setBusy(true);
      try {
        await api.startDesign(brief, promptKind(kinds.value()), { ...(image ? { image } : {}), ...(url ? { url } : {}) });
        setExpecting(new Set(list?.designs.map((summary) => summary.slug) ?? []), brief);
        lastBrief = "";
        closeModal();
        toast(t("startedDesign"));
        area.value = "";
        starters.clear();
      } catch (error) {
        fail(error);
      } finally {
        setBusy(false);
      }
    }
    area.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        void go();
      } else if (event.key === "Escape" && inModal) closeModal();
    });
    if (inModal) row.append(el("span", "dc-hint", submitHint()), button(t("cancel"), null, closeModal), submit);
    else row.append(el("span", "dc-hint", submitHint()), button(t("importDesign"), "upload", () => void importFromFile(), "dc-btn dc-ghost"), submit);
    card.append(kinds.node, area, starters.node, row);
    setBusy(false);
    if (inModal) {
      // Where the brief goes, by the same agent choice as the send sheet.
      const target = el("div", "dc-hint dc-target");
      target.dataset.testid = "design-canvas-target";
      row.before(target);
      void api.sendTarget?.().then(
        (text) => {
          target.textContent = text ?? "";
        },
        () => {},
      );
    }
    setTimeout(() => area.focus(), 0);
    return card;
  }

  function openNewDesign(): void {
    closeModal();
    modal = el("div", "dc-modal");
    modal.addEventListener("pointerdown", (event) => {
      // A brief that has been typed is never thrown away by a stray click on the veil.
      if (event.target === modal && !lastBrief.trim()) closeModal();
    });
    const card = newDesignCard(true);
    modal.append(card);
    root.append(modal);
    releaseModal = holdModal(modal, card, closeModal);
  }

  // ---- Waiting for the agent's first artboard ----------------------------------------------

  let waitingNode: HTMLDivElement | null = null;
  let expectingBrief = "";
  let expectTimer: ReturnType<typeof setTimeout> | null = null;
  let expectSlow = false;
  const WAIT_FALLBACK_MS = 90_000;

  function setExpecting(known: Set<string> | null, brief = ""): void {
    expectingNew = known;
    expectingBrief = brief;
    expectSlow = false;
    if (expectTimer) clearTimeout(expectTimer);
    expectTimer = null;
    const arm = (): void => {
      expectTimer = setTimeout(() => {
        if (!expectingNew) return;
        // The agent is still working on it: keep waiting, ask again later.
        if (agentStatus === "running" || agentStatus === "initializing") return arm();
        expectSlow = true;
        // Never strand the person: the card is back with their brief, and the notice offers a retry or a way out.
        if (!lastBrief.trim()) lastBrief = expectingBrief;
        if (!list || list.designs.length === 0) showEmpty();
        syncWaiting();
      }, WAIT_FALLBACK_MS);
    };
    if (known) {
      hideEmpty();
      arm();
    }
    syncWaiting();
  }

  /** A skeleton artboard with the brief while the agent draws; above the designs, or alone when there are none. */
  function syncWaiting(): void {
    waitingNode?.remove();
    waitingNode = null;
    if (!expectingNew) return;
    const none = !list || list.designs.length === 0;
    const node = el("div", none ? "dc-waiting dc-waiting-alone" : "dc-waiting");
    node.setAttribute("role", "status");
    const text = expectSlow
      ? t("waitingSlow")
      : expectingBrief
        ? t("waitingForDesign", { brief: expectingBrief.length > 60 ? `${expectingBrief.slice(0, 60)}…` : expectingBrief })
        : t("waitingForDesignNoBrief");
    const skeleton = el("div", "dc-skel");
    if (!expectSlow) skeleton.append(el("span", "dc-dot"));
    skeleton.append(el("span", "dc-skel-text", text));
    if (expectSlow) {
      node.classList.add("dc-waiting-slow");
      node.classList.remove("dc-waiting-alone");
      skeleton.append(
        button(t("tryAgain"), null, () => openNewDesign(), "dc-btn"),
        button(t("dismiss"), null, () => {
          setExpecting(null);
          if (!list || list.designs.length === 0) showEmpty();
        }, "dc-btn dc-ghost"),
      );
    }
    node.append(skeleton);
    viewport.append(node);
    waitingNode = node;
  }

  function closeModal(): void {
    const gone = modal;
    modal = null;
    releaseModal();
    if (!gone) return;
    // The veil fades out over 100 ms; it is inert meanwhile, so it takes no clicks or focus.
    gone.classList.add("dc-leaving");
    gone.toggleAttribute("inert", true);
    setTimeout(() => gone.remove(), 100);
  }

  async function selectDesign(next: string | null): Promise<void> {
    if (next === slug && design) return;
    // What the outgoing design still has waiting is written to it now, before its state goes.
    if (next !== slug) {
      flushMoves();
      flushTweaks();
    }
    // Switching design leaves the look at earlier pages; the new design is shown by what follows.
    if (looking) void endLook(false);
    slug = next;
    options.onSlugChange(next);
    snapshots = null;
    restoreAsk = null;
    design = null;
    chosenAgent = null;
    chosenName = null;
    askFirst = false;
    comments = [];
    unseen.clear();
    resetNews();
    rounds = null;
    roundsFailed = false;
    roundsKey = "";
    openedMark = "";
    openedPending = null;
    if (openedTimer) clearTimeout(openedTimer);
    openedTimer = null;
    sentBatch = null;
    settled = true;
    if (finishTimer) clearTimeout(finishTimer);
    finishTimer = null;
    setFinished(null);
    tweakValues = {};
    sentVars.clear();
    tweaksRendered = "";
    tweakShown = null;
    tweakHoverNames = [];
    sideDecided = false;
    clearBoards();
    showUnreadable(null);
    syncLoaded();
    userMoved = false;
    renderPicker();
    renderSide();
    if (!next) return;
    await loadDesign();
  }

  async function loadDesign(): Promise<void> {
    if (!slug) return;
    const wanted = slug;
    try {
      const next = await api.getDesign(wanted);
      if (destroyed || slug !== wanted) return;
      // During the look at earlier pages the design read is kept for when it ends; what is shown stays.
      if (looking) {
        looking.latest = next;
        if (!next.commentsError) comments = next.comments;
        return;
      }
      design = next;
      // A comments.json or tweaks.json that can't be read is not "no comments" or the defaults: what was last
      // read of this design stays (switching designs empties both), and the notice says why (C9).
      if (!next.commentsError) {
        if (design && design.slug === next.slug) noteResolutions(comments, next.comments);
        comments = next.comments;
      }
      noteOpened(wanted, next);
      if (finishTimer) summarizeFinish();
      else maybeFinished();
      // Values the user is still changing win over the saved ones.
      if (!savingTweaks(wanted) && !next.tweaksError) tweakValues = next.tweakValues;
      // A design that can't be read replaces the canvas with an empty state; the poll brings the
      // canvas back by itself once the file is fixed.
      if (next.manifest) {
        showUnreadable(null);
        showBanner(storageNotice(next));
        syncBoards(next);
      } else {
        showBanner(null);
        clearBoards();
        showUnreadable(next.error ?? t("errManifestEmpty"));
      }
      syncLoaded();
      refreshComments();
      renderTweaks();
      if (!sideDecided) {
        sideDecided = true;
        autoSide();
      }
      sendTweaks();
      sendTweakScan();
    } catch (error) {
      if (slug === wanted) showBanner(describeFailure(error));
    }
  }

  async function loadList(): Promise<void> {
    const next = await api.listDesigns();
    if (destroyed) return;
    const changed = list?.version !== next.version;
    list = next;
    if (changed) renderPicker();
    const slugs = next.designs.map((summary) => summary.slug);
    root.classList.toggle("dc-none", slugs.length === 0);
    if (slugs.length === 0) {
      showEmpty();
      syncWaiting();
      if (slug) await selectDesign(null);
      return;
    }
    hideEmpty();
    const known = expectingNew;
    const added = known ? slugs.find((candidate) => !known.has(candidate)) : undefined;
    if (added) {
      setExpecting(null);
      await selectDesign(added);
    } else if (!slug || !slugs.includes(slug)) {
      await selectDesign(slugs[0] ?? null);
    } else if (changed) {
      await loadDesign();
    }
  }

  // ---- Polling -----------------------------------------------------------------------------

  let ticking = false;
  let tickCount = 0;
  let forceList = false;
  let tickAgain = false;
  async function tick(): Promise<void> {
    if (destroyed || doc.hidden) return;
    if (ticking) {
      tickAgain = true;
      return;
    }
    ticking = true;
    try {
      if (forceList || tickCount++ % 3 === 0) {
        forceList = false;
        await loadList();
      }
      if (slug && design && !looking && !popoverEditing() && ![...boards.values()].some((board) => board.editing)) {
        const version = await api.getDesignVersion(slug);
        if (!destroyed && version !== design.version) await loadDesign();
      }
    } catch {
      // A failed poll is retried on the next tick.
    } finally {
      ticking = false;
      if (tickAgain && !destroyed) {
        tickAgain = false;
        void tick();
      }
    }
  }

  /** Reloading under an open comment box would move it; wait until it closes. */
  function popoverEditing(): boolean {
    return popover?.state.kind === "new" || (popover?.state.kind === "existing" && popover.state.editing);
  }

  // ---- Checks -------------------------------------------------------------------------------
  // The Checks tab asks every page to look at itself (contrast, missing descriptions, overflow) and lists what the pages
  // report. A page that is not running is loaded for the check, a few at a time, by the same rule as the pages on screen.

  /** The pages are asked only while the tab is open. */
  function checksOpen(): boolean {
    return sideOpen() && sideTab === "checks" && !!design?.manifest && !looking;
  }

  /** The page has no findings for its current version yet (a page that never loaded, or never answered, is given up on). */
  function checksWanted(board: Board): boolean {
    if (!checksOpen() || board.view.html === null || board.stalled || board.left) return false;
    return board.checks?.version !== board.view.version;
  }

  const CHECK_ANSWER_MS = 10_000;

  /** Asks each running page that has no up-to-date findings; the answers come back as `checks` messages. */
  function pumpChecks(): void {
    if (!checksOpen()) return;
    for (const board of boards.values()) {
      if (!board.ready || !board.pageLoaded || !board.frame || !checksWanted(board) || board.checkAsked === board.view.version) continue;
      const version = board.view.version;
      board.checkAsked = version;
      post(board, { type: "checks-run" });
      if (board.checkTimer) clearTimeout(board.checkTimer);
      // A page that does not answer is not waited for, and not counted as fine either: it could not be checked.
      board.checkTimer = setTimeout(() => {
        board.checkTimer = null;
        if (board.checkAsked !== version) return;
        board.checkAsked = null;
        board.checks = { version, findings: [], failed: true };
        queueMounts();
        renderChecks();
      }, CHECK_ANSWER_MS);
    }
    queueMounts();
  }

  /** Nothing is known about this page's current version: it did not answer, its checks broke, or it is not running. */
  function checkFailed(board: Board): boolean {
    const current = board.checks?.version === board.view.version;
    if (current) return !!board.checks!.failed;
    return board.view.html === null || board.stalled || board.left;
  }

  /** Check again loads the page afresh, which also helps one that stopped answering. */
  function checkAgain(board: Board): void {
    board.checks = null;
    board.checkAsked = null;
    if (board.checkTimer) clearTimeout(board.checkTimer);
    board.checkTimer = null;
    void reloadBoard(board);
    queueMounts();
    renderChecks();
  }

  /** The comment that already says this about this element, if the person added it. */
  function checkComment(board: Board, finding: CheckFinding): Comment | undefined {
    const sentence = checkSentence(t, finding);
    return comments.find((comment) => comment.anchor.artboardId === board.view.id && comment.anchor.path === finding.picked.path && comment.body === sentence);
  }

  interface CheckRow {
    board: Board;
    finding: CheckFinding;
    sentence: string;
    key: string;
  }

  function checkRows(): CheckRow[] {
    const rows: CheckRow[] = [];
    for (const artboard of design?.artboards ?? []) {
      const board = boards.get(artboard.id);
      if (!board?.checks) continue;
      board.checks.findings.forEach((finding, index) => {
        const sentence = checkSentence(t, finding);
        rows.push({ board, finding, sentence, key: `${artboard.id}:${index}:${finding.picked.path}` });
      });
    }
    return rows;
  }

  /** Comments being added, by row key, so a second press on the same finding adds nothing. */
  const checksAdding = new Set<string>();
  let checksConfirming = false;
  let checksRendered = "";

  async function addCheckComment(row: CheckRow): Promise<boolean> {
    const owner = slug;
    // A finding is about a page as it is now; the look at earlier pages adds nothing.
    if (looking) return true;
    if (!owner || checksAdding.has(row.key) || checkComment(row.board, row.finding)) return true;
    checksAdding.add(row.key);
    renderChecks();
    try {
      // The same call as a comment the person writes in Comment mode, so it gets a pin and goes out with the next Send.
      const comment = await api.addComment(owner, row.sentence, { artboardId: row.board.view.id, ...row.finding.picked });
      if (slug !== owner) return true;
      comments = [...comments, comment];
      refreshComments();
      return true;
    } catch (error) {
      toast(t("checkAddFailed", { error: describeFailure(error) }), { error: true });
      return false;
    } finally {
      checksAdding.delete(row.key);
      renderChecks();
    }
  }

  async function addAllChecks(): Promise<void> {
    checksConfirming = false;
    const owner = slug;
    for (const row of checkRows()) {
      // Another design opened meanwhile: the rest belong to the one that was open.
      if (slug !== owner) break;
      if (checkComment(row.board, row.finding)) continue;
      // One that fails is said once and stops the rest: the same error would repeat for each.
      if (!(await addCheckComment(row))) break;
    }
    renderChecks();
  }

  /** Glides to the artboard so the element is in view, then outlines it on the page. */
  function showCheck(row: CheckRow): void {
    const { board, finding } = row;
    if (guardDraft()) return;
    if (popover && !draftAtRisk()) closePopover();
    const show = { path: finding.picked.path, ...(finding.picked.dcId ? { dcId: finding.picked.dcId } : {}) };
    const outline = () => {
      if (board.frame && board.ready) post(board, { type: "checks-show", ...show });
      else board.showFinding = show;
    };
    if (!board.placed) return outline();
    const { width, height } = visibleSize();
    const rect = finding.picked.rect;
    const target = { x: board.placed.x + rect.x, y: board.placed.y + rect.y, width: rect.width, height: rect.height };
    const next = revealRect(view, target, width, height - DOCK_RESERVE, 48);
    if (next.x === view.x && next.y === view.y) outline();
    else glide(next, 240, outline, outline);
  }

  function renderChecks(): void {
    const rows = checkRows();
    const pages = [...boards.values()];
    const open = checksOpen();
    const failed = open ? pages.filter(checkFailed) : [];
    const waiting = open ? pages.filter((board) => board.checks === null && !checkFailed(board)) : [];
    const partial = pages.filter((board) => board.checks?.partial);
    // The count is what is left to deal with: a finding added as a comment no longer counts, so it goes down as the person works.
    const todo = new Set(rows.filter((row) => !checkComment(row.board, row.finding)));
    checksCount.textContent = todo.size ? String(todo.size) : "";
    checksTab.replaceChildren(t("checks"), checksCount);
    if (!open && !rows.length) return;
    if (!todo.size) checksConfirming = false;
    const signature = JSON.stringify([
      open,
      waiting.length,
      pages.length,
      checksConfirming,
      failed.map((board) => board.view.id),
      partial.map((board) => board.view.id),
      rows.map((row) => [row.key, row.sentence, checksAdding.has(row.key), !todo.has(row)]),
    ]);
    if (signature === checksRendered) return;
    checksRendered = signature;
    const focused = checksPane.contains(doc.activeElement) ? (doc.activeElement as HTMLElement) : null;
    const focusKey = focused ? `${focused.dataset.checkKey ?? ""}|${focused.className}` : null;
    const scrollTop = checksList.scrollTop;
    // Where the pages are, in words; a page that has answered before is re-checked without a word.
    const status: string[] = [];
    if (waiting.length) status.push(t("checksRunning", { done: String(pages.length - waiting.length + 1), total: String(pages.length) }));
    if (todo.size) status.push(t(todo.size === 1 ? "checksFound_one" : "checksFound_other", { count: String(todo.size) }));
    else if (rows.length) status.push(t("checksAllAdded"));
    // "Nothing found" only where every page was looked at in full.
    else if (!waiting.length && !failed.length) status.push(t(!pages.length ? "checksNoPages" : partial.length ? "checksEmptyPartial" : "checksEmpty"));
    if (failed.length) status.push(t(failed.length === 1 ? "checksFailed_one" : "checksFailed_other", { count: String(failed.length) }));
    checksStatus.textContent = status.join(" · ");
    checksBar.replaceChildren(checksStatus);
    if (todo.size) {
      const all = button(t("checkAddAll"), "comment", () => ((checksConfirming = true), renderChecks(), focusChecks("confirm")), "dc-btn dc-mini dc-ghost");
      all.disabled = checksConfirming;
      all.dataset.checkKey = "all";
      checksBar.append(all);
    }
    checksAsk.replaceChildren();
    checksAsk.hidden = !checksConfirming;
    if (checksConfirming) {
      const count = String(todo.size);
      const one = todo.size === 1;
      const asking = t(one ? "checkAddAllAsk_one" : "checkAddAllAsk_other", { count });
      const sure = el("div", "dc-checks-sure");
      sure.setAttribute("role", "group");
      sure.setAttribute("aria-label", asking);
      const yes = button(t(one ? "checkAddAllYes_one" : "checkAddAllYes_other", { count }), null, () => void addAllChecks(), "dc-btn dc-mini dc-primary");
      yes.dataset.checkKey = "confirm";
      const no = button(t("cancel"), null, () => ((checksConfirming = false), renderChecks(), focusChecks("all")), "dc-btn dc-mini dc-ghost");
      no.dataset.checkKey = "cancel";
      sure.append(el("span", "dc-checks-sure-text", asking), el("span", "dc-checks-sure-row"));
      sure.lastElementChild!.append(yes, no);
      checksAsk.append(sure);
    }
    checksList.replaceChildren();
    for (const artboard of design?.artboards ?? []) {
      const board = boards.get(artboard.id);
      const mine = rows.filter((row) => row.board === board);
      const unknown = !!board && failed.includes(board);
      const cut = !!board?.checks?.partial;
      if (!board || (!mine.length && !unknown && !cut)) continue;
      const card = el("section", "dc-group dc-check-group");
      const heading = el("div", "dc-side-section");
      heading.append(artboard.title);
      if (mine.length) heading.append(el("span", "dc-count-n", String(mine.length)));
      card.append(heading);
      if (unknown || cut) {
        // Said, and never counted as fine: nobody looked at this page, or at all of it.
        const note = el("div", "dc-item dc-check-item dc-check-unknown");
        const again = button(t("checkAgain"), null, () => checkAgain(board), "dc-btn dc-mini");
        again.dataset.checkKey = `again:${artboard.id}`;
        again.setAttribute("aria-label", t("checkAgainLabel", { title: artboard.title }));
        again.disabled = board.reloading;
        const actions = el("div", "dc-check-actions");
        actions.append(again);
        note.append(el("span", "dc-check-unknown-text", t(unknown ? "checkFailedNote" : "checkPartialNote")), actions);
        card.append(note);
      }
      for (const row of mine) card.append(checkItem(row, !todo.has(row)));
      checksList.append(card);
    }
    checksList.scrollTop = scrollTop;
    if (focusKey) {
      const [key, className] = focusKey.split("|");
      const same = [...checksPane.querySelectorAll<HTMLElement>("[data-check-key]")].find((node) => node.dataset.checkKey === key && node.className === className);
      same?.focus({ preventScroll: true });
    }
  }

  function focusChecks(key: string): void {
    checksPane.querySelector<HTMLElement>(`[data-check-key="${key}"]`)?.focus({ preventScroll: true });
  }

  function checkItem(row: CheckRow, added: boolean): HTMLElement {
    const item = el("div", "dc-item dc-check-item");
    // The sentence is the control that shows the element; the page's words in it are put in as text.
    const hit = el("button", "dc-item-hit");
    hit.type = "button";
    hit.dataset.checkKey = row.key;
    hit.setAttribute("aria-label", t("checkShow", { sentence: row.sentence }));
    hit.append(el("span", "dc-item-text", row.sentence));
    hit.addEventListener("click", () => showCheck(row));
    const actions = el("div", "dc-check-actions");
    if (added) {
      const done = el("span", "dc-check-added");
      done.insertAdjacentHTML("beforeend", icon("check"));
      done.append(t("checkAdded"));
      actions.append(done);
    } else {
      const add = button(t("checkAdd"), null, () => void addCheckComment(row), "dc-btn dc-mini");
      add.dataset.checkKey = `add:${row.key}`;
      add.setAttribute("aria-label", t("checkAddLabel", { sentence: row.sentence }));
      add.disabled = checksAdding.has(row.key);
      actions.append(add);
    }
    item.append(hit, actions);
    return item;
  }

  // ---- Events ------------------------------------------------------------------------------

  function boardFor(source: unknown): Board | null {
    for (const board of boards.values()) if (board.frame && board.frame.contentWindow === source) return board;
    return null;
  }

  function onMessage(event: MessageEvent): void {
    const board = boardFor(event.source);
    // Only the page the canvas set signs its messages with this load's token; a page that took the frame over cannot.
    if (!board || board.left || (event.data as { token?: unknown } | null)?.token !== board.token) return;
    const parsed = fromRuntimeSchema.safeParse(event.data);
    if (!parsed.success) return;
    handle(board, parsed.data);
  }

  function handle(board: Board, message: FromRuntime): void {
    switch (message.type) {
      case "loaded":
        board.pageLoaded = true;
        pumpChecks();
        break;
      case "ready":
        // A page reports ready once. A second one is the page loading itself again, which the canvas did not ask for.
        if (board.ready) {
          leftDesign(board);
          break;
        }
        board.ready = true;
        // The page reports what it does from here; an editing state from before it loaded is not its own.
        board.editing = false;
        stopStall(board);
        markLoad(board);
        // A place in the batch is free: the next page in line starts.
        queueMounts();
        labelAll();
        post(board, { type: "mode", mode });
        post(board, { type: "guides", on: guides });
        post(board, zoomMessage(board));
        sendTweaks(board);
        sendTweakScan(board);
        if (tweakShown) post(board, { type: "tweak-show", name: tweakShown });
        sendPins();
        resize(board, message.height);
        if (board.showFinding) post(board, { type: "checks-show", ...board.showFinding });
        board.showFinding = null;
        break;
      case "checks":
        // Only an answer to a question the canvas asked counts.
        if (board.checkAsked === null) break;
        board.checks = message.failed
          ? { version: board.checkAsked, findings: [], failed: true }
          : { version: board.checkAsked, findings: message.findings, ...(message.partial ? { partial: true } : {}) };
        board.checkAsked = null;
        if (board.checkTimer) clearTimeout(board.checkTimer);
        board.checkTimer = null;
        // A page that changed while it was being checked is asked again; one that is done may go off screen.
        pumpChecks();
        queueMounts();
        renderChecks();
        break;
      case "size":
        resize(board, message.height);
        break;
      case "pick":
        clearChanged(board.view.id);
        if (mode === "comment") {
          const current = popover?.state.kind === "new" && popover.state.boardId === board.view.id ? popover.state : null;
          if (current) {
            current.picked = message.picked;
            current.viewport = message.viewport;
            current.crumbs = message.crumbs ?? [];
            renderPopover();
          } else {
            openPopover({ kind: "new", boardId: board.view.id, picked: message.picked, viewport: message.viewport, crumbs: message.crumbs ?? [], draft: popover?.state.kind === "new" ? popover.state.draft : "", pics: popover?.state.kind === "new" ? popover.state.pics : { files: [], removed: [] } });
          }
        }
        break;
      case "pin":
        if (looking) break;
        if (!(popover?.state.kind === "existing" && popover.state.id === message.id) && guardDraft()) break;
        openPopover({ kind: "existing", id: message.id, boardId: board.view.id, viewport: message.viewport, editing: false });
        break;
      case "board-press":
        clearChanged(board.view.id);
        focusSoon(board.view.id);
        break;
      case "board-menu": {
        if (mode === "preview") break;
        const screen = toScreen(board.view.id, { x: message.x, y: message.y, width: 0, height: 0 });
        const frame = viewport.getBoundingClientRect();
        toggleBoardMenu(board, board.nodes.size.hidden ? board.nodes.name : board.nodes.size, screen ? { x: frame.left + screen.x, y: frame.top + screen.y } : undefined);
        break;
      }
      case "board-open":
        openBoard(board.view.id);
        break;
      case "captured": {
        const waiting = captures.get(message.id);
        if (!waiting || waiting.board !== board) break;
        captures.delete(message.id);
        clearTimeout(waiting.timer);
        waiting.resolve(new Uint8Array(message.bytes));
        break;
      }
      case "capture-failed": {
        const waiting = captures.get(message.id);
        if (!waiting || waiting.board !== board) break;
        captures.delete(message.id);
        clearTimeout(waiting.timer);
        waiting.reject(message.code);
        break;
      }
      case "wheel": {
        const screen = toScreen(board.view.id, { x: message.x, y: message.y, width: 0, height: 0 });
        if (screen) wheel(message.deltaX, message.deltaY, message.zoom, screen.x, screen.y);
        break;
      }
      case "key":
        handleKey(message.key, message.meta, message.shift);
        break;
      case "space":
        spaceBoard = message.held ? board : null;
        holdSpace(message.held);
        break;
      case "moved":
      case "resized":
        if (mode === "move") queueMove(board, message.dcId, message.before, message.after);
        break;
      case "text-edited":
        if (mode === "move") void textEdited(board, message.target, message.before, message.after);
        break;
      case "editing":
        board.editing = message.on;
        // The typing is over: a new version that came meanwhile loads now.
        if (!message.on && board.reloadWaiting) {
          board.reloadWaiting = false;
          void reloadAfterTyping(board);
        }
        queueMounts();
        break;
      case "tweak-uses":
        board.tweakCounts = message.counts;
        boardLabel(board);
        renderUses();
        refreshBadges();
        break;
      case "tweak-hover":
        tweakHoverNames = message.names;
        renderUses();
        break;
      case "uneditable": {
        const now = Date.now();
        if (now - unmovableToastAt > 3000) toast(t(message.reason === "svg" ? "notEditableSvg" : "notEditable"));
        unmovableToastAt = now;
        break;
      }
      case "selected":
        selectedBoardId = board.view.id;
        queueMounts();
        // One selection across all boards: the others drop theirs.
        for (const other of boards.values()) if (other !== board && other.ready) post(other, { type: "clear-selection" });
        break;
      case "unmovable": {
        const now = Date.now();
        const key = message.reason === "resize" ? "notResizable" : message.reason === "unit" ? "notMovableUnit" : "notMovable";
        if (now - unmovableToastAt > 3000) toast(t(key));
        unmovableToastAt = now;
        break;
      }
      case "navigate": {
        const target = design?.artboards.find((artboard) => artboard.file === message.file);
        if (target) focusBoard(target.id);
        else toast(t("noSuchPage", { file: message.file }));
        break;
      }
    }
  }

  function resize(board: Board, height: number): void {
    if (board.view.height || board.followStopped) return;
    const cropped = Math.ceil(height) > MAX_PAGE_HEIGHT;
    if (cropped !== board.cropped) {
      board.cropped = cropped;
      boardLabel(board);
    }
    const next = Math.min(MAX_PAGE_HEIGHT, Math.max(120, Math.ceil(height)));
    if (Math.abs(next - board.height) < 1) return;
    // A page that sizes itself with vh grows by every resize it is given: the same growth answering our resize means the loop has started.
    // The page answers within moments; a repeat of the same growth long after is the page's content changing, which is followed.
    const grew = next - board.height;
    const now = Date.now();
    if (board.grownBy > 0 && grew === board.grownBy && now - board.grownAt < LOOP_MS) {
      board.followStopped = true;
      return;
    }
    board.grownBy = grew > 0 ? grew : 0;
    board.grownAt = now;
    board.height = next;
    queueLayout();
  }

  win.addEventListener("message", onMessage);

  viewport.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      wheel(event.deltaX, event.deltaY, event.ctrlKey || event.metaKey, event.clientX - rect.left, event.clientY - rect.top);
    },
    { passive: false },
  );

  let drag: { x: number; y: number; view: View; pointer: number } | null = null;
  viewport.addEventListener("pointerdown", (event) => {
    const onBackground = event.target === viewport || event.target === world;
    if (!(onBackground || spaceHeld || mode === "hand" || event.button === 1)) return;
    if (event.button !== 0 && event.button !== 1) return;
    if (popover && onBackground && !spaceHeld && mode !== "hand") {
      if (!guardDraft()) closePopover();
    }
    drag = { x: event.clientX, y: event.clientY, view, pointer: event.pointerId };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add("dc-grabbing");
    world.classList.add("dc-panning");
    root.focus({ preventScroll: true });
    event.preventDefault();
  });
  // The canvas only hears the pointer when it is not over an artboard.
  let hoverClearedAt = 0;
  root.addEventListener("pointermove", () => {
    if (mode !== "comment" && mode !== "move") return;
    const now = Date.now();
    if (now - hoverClearedAt < 200) return;
    hoverClearedAt = now;
    broadcast({ type: "clear-hover" });
  });
  viewport.addEventListener("pointermove", (event) => {
    pointer = { x: event.clientX, y: event.clientY };
    if (!drag || event.pointerId !== drag.pointer) return;
    setView({ ...drag.view, x: drag.view.x + event.clientX - drag.x, y: drag.view.y + event.clientY - drag.y }, true);
  });
  const endDrag = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag = null;
    viewport.classList.remove("dc-grabbing");
    if (!spaceHeld && mode !== "hand") world.classList.remove("dc-panning");
  };
  viewport.addEventListener("pointerup", endDrag);
  viewport.addEventListener("pointercancel", endDrag);
  // The person's own input takes the view back from a glide. Capture runs before any handler on the
  // target, so a press that starts a new glide (a board label) still gets its glide.
  viewport.addEventListener("pointerdown", stopGlide, true);
  viewport.addEventListener("wheel", stopGlide, { capture: true, passive: true });
  // A bare modifier (Shift on its own, say) is not a request, so it leaves the glide alone.
  root.addEventListener("keydown", (event) => {
    if (!modal && !["Shift", "Meta", "Control", "Alt"].includes(event.key)) stopGlide();
  }, true);

  function typing(target: EventTarget | null): boolean {
    return target instanceof win!.HTMLElement && !!target.closest("textarea, input, select, [contenteditable]");
  }

  root.addEventListener("keydown", (event) => {
    if (typing(event.target) || (modal && event.key === " ")) return;
    // Space on a focused button or link activates it; it only pans from the canvas itself.
    const control = event.target instanceof win!.HTMLElement && !!event.target.closest("button, a, summary");
    if (event.key === " " && control) return;
    if (event.key === " " && !event.repeat) {
      holdSpace(true);
      event.preventDefault();
      return;
    }
    if (handleKey(layoutKey(event), event.metaKey || event.ctrlKey, event.shiftKey)) event.preventDefault();
  });
  root.addEventListener("keyup", (event) => {
    if (event.key === " ") holdSpace(false);
  });

  // A press anywhere else, or into an artboard (which takes focus), closes the design menu.
  const closeMenuOutside = (event: PointerEvent) => {
    const target = event.target as Node;
    if (rowMenu && !rowMenu.node.contains(target) && !rowMenu.anchor.contains(target)) closeRowMenu();
    if (rowMenu?.node.contains(target)) return;
    if (menu && !menu.contains(target) && !picker.contains(target)) closeMenu();
    if (popup && !popup.node.contains(target) && !popup.anchor.contains(target)) closePopup();
  };
  doc.addEventListener("pointerdown", closeMenuOutside, true);
  // A press on the canvas puts away a side panel that floats over it.
  viewport.addEventListener("pointerdown", () => {
    // Never while a comment is being written or read: the panel stays until the popover is done with.
    if (sideOverlays() && !popover) userSide(null);
  }, true);
  win.addEventListener("blur", closeMenu);
  // A Space held when the window loses focus never sees its keyup: the canvas would go on panning.
  const releaseSpace = () => holdSpace(false);
  win.addEventListener("blur", releaseSpace);
  // A slider dragged past its row keeps the outlines until it is let go.
  tweakList.addEventListener("mouseleave", () => {
    if (!tweakDragging) showTweak(null);
  });
  const endTweakDrag = (event: PointerEvent) => {
    if (!tweakDragging) return;
    tweakDragging = false;
    // The pointer was captured by the slider: show whichever tweak it is over now.
    const row = (doc.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)?.closest?.(".dc-tweak");
    const over = [...tweakRows.values()].find((entry) => entry.row === row);
    showTweak(over ? over.tweak.var : null);
  };
  win.addEventListener("pointerup", endTweakDrag);
  sideList.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const hits = [...sideList.querySelectorAll<HTMLElement>(".dc-item-hit")];
    const at = hits.indexOf(doc.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    hits[Math.min(hits.length - 1, Math.max(0, at + (event.key === "ArrowDown" ? 1 : -1)))]?.focus();
  });
  resolvedBox.addEventListener("change", () => {
    showResolved = resolvedBox.checked;
    refreshComments();
  });

  // Orca: UP re-fit on every resize, so opening the side panel changed the zoom. Once a design is
  // on screen, a resize keeps the zoom and the point at the centre.
  let lastSize = viewportSize();
  let fitFollows = false;
  let fitFollowsTimer: ReturnType<typeof setTimeout> | null = null;
  const resizeObserver = new win.ResizeObserver(() => {
    stopGlide();
    const size = viewportSize();
    const shown = [...boards.values()].some((board) => board.placed);
    // The first fit of a design waits for the stage's final size: while the stage is still settling (Orca lays the editor out in steps), each size fits again, with the same function the Fit button uses.
    if (shown && openFitSettling && !userMoved) {
      holdOpenFit();
      settledLayout = null;
      relayout();
    } else if (shown && fitFollows) fit();
    else if (shown && (lastSize.width > 0 || lastSize.height > 0)) {
      setView(keepCentered(view, contentBounds(), lastSize, size), true);
    } else if (!userMoved) fit();
    else positionPopover();
    lastSize = size;
    placeDock();
    syncZoomFlags();
  });
  resizeObserver.observe(viewport);

  // The agent's status dot stops pulsing while the editor is in the background.
  const syncHidden = () => {
    root.classList.toggle("dc-hidden", doc.hidden);
    if (!doc.hidden && openedPending) scheduleOpened();
    // The "sent … ago" labels may have gone stale while hidden.
    if (!doc.hidden && thread_visible()) renderSide();
  };
  /** Every minute the "sent 20 min ago" labels are redrawn while the Review tab is showing. */
  function thread_visible(): boolean {
    return !doc.hidden && sideOpen() && sideTab === "comments" && !!rounds;
  }
  agoTimer = setInterval(() => {
    if (thread_visible()) renderSide();
  }, 60_000);
  doc.addEventListener("visibilitychange", syncHidden);
  syncHidden();
  // A closing or hidden tab stops its timers, so a move or tweak still waiting for its quiet time would never be written: write them now.
  const writeWaiting = () => {
    void flushMoves();
    flushTweaks();
  };
  const hiding = () => {
    if (doc.visibilityState === "hidden") writeWaiting();
  };
  win?.addEventListener("pagehide", writeWaiting);
  doc.addEventListener("visibilitychange", hiding);

  setMode("move");
  // Focus the canvas so its shortcuts work right away; the chat keeps its own focus when shown beside it.
  if (!doc.activeElement || doc.activeElement === doc.body) root.focus({ preventScroll: true });
  // The panel starts where it belongs, without sliding there.
  side.style.transition = "none";
  setSide(sideManual && host.clientWidth >= 900 ? "comments" : null);
  void side.offsetWidth;
  side.style.transition = "";
  renderSide();
  syncLoaded();
  applyView();
  void tick();
  // Orca pushes changes (refresh); the poll is only a safety net.
  const timer = setInterval(() => void tick(), options.pollMs ?? 5000);

  /** The name on the Send button: the agent picked beside it, else the one last used, else the default agent from the settings. */
  function sendAgentName(): string {
    const defaultAgent = options.defaultAgent ?? "claude";
    const full = chosenName || agentTitle || (defaultAgent === "ask" ? t("agentFallback") : agentKindName(defaultAgent));
    return full.length > 20 ? `${full.slice(0, 19)}…` : full;
  }

  function agentName(): string {
    const full = agentTitle || t("agentFallback");
    return full.length > 20 ? `${full.slice(0, 19)}…` : full;
  }

  function renderStatus(): void {
    status.innerHTML = "";
    const name = agentName();
    const waiting = sentBatch !== null && sentBatch.slug === slug && comments.some((comment) => sentBatch!.ids.has(comment.id) && comment.status === "sent");
    // The text sits in its own span so a narrow header cuts it with an ellipsis at the end, not from the left.
    const say = (text: string) => el("span", "dc-status-text", text);
    if (agentStatus === "running" || agentStatus === "initializing") {
      status.append(el("span", "dc-dot"), say(t("agentWorkingNamed", { agent: name })));
    } else if (finished) {
      status.append(el("span", `dc-dot dc-still dc-${finished.tone}`), say(finished.text));
    } else if (waiting && !settled) {
      status.append(el("span", "dc-dot dc-still"), say(t("sentWaiting", { agent: name })));
    }
    status.title = status.textContent ? agentTitle || name : "";
  }

  function setFinished(next: { text: string; tone: "success" | "warning" } | null): void {
    if (finishedTimer) clearTimeout(finishedTimer);
    finishedTimer = null;
    finished = next;
    if (next) {
      finishedTimer = setTimeout(() => {
        finished = null;
        renderStatus();
      }, 12_000);
    }
    renderStatus();
  }

  /** Working → idle with sent comments outstanding: say how it went, and tell a hidden tab. */
  /** Idle after a send is only "finished" once it was seen working, or one of the sent comments is resolved. */
  function maybeFinished(): void {
    if (settled || agentStatus !== "idle" || !sentBatch || sentBatch.slug !== slug) return;
    const batch = sentBatch;
    if (sawWorking || comments.some((comment) => batch.ids.has(comment.id) && comment.status === "resolved")) agentFinished();
  }

  function agentFinished(): void {
    if (finishTimer) return;
    // Give the resolutions just written a moment to arrive: the next refresh, or 1.5 s.
    finishTimer = setTimeout(summarizeFinish, 1500);
  }

  function summarizeFinish(): void {
    if (finishTimer) clearTimeout(finishTimer);
    finishTimer = null;
    settled = true;
    const batch = sentBatch;
    if (!batch || batch.slug !== slug) return;
    const mine = comments.filter((comment) => batch.ids.has(comment.id));
    if (!mine.some((comment) => comment.status === "sent")) return;
    const resolved = mine.filter((comment) => comment.status === "resolved").length;
    const open = mine.length - resolved;
    const name = agentName();
    setFinished(
      resolved > 0 && open === 0
        ? { text: t("finishedAll", { agent: name, resolved: String(resolved), total: String(mine.length) }), tone: "success" }
        : resolved > 0
          ? { text: t("finishedSome", { agent: name, resolved: String(resolved), total: String(mine.length) }), tone: "warning" }
          : { text: t("finishedOpen", { agent: name, open: String(open) }), tone: "warning" },
    );
    if (doc.hidden) {
      options.notify?.(t("notifyTitle"), t("notifyBody", { agent: name, design: design?.manifest?.title ?? slug ?? "", resolved: String(resolved) }));
    }
  }

  /** The "N resolved · Review" line in the Comments header, for a while after resolutions arrive. */
  function renderReview(): void {
    reviewLine.innerHTML = "";
    if (unseen.size === 0 || Date.now() > reviewUntil) return;
    reviewLine.append(
      el("span", "", t("resolvedByAgent", { count: String(unseen.size), agent: agentName() })),
      button(t("review"), null, () => {
        showResolved = true;
        resolvedBox.checked = true;
        const first = comments.find((comment) => unseen.has(comment.id));
        unseen.clear();
        refreshComments();
        if (first) sideList.querySelector(`[data-comment="${first.id}"]`)?.scrollIntoView({ block: "nearest" });
      }, "dc-btn dc-mini"),
    );
  }

  /** Called with each loaded design: comments the agent resolved since the last load are "new". */
  function noteResolutions(before: Comment[], after: Comment[]): void {
    const was = new Map(before.map((comment) => [comment.id, comment.status]));
    let any = false;
    for (const comment of after) {
      const prev = was.get(comment.id);
      if (prev && prev !== comment.status) {
        flash.add(comment.id);
        if (comment.status === "resolved" && prev === "sent") {
          unseen.add(comment.id);
          any = true;
        }
      }
    }
    if (any) {
      reviewUntil = Date.now() + 10_000;
      if (reviewTimer) clearTimeout(reviewTimer);
      reviewTimer = setTimeout(() => {
        unseen.clear();
        renderSide();
      }, 10_100);
    }
  }

  return {
    setTheme(colors) {
      applyTheme(root, colors);
    },
    startNew() {
      openNewDesign();
    },
    refresh(slugs, listChanged) {
      if (listChanged) forceList = true;
      if (listChanged || (slug !== null && slugs.includes(slug))) void tick();
    },
    setStatePill,
    setWorkspaceStatus(status) {
      wsStatus = status;
      renderPill();
    },
    setPinColor(color) {
      pinPaint = color;
      applyPinColor();
      sendPins();
    },
    setAgentStatus(next, title) {

      agentStatus = next;
      agentTitle = title ?? "";
      const busy = (value: AgentStatus) => value === "running" || value === "initializing";
      // Only a real idle counts as finished: a vanished terminal or a failed lookup (null) does not.
      if (busy(next)) {
        if (!settled) sawWorking = true;
        setFinished(null);
      } else if (next === "idle") maybeFinished();
      renderStatus();
      renderSide();
    },
    select(next) {
      setExpecting(null);
      void selectDesign(next);
    },
    async sendUnsent(next) {
      // A design that is gone isn't shown for this.
      if (list && !list.designs.some((summary) => summary.slug === next)) return;
      setExpecting(null);
      // A design already shown is read again, so comments added a moment ago count.
      if (next === slug && design) await loadDesign();
      else await selectDesign(next);
      if (destroyed || slug !== next || pending().length === 0) return;
      await sendComments();
    },
    expectNew(known, brief) {
      setExpecting(new Set(known), brief);
      void loadList().catch(() => {});
    },
    destroy() {
      destroyed = true;
      api.onNoSnapshot = undefined;
      closeLightbox();
      if (focusTimer) clearTimeout(focusTimer);
      focusTimer = null;
      flushMoves();
      flushTweaks();
      clearInterval(timer);
      stopGlide();
      doc.removeEventListener("visibilitychange", syncHidden);
      doc.removeEventListener("visibilitychange", hiding);
      win?.removeEventListener("pagehide", writeWaiting);
      if (toastTimer) clearTimeout(toastTimer);
      if (finishedTimer) clearTimeout(finishedTimer);
      if (finishTimer) clearTimeout(finishTimer);
      if (sentFlashTimer) clearTimeout(sentFlashTimer);
      if (reviewTimer) clearTimeout(reviewTimer);
      resetNews();
      if (openedTimer) clearTimeout(openedTimer);
      if (agoTimer) clearInterval(agoTimer);
      if (expectTimer) clearTimeout(expectTimer);
      resizeObserver.disconnect();
      for (const board of boards.values()) stopStall(board);
      if (unmountTimer) clearTimeout(unmountTimer);
      if (openFitTimer) clearTimeout(openFitTimer);
      win.removeEventListener("message", onMessage);
      doc.removeEventListener("pointerdown", closeMenuOutside, true);
      win.removeEventListener("blur", closeMenu);
      win.removeEventListener("blur", releaseSpace);
      win.removeEventListener("pointerup", endTweakDrag);
      root.remove();
    },
  };
}
