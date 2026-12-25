// What a design's snapshots look like to the editor: each one is the design's pages as they were just before a request
// asked the agent to change them (worker/snapshots.ts keeps them in <slug>/.snapshots/).
import { z } from "../vendor/zod.js";

/** The request kinds that ask an agent to change a design; a snapshot is taken before each. */
export const SNAPSHOT_KINDS: ReadonlySet<string> = new Set(["comments", "tweaks", "apply-tweaks", "fix", "variants"]);

/** What a snapshot's meta.json says. Every field but `at` is optional, so a file from another version still reads. */
export const snapshotMetaSchema = z.object({
  version: z.literal(1).optional(),
  /** When the snapshot was taken, in ms since the epoch. */
  at: z.number(),
  /** The request kind it came before. */
  kind: z.string().max(40).optional(),
  /** "Before 2 comments"; the editor shows it as it is. */
  label: z.string().max(200).optional(),
  /** The request files (in <slug>/.requests/) it is the "before" of: more than one when nothing changed in between. */
  requests: z.array(z.string().max(120)).max(50).optional(),
  /** Files the pages use that were too large to keep (T18); restoring leaves them as they are now. Paths inside the design folder. */
  skipped: z.array(z.string().max(300)).max(50).optional(),
});
export type SnapshotMeta = z.infer<typeof snapshotMetaSchema>;

/** One snapshot as dc.snapshots lists it, newest first. */
export interface SnapshotInfo {
  /** Its folder's name under .snapshots/; the only way to name it. */
  id: string;
  at: number;
  kind: string;
  label: string;
  requests: string[];
  /** How many pages it holds. */
  pages: number;
  /** Files its pages use that were too large to keep, so a restore does not bring them back; absent when none. */
  skipped?: string[];
  /** The ids of the artboards its design.json lists, so a Restore can say which artboards added since leave the canvas; absent from an older worker. */
  artboards?: string[];
}

/** What the person is told when a request went out without a snapshot of the pages as they were. */
export const SNAPSHOT_FAILED = "snapshot_failed";
