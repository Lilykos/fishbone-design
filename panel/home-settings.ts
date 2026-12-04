// The settings menu under the gear: the common choices one click away, reading and writing fishbone Design's settings
// (the same ones Orca shows under Settings › Plugins › fishbone Design). Keyboard: arrows move, Enter chooses, Escape closes.
import { DEFAULT_AGENTS, PIN_CHOICES, PIN_CHOICE_NAMES, type DefaultAgent, type PinChoice, type Settings, type SettingKey } from "../shared/settings";
import { START_KINDS, KIND_LABEL_KEY, type StartKind } from "../shared/kinds";
import { t } from "../editor/i18n";
import { agentLabel, agentMark, el, icon } from "./home-dom";

export interface SettingsMenu {
  /** The menu and its backdrop, to place in the panel. */
  node: HTMLElement;
  open(): void;
  close(): void;
  toggle(): void;
  isOpen(): boolean;
  /** The settings changed (here or in Orca Settings): repaint what is showing. */
  sync(): void;
}

export interface SettingsMenuDeps {
  settings(): Settings;
  change<K extends SettingKey>(key: K, value: Settings[K]): void;
  /** The gear: the menu opens under it and focus returns to it. */
  anchor: HTMLElement;
}

const agentName = (value: DefaultAgent): string => (value === "ask" ? t("agentAsk") : agentLabel(value));
const kindName = (kind: StartKind): string => t(KIND_LABEL_KEY[kind]);

export function createSettingsMenu(deps: SettingsMenuDeps): SettingsMenu {
  const node = el("div");
  node.hidden = true;
  const dim = el("div", "dim");
  const menu = el("div", "menu");
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", t("panelSettings"));
  node.append(dim, menu);
  let expanded: "defaultAgent" | "startKind" | null = null;

  const targets = (): HTMLElement[] => [...menu.querySelectorAll<HTMLElement>("[role^='menuitem']")];
  const heading = (text: string): HTMLElement => el("h3", "", text);
  const separator = (): HTMLElement => el("div", "msep");
  const item = (role: string, label: string, checked: boolean | null, onClick: () => void, className = "mi"): HTMLButtonElement => {
    const button = el("button", className);
    button.type = "button";
    button.setAttribute("role", role);
    if (checked !== null) button.setAttribute("aria-checked", String(checked));
    button.tabIndex = -1;
    const mark = el("span", "ck");
    if (checked) mark.innerHTML = icon("check");
    button.append(mark, label);
    button.addEventListener("click", onClick);
    return button;
  };
  const check = (key: "openCanvasOnCreate" | "showRequestBeforeSending" | "notifyWhenFinished" | "notifyWhenNeedsAnswer" | "showOtherWorkspaces", label: string): HTMLElement =>
    item("menuitemcheckbox", label, deps.settings()[key], () => deps.change(key, !deps.settings()[key]));

  /** A row that shows its value and opens its choices in place. */
  function choice<K extends "defaultAgent" | "startKind">(key: K, label: string, value: string, options: { value: Settings[K]; label: string }[], lead?: string): HTMLElement[] {
    const row = item("menuitem", label, null, () => {
      expanded = expanded === key ? null : key;
      paint();
    });
    row.setAttribute("aria-haspopup", "menu");
    row.setAttribute("aria-expanded", String(expanded === key));
    if (lead) row.firstElementChild!.innerHTML = lead;
    const right = el("span", "r", value);
    right.insertAdjacentHTML("beforeend", icon("chevronRight", 12));
    row.append(right);
    const out: HTMLElement[] = [row];
    if (expanded === key) {
      for (const option of options) {
        const current = deps.settings()[key] === option.value;
        out.push(item("menuitemradio", option.label, current, () => deps.change(key, option.value), "mi opt"));
      }
    }
    return out;
  }

  function swatches(): HTMLElement {
    const row = el("div", "swatchrow");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", t("setPinColour"));
    row.append(t("setPinColour"));
    const group = el("div", "swatches");
    for (const name of PIN_CHOICE_NAMES) {
      const swatch = el("button", "sw");
      swatch.type = "button";
      swatch.tabIndex = -1;
      swatch.setAttribute("role", "menuitemradio");
      swatch.setAttribute("aria-checked", String(deps.settings().pinColor === name));
      swatch.setAttribute("aria-label", t(`pin_${name}`));
      swatch.title = t(`pin_${name}`);
      swatch.style.background = PIN_CHOICES[name as PinChoice];
      swatch.addEventListener("click", () => deps.change("pinColor", name));
      group.append(swatch);
    }
    row.append(group);
    return row;
  }

  /** Builds the menu again from the settings. Focus stays on the row at the same place. */
  function paint(): void {
    const now = deps.settings();
    const before = targets().indexOf(document.activeElement as HTMLElement);
    const agent = now.defaultAgent === "ask" ? null : now.defaultAgent;
    menu.replaceChildren(
      heading(t("setNewDesigns")),
      ...choice("defaultAgent", t("setDrawnBy"), agentName(now.defaultAgent), DEFAULT_AGENTS.map((value) => ({ value, label: agentName(value) })), agentMark(agent)),
      ...choice("startKind", t("setStartAs"), kindName(now.startKind), START_KINDS.map((value) => ({ value, label: kindName(value) }))),
      check("openCanvasOnCreate", t("setOpenCanvas")),
      separator(),
      heading(t("setReview")),
      check("showRequestBeforeSending", t("setShowRequest")),
      swatches(),
      separator(),
      heading(t("setNotify", { agent: agent ? agentLabel(agent) : t("agentFallback") })),
      check("notifyWhenFinished", t("setNotifyFinished")),
      check("notifyWhenNeedsAnswer", t("setNotifyAnswer")),
      separator(),
      heading(t("setThisList")),
      check("showOtherWorkspaces", t("setShowOthers")),
      item("menuitemcheckbox", t("setShowGrid"), now.designsList === "grid", () => deps.change("designsList", now.designsList === "grid" ? "list" : "grid")),
      separator(),
      el("div", "mfoot", t("setAlsoInOrca")),
    );
    if (before >= 0) targets()[Math.min(before, targets().length - 1)]?.focus();
  }

  /** Focus goes into the menu however it was opened. After a mouse click the frame itself may not have focus yet. */
  function focusFirst(): void {
    window.focus();
    targets()[0]?.focus();
  }
  function open(): void {
    paint();
    node.hidden = false;
    deps.anchor.setAttribute("aria-expanded", "true");
    document.addEventListener("keydown", onKey);
    focusFirst();
    // The click that opened it can still be settling: look again once it has.
    requestAnimationFrame(() => {
      if (!node.hidden && !menu.contains(document.activeElement)) focusFirst();
    });
  }
  function close(returnFocus = true): void {
    if (node.hidden) return;
    node.hidden = true;
    expanded = null;
    document.removeEventListener("keydown", onKey);
    deps.anchor.setAttribute("aria-expanded", "false");
    if (returnFocus) deps.anchor.focus();
  }

  // On the document while it is open, so the keys work wherever focus is in the frame, not only on a row.
  function onKey(event: KeyboardEvent): void {
    const list = targets();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const go = (next: number) => {
      event.preventDefault();
      list[(next + list.length) % list.length]?.focus();
    };
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "ArrowDown" || event.key === "ArrowRight") go(at + 1);
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") go(at < 0 ? list.length - 1 : at - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(list.length - 1);
    else if (event.key === "Tab") close(false);
  }
  dim.addEventListener("click", () => close());

  return {
    node,
    open,
    close: () => close(),
    toggle: () => (node.hidden ? open() : close()),
    isOpen: () => !node.hidden,
    sync() {
      if (!node.hidden) paint();
    },
  };
}
