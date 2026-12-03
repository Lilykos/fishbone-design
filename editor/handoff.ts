// What the home panel leaves in plugin storage for the canvas to pick up when it opens a design.

/** A "Send" in the panel stays valid this long: later it is a stale note, not a request. */
export const SEND_INTENT_MAX_AGE_MS = 30_000;

/** The slug a fresh `openIntent:<ws>` value asks to send the comments of, or null when it is stale, malformed, or not a send. */
export function sendIntentSlug(value: unknown, now: number): string | null {
  if (!value || typeof value !== "object") return null;
  const { slug, intent, at } = value as Record<string, unknown>;
  if (intent !== "send" || typeof slug !== "string" || !slug || typeof at !== "number") return null;
  return now - at >= 0 && now - at < SEND_INTENT_MAX_AGE_MS ? slug : null;
}
