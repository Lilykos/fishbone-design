// C9: comments.json and tweaks.json are optional, but one that is there and can't be read is an error
// people see (the panel row, the canvas notice), never "no comments" or the default tweak values.
// The store's readers already tell a missing file (fine) from a broken one (they throw); this asks them.
import { COMMENTS_FILE } from "../shared/design";
import { TWEAKS_FILE } from "../shared/tweaks";
import type { DesignSummary, StorageError } from "../shared/views";
import * as store from "./store";

function described(slug: string, file: string): (error: unknown) => string {
  return (error) => {
    const message = error instanceof Error ? error.message : String(error);
    return message.includes(file) ? message : `${slug}/${file}: ${message}`;
  };
}

/** Why each of the design's comments.json and tweaks.json can't be read; null for one that reads (or is not there). */
export async function storageErrors(root: string, slug: string): Promise<{ comments: string | null; tweaks: string | null }> {
  const [comments, tweaks] = await Promise.all([
    store.readComments(root, slug).then(() => null, described(slug, COMMENTS_FILE)),
    store.readTweakValues(root, slug).then(() => null, described(slug, TWEAKS_FILE)),
  ]);
  return { comments, tweaks };
}

/** The file a summary names as unreadable: comments.json first, as it hides the most. */
export function firstStorageError(errors: { comments: string | null; tweaks: string | null }): StorageError | null {
  if (errors.comments) return { file: "comments.json", detail: errors.comments };
  if (errors.tweaks) return { file: "tweaks.json", detail: errors.tweaks };
  return null;
}

/** store.summarize, plus the design's unreadable storage file, if any: its count of open comments is not to be trusted then. */
export async function summarizeChecked(root: string, slug: string): Promise<DesignSummary> {
  const [summary, errors] = await Promise.all([store.summarize(root, slug), storageErrors(root, slug)]);
  return { ...summary, storageError: firstStorageError(errors) };
}
