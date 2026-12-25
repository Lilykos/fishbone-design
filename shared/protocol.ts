// The editor/panel ↔ worker contract. Frames may import only shared code, so constants both
// sides need live here.

/** Largest piece of text one request answer carries; Orca refuses answers over 1 MiB, and 4 bytes per character keeps 256 Ki characters under it. */
export const CHUNK = 262_144;

import type { Anchor, Comment, CommentStatus, MoveStyle, TextTarget } from "./design";
import type { TweakValues } from "./tweaks";
import type { CommentRounds, DesignState, WorkspaceStatus } from "./inbox";
import type { ArtboardView, DesignList, DesignView, StorageError } from "./views";
import type { Manifest } from "./design";
import type { SnapshotInfo } from "./snapshots";

export type {
  AgentState,
  AgentSummary,
  ArtboardProgressState,
  DrawingBoard,
  Banner,
  BannerKind,
  BannerTone,
  CommentRound,
  CommentRounds,
  DesignState,
  DesignStateName,
  DrawingProgress,
  WorkspaceStatus,
} from "./inbox";

/** Every request names the Orca workspace it acts on. */
export interface WsInput {
  ws: string;
}
export interface DesignInput extends WsInput {
  slug: string;
}
export interface ChunkOut {
  /** The snapshot every piece of one read comes from: later pieces ask for it by name (re-review C6). */
  transfer: string;
  chunk: string;
  offset: number;
  total: number;
  done: boolean;
}
export interface ImportResult {
  slug: string;
  title: string;
  kept: string[];
  /** How many comment images the zip held that were not images of an allowed type or size, and were left out. */
  droppedImages?: number;
}

export type LaunchChoice = { agent?: string; nativePicker?: boolean };
export type LaunchResult =
  | { cancelled: true }
  | { cancelled?: false; terminalId: string; request: string; agent: string; snapshotFailed?: true };

declare module "orca" {
  interface PluginRequests {
    /** Which workspace holds the canvas entry with this text (by its id, else exact text). */
    "dc.locate": { input: { text: string }; output: { ws: string | null; candidates?: string[] } };
    "dc.context": { input: WsInput; output: { root: string | null; initialized: boolean } };
    "dc.init": { input: WsInput; output: { created: boolean } };
    "dc.list": { input: WsInput; output: DesignList };
    "dc.design": { input: DesignInput; output: DesignView };
    "dc.artboard": {
      input: DesignInput & { artboardId: string; offset: number; transfer?: string };
      output: ChunkOut & { version: string; source: string; error: string | null };
    };
    /**
     * `uploads` are images sent in parts first (dc.image.begin and dc.image.part, answering an upload id); the worker checks each,
     * names the file under .comments/ and lists it on the comment. `removeImages` are file names the comment has.
     */
    "dc.comment.add": { input: DesignInput & { body: string; anchor: Anchor; uploads?: string[] }; output: { comment: Comment } };
    "dc.comment.update": {
      input: DesignInput & { id: string; body?: string; status?: CommentStatus; uploads?: string[]; removeImages?: string[] };
      output: { comment: Comment };
    };
    /** One of a comment's images in pieces of base64, with its type, to show as a blob: or data: image. */
    "dc.comment.image": { input: DesignInput & { image: string; offset: number; transfer?: string }; output: ChunkOut & { type: string } };
    /** A resolved comment goes back to not sent, with an optional reply to the agent's note. */
    "dc.comment.reopen": { input: DesignInput & { id: string; reply?: string }; output: { comment: Comment } };
    "dc.comment.delete": { input: DesignInput & { id: string }; output: Record<string, never> };
    "dc.comment.markSent": { input: DesignInput & { ids: string[] }; output: Record<string, never> };
    "dc.moveElement": {
      input: DesignInput & { artboardId: string; dcId: string; style: MoveStyle; expected: string };
      output: { source: string; version: string };
    };
    "dc.editText": {
      input: DesignInput & { artboardId: string; target: TextTarget; before: string; after: string; expected: string };
      output: { source: string; version: string };
    };
    "dc.moveArtboard": {
      input: DesignInput & { artboardId: string; position: { x: number; y: number } | null };
      output: Record<string, never>;
    };
    "dc.resizeArtboard": { input: DesignInput & { artboardId: string; width: number }; output: Record<string, never> };
    /** Keeps one artboard of a group: the others go to the design's .trash/<undoId>/ with their comments, and `undoId` brings them back. Refused while an agent works on the design. */
    "dc.keepArtboard": { input: DesignInput & { artboardId: string }; output: { undoId: string; removedArtboards: number; removedComments: number } };
    "dc.undoKeep": { input: DesignInput & { undoId: string }; output: { restoredArtboards: number } };
    "dc.saveTweaks": {
      input: DesignInput & { values: TweakValues };
      output: { values: TweakValues; versions: Record<string, string> };
    };
    "dc.rename": { input: DesignInput & { title: string }; output: { title: string } };
    "dc.trash": { input: DesignInput; output: { trashedTo: string } };
    "dc.export": { input: DesignInput & { offset: number; transfer?: string }; output: ChunkOut & { fileName: string } };
    /** The design as one HTML file, in pieces like the zip. */
    "dc.exportHtml": { input: DesignInput & { offset: number; transfer?: string }; output: ChunkOut & { fileName: string } };
    "dc.import.begin": { input: WsInput; output: { id: string } };
    "dc.import.part": { input: WsInput & { id: string; part: string }; output: Record<string, never> };
    "dc.import.commit": { input: WsInput & { id: string }; output: ImportResult };
    "dc.watch": { input: WsInput; output: Record<string, never> };
    /**
     * A picture arrives like a zip import: begin, parts of base64, commit. The worker checks the size and that the bytes are
     * a PNG, JPEG, WebP or GIF, names the file itself (design/.briefs/<image>) and answers that name. Unused ones are swept.
     */
    "dc.image.begin": { input: WsInput; output: { id: string } };
    "dc.image.part": { input: WsInput & { id: string; part: string }; output: Record<string, never> };
    "dc.image.commit": { input: WsInput & { id: string }; output: { image: string; bytes: number } };
    /** Removes a stored image that no request used yet (a start that failed or was cancelled). */
    "dc.image.discard": { input: WsInput & { image: string }; output: Record<string, never> };
  }
  interface PluginPanelEvents {
    /** Files under design/ changed: which designs, and whether the list of designs may have. */
    "dc.changed": { ws: string; slugs: string[]; list: boolean };
  }
}

/** An agent in a workspace, as Orca's agents.list reports it. */
export interface AgentRow {
  terminalId: string | null;
  title: string | null;
  agent: string | null;
  state: string;
  sessionId: string | null;
  /** When the agent entered `state`, in ms since the epoch, as Orca reports it. */
  stateStartedAt?: number | null;
}

/** A design as it was in a snapshot (see worker/snapshots.ts): its pages are read one by one with dc.snapshot.artboard. */
export interface SnapshotView {
  id: string;
  at: number;
  label: string;
  manifest: Manifest;
  artboards: ArtboardView[];
  tweakValues: TweakValues;
  /**
   * Artboards whose own text may equal the page now but which use a kept file (a stylesheet, a script, an image) that differs
   * from now; `source` keeps meaning the page's text alone. Absent in a snapshot of pages only.
   */
  filesDiffer?: string[];
}

declare module "orca" {
  interface PluginRequests {
    /** The pages kept before each request that asked the agent to change the design, newest first. */
    "dc.snapshots": { input: DesignInput; output: { snapshots: SnapshotInfo[] } };
    /** One snapshot's manifest and pages (without their HTML), to compare with the design now. */
    "dc.snapshot.design": { input: DesignInput & { snapshot: string }; output: SnapshotView };
    /** A snapshot's page in pieces, inlined and checked as dc.artboard does. */
    "dc.snapshot.artboard": {
      input: DesignInput & { snapshot: string; artboardId: string; offset: number; transfer?: string };
      output: ChunkOut & { version: string; source: string; error: string | null };
    };
    /**
     * Puts a snapshot's manifest, pages and tweak files back, after keeping the current ones as "Before restoring". Comments stay.
     * Refused while an agent is working on the design (code `conflict`).
     */
    "dc.snapshot.restore": { input: DesignInput & { snapshot: string }; output: { restored: number; before: string } };
  }
}

export type RequestKind = "comments" | "tweaks" | "apply-tweaks" | "fix" | "new" | "variants" | "build";

declare module "orca" {
  interface PluginRequests {
    /** Stops the turn of the agent drawing in this workspace (Orca's interrupt, or else Escape; see worker/stop.ts); its session stays. Refused unless this plugin opened its terminal. */
    "dc.stop": { input: WsInput; output: { stopped: boolean; /** The agent's workspace could not be brought to the front: the person has to open it. `workspace` is its name when known. */ blocked?: boolean; workspace?: string | null } };
    "dc.agents": { input: WsInput & { slug?: string }; output: { rows: AgentRow[]; preferred: string | null; workspaceName?: string | null; nativePicker?: boolean } };
    /** Opens the design's design.json in an editor tab of Orca. */
    "dc.openManifest": { input: DesignInput; output: Record<string, never> };
    "dc.send": {
      /** `image`: the stored screenshot the text names (a new design's), kept once the request is delivered, removed if it is not. */
      input: WsInput & { slug?: string; kind: RequestKind; text: string; terminalId?: string; image?: string };
      /** `snapshotFailed`: the request went out, but the pages as they were could not be kept (History has nothing to go back to for it). */
      output: { terminalId: string; request: string; snapshotFailed?: true };
    };
    "dc.launch": {
      input: DesignInput & LaunchChoice & { kind: RequestKind; text: string };
      output: LaunchResult;
    };
    "dc.start": {
      /** `brief` may be empty when there is a screenshot or an address; `image` is a stored image's name, `url` an http(s) address. */
      input: WsInput & LaunchChoice & { brief: string; kind?: string; image?: string; url?: string };
      output: LaunchResult;
    };
  }
}

declare module "orca" {
  interface PluginRequests {
    /** Cheap: a hash of the design's files' sizes and times, equal to DesignView.version. */
    "dc.version": { input: DesignInput; output: { version: string } };
  }
}

export interface HomeDesign {
  ws: string;
  workspaceName: string;
  project: string | null;
  slug: string;
  title: string;
  kind: string | null;
  artboards: number;
  openComments: number;
  updatedAt: number;
  /** Why the design can't be read (its manifest is broken), else null. */
  error: string | null;
  /** Its comments.json or tweaks.json is there but can't be read (C9): `openComments` is not to be trusted then. */
  storageError?: StorageError | null;
  /** Needs you / working / all, and why; the panel's sections and the canvas's Changed tags come from it. */
  state: DesignState;
}
export interface HomeWorkspace {
  ws: string;
  name: string;
  project: string | null;
  /** The workspace's agent, drawing progress, counts and banner sentence. */
  status: WorkspaceStatus;
  /** A canvas under an older name (design/, orcanvas/) whose designs aren't listed because fishbone-design/ is used. */
  olderCanvas?: { folder: string; designs: number } | null;
  /** The older canvas folder in use, which the last explicit open kept instead of renaming, and why. */
  keptCanvas?: { folder: string; reason: KeptReason } | null;
  /** On another host (SSH, runtime): its designs are not read here and file work on it is refused, so the panel says it is not supported yet. */
  remote?: boolean;
}

/** Why an explicit open left a canvas under an older name where it is (worker/paths.ts migrateCanvas). */
export type KeptReason =
  | "workspace-is-canvas"
  | "name-taken"
  | "not-only-canvas"
  | "rename-failed"
  /** An agent that may write to it is in the middle of a turn. */
  | "agent-working"
  /** A request sent from it is not finished: comments sent and not resolved, or a brief awaiting its design. */
  | "request-outstanding"
  /** Another Orca workspace is opened at it, or inside it. */
  | "open-elsewhere"
  /** Orca could not say whether an agent uses it. */
  | "use-unknown";

declare module "orca" {
  interface PluginRequests {
    /** `worker` names the worker run that answered: a different one later means the worker restarted. */
    "dc.home": { input: Record<string, never>; output: { designs: HomeDesign[]; workspaces: HomeWorkspace[]; worker?: string } };
    /** Which worker run is answering; the open panel asks now and then and reloads when it changes. */
    "dc.ping": { input: Record<string, never>; output: { worker: string } };
    /** The focused workspace's id as `workspace.list` names it; null when it cannot be told apart. */
    "dc.focused": { input: Record<string, never>; output: { ws: string | null } };
    "dc.cover": { input: DesignInput & { offset: number; transfer?: string }; output: ChunkOut & { width: number; height: number | null; error: string | null; version: string } };
    "dc.open": { input: DesignInput; output: Record<string, never> };
    "dc.openCanvas": { input: WsInput; output: Record<string, never> };
  }
}

declare module "orca" {
  interface PluginRequests {
    /**
     * One workspace's agent state, the design being drawn, counts and banner. The same object
     * `dc.status` events push, for a first paint or a catch-up.
     */
    "dc.status": { input: WsInput; output: WorkspaceStatus };
    /**
     * The canvas calls this when it opens a design. The worker stores "opened now" (so the design leaves
     * Needs you) and answers the design's state as it was just before, so the canvas can tag the artboards
     * that changed (`reasons.changedArtboards`) and the comments resolved since (`reasons.resolved`).
     * It may call it again when the person looks at the design after the agent changed it.
     */
    "dc.opened": { input: DesignInput; output: DesignState };
    /**
     * A design's state without recording anything. `since` (ms since the epoch) replaces the stored
     * last-opened time as the cut-off: the canvas passes the `lastOpenedAt` that dc.opened returned, to keep
     * the Changed tags up to date while the design stays open.
     */
    "dc.designState": { input: DesignInput & { since?: number }; output: DesignState };
    /**
     * A design's comments as a thread: the ones not sent yet, then each round (a batch sent together,
     * grouped by the times of the requests in design/<slug>/.requests/), oldest first. A resolved comment
     * carries the agent's note in `resolution`.
     */
    "dc.rounds": { input: DesignInput; output: CommentRounds };
  }
  interface PluginPanelEvents {
    /**
     * A workspace's agent state, drawing progress, counts or banner changed (an agent event, or files under
     * design/ while the agent works). Posted only when something differs from the last one sent.
     */
    "dc.status": { ws: string; status: WorkspaceStatus };
    /** A design's state changed without its files changing: the person opened it. */
    "dc.state": { ws: string; slug: string; state: DesignState };
    /** Orca's list of workspaces changed (a project added, a workspace opened or removed): an open panel lists them again and follows Orca. */
    "dc.workspaces": Record<string, never>;
    /** The worker has just started (a restart, an update): an open panel's data is from the run before. */
    "dc.ready": { worker: string };
  }
}
