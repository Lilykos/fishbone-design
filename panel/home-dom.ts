// Small DOM helpers the panel's modules share: element builder, icons, relative times, text with a node inside.
import { t } from "../editor/i18n";

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Lucide icon paths (ISC), drawn at 24×24 in the current text colour. */
const PATHS = {
  gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"/>',
  send: '<path d="M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11zM21.854 2.147l-10.94 10.939"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<path d="M21 21l-4.34-4.34M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0z"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  back: '<path d="m15 18-6-6 6-6"/>',
  warn: '<path d="M8 2.5 14 13H2z"/><path d="M8 6.5v3M8 11.2v.1"/>',
} as const;
export type IconName = keyof typeof PATHS;

/** The markup of an icon; `size` is in px. Icons are decoration: they are hidden from assistive tech. */
export function icon(name: IconName, size = 14): string {
  const viewBox = name === "warn" ? "0 0 16 16" : "0 0 24 24";
  return `<svg class="ic" width="${size}" height="${size}" viewBox="${viewBox}" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`;
}

/** The ring that turns while the agent draws. Reduced motion holds it still. */
export const SPINNER = '<svg class="spin" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-opacity=".25" stroke-width="2"/><path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

/** The agent's mark: Claude's in its own colour, every other agent's in the text colour. */
export function agentMark(agent: string | null | undefined): string {
  const colour = agent === "claude" ? "#d97757" : "currentColor";
  return `<svg class="agentmark" width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g stroke="${colour}" stroke-width="2.6" stroke-linecap="round"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4"/></g></svg>`;
}

/** "agent" → "Agent", "opencode" → "OpenCode". */
export const agentLabel = (agent: string): string => (agent === "opencode" ? "OpenCode" : agent.charAt(0).toUpperCase() + agent.slice(1));

/** `_one` or `_other` of a counted string. */
export const counted = (base: string, count: number, values: Record<string, string> = {}): string => t(`${base}_${count === 1 ? "one" : "other"}`, { count: String(count), ...values });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "12 min ago", "2 h ago", "Yesterday", "3 days ago", then the date. */
export function ago(ms: number, now = Date.now()): string {
  const gap = Math.max(0, now - ms);
  if (gap < MINUTE) return t("justNow");
  if (gap < HOUR) return t("timeMinutes", { count: String(Math.round(gap / MINUTE)) });
  if (gap < DAY) return t("timeHours", { count: String(Math.floor(gap / HOUR)) });
  const days = Math.floor(gap / DAY);
  if (days === 1) return t("timeYesterday");
  if (days < 7) return t("timeDays", { count: String(days) });
  const then = new Date(ms);
  const sameYear = then.getFullYear() === new Date(now).getFullYear();
  return new Intl.DateTimeFormat("en", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(then);
}

/** How long an agent has been at it: "just started", "1 min", "12 min". */
export function elapsed(since: number | null, now = Date.now()): string {
  const minutes = since === null ? 0 : Math.floor(Math.max(0, now - since) / MINUTE);
  return minutes < 1 ? t("elapsedNow") : t("elapsedMinutes", { count: String(minutes) });
}

export function fileToBase64(file: Blob): Promise<string> {
  return file.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return btoa(binary);
  });
}
