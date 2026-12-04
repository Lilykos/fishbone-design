// fishbone Design's settings: declared in orca-plugin.json (`contributes.settings`, which Orca shows under
// Settings › Plugins › fishbone Design) and read the same way from the worker, the panel and the editor.
// The defaults here and the manifest's must agree; shared/settings.test.ts checks it.
import { DEFAULT_KIND, START_KINDS, type StartKind } from "./kinds";

export const SETTING_KEYS = [
  "defaultAgent",
  "startKind",
  "openCanvasOnCreate",
  "designsList",
  "showOtherWorkspaces",
  "pinColor",
  "showRequestBeforeSending",
  "notifyWhenFinished",
  "notifyWhenNeedsAnswer",
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

export const DEFAULT_AGENTS = ["claude", "codex", "ask"] as const;
export type DefaultAgent = (typeof DEFAULT_AGENTS)[number];
export const DESIGN_LISTS = ["grid", "list"] as const;
export type DesignList = (typeof DESIGN_LISTS)[number];

/**
 * The colours an unsent comment's pin can have, by the name the setting stores. Every one is at least
 * 4.5:1 against the white number on the pin. Terracotta is the colour the pins always had.
 */
export const PIN_CHOICES = {
  terracotta: "#c2512f",
  magenta: "#b8327a",
  violet: "#7c4dd6",
  teal: "#0e7c86",
} as const;
export type PinChoice = keyof typeof PIN_CHOICES;
export const PIN_CHOICE_NAMES = Object.keys(PIN_CHOICES) as PinChoice[];

export interface Settings {
  /** Which agent a new design starts with when none is running: Claude, Codex, or ask each time. */
  defaultAgent: DefaultAgent;
  /** How finished a new design should be: the kind the "Start new designs as" control begins on. */
  startKind: StartKind;
  /** Open the canvas as soon as a design is started. */
  openCanvasOnCreate: boolean;
  /** The panel's designs list: cards or rows. */
  designsList: DesignList;
  /** List the designs of the workspaces other than the chosen one. */
  showOtherWorkspaces: boolean;
  /** The colour of the pins of comments that are not sent yet. */
  pinColor: PinChoice;
  /** Show the exact request, and who gets it, before it goes to an agent. */
  showRequestBeforeSending: boolean;
  /** A desktop notification when the agent finishes work the person can review. */
  notifyWhenFinished: boolean;
  /** A desktop notification when the agent is waiting for an answer. */
  notifyWhenNeedsAnswer: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  defaultAgent: "claude",
  startKind: DEFAULT_KIND,
  openCanvasOnCreate: true,
  designsList: "list",
  showOtherWorkspaces: true,
  pinColor: "terracotta",
  showRequestBeforeSending: true,
  notifyWhenFinished: true,
  notifyWhenNeedsAnswer: true,
};

const oneOf = <T extends string>(allowed: readonly T[], value: unknown, fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
const flag = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);

/** Turns what `settings.get` answers into settings: a missing or invalid value reads as its default. */
export function normalizeSettings(raw: unknown): Settings {
  const given = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  return {
    defaultAgent: oneOf(DEFAULT_AGENTS, given.defaultAgent, d.defaultAgent),
    startKind: oneOf(START_KINDS, given.startKind, d.startKind),
    openCanvasOnCreate: flag(given.openCanvasOnCreate, d.openCanvasOnCreate),
    designsList: oneOf(DESIGN_LISTS, given.designsList, d.designsList),
    showOtherWorkspaces: flag(given.showOtherWorkspaces, d.showOtherWorkspaces),
    pinColor: oneOf(PIN_CHOICE_NAMES, given.pinColor, d.pinColor),
    showRequestBeforeSending: flag(given.showRequestBeforeSending, d.showRequestBeforeSending),
    notifyWhenFinished: flag(given.notifyWhenFinished, d.notifyWhenFinished),
    notifyWhenNeedsAnswer: flag(given.notifyWhenNeedsAnswer, d.notifyWhenNeedsAnswer),
  };
}

/** The part of `orca` (the worker's, a panel's or an editor's) the helpers below use. */
export interface SettingsSource {
  settings?: { get(): Promise<Record<string, unknown>>; set(key: string, value: never): Promise<void> } | null;
}

/** Every setting, with defaults for what is unset. Never throws: with no settings API the defaults stand. */
export async function readSettings(source: SettingsSource | null | undefined): Promise<Settings> {
  try {
    return normalizeSettings(await source?.settings?.get());
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Changes one setting (the panel's grid/list toggle, say). A failed write is ignored: the setting just stays as it was. */
export async function writeSetting<K extends SettingKey>(source: SettingsSource | null | undefined, key: K, value: Settings[K]): Promise<void> {
  try {
    await source?.settings?.set(key, value as never);
  } catch {
    // Settings are optional: the choice just isn't remembered.
  }
}

/** The pin colour (as a CSS colour) the setting names. */
export const pinColor = (choice: PinChoice): string => PIN_CHOICES[choice];
