// The panel's cards: the Needs you callout and the Designs card (with the other workspaces' designs behind one row).
// Rows are reused from one render to the next (so a live thumbnail is not rebuilt), keyed by design and kind.
import type { DrawingProgress, HomeDesign, HomeWorkspace } from "../shared/protocol";
import type { DesignList } from "../shared/settings";
import { describeDesignError, describeFailure } from "../editor/errors";
import { t } from "../editor/i18n";
import { KIND_LABEL_KEY, START_KINDS, type StartKind } from "../shared/kinds";
import { workspaceLabel } from "../shared/workspace-label";
import { ago, counted, el, icon, short } from "./home-dom";
import { needsLine, sentence, stateOfRow, storageLine, type RowMark, type StatePill } from "./home-lines";
import { needsReview } from "./home-headline";
import { workingMark } from "./home-banner";
import { dropThumb, makeThumb, unreadableLine, updateThumb, watchSize } from "./home-thumbs";

/** All designs and the other workspaces show this many until "Show all" (or a filter) reaches the rest. */
export const SHOWN = 12;
/** A list this long gets a filter, as its first row. */
export const FILTER_FROM = 8;

export interface ListView {
  designs: readonly HomeDesign[];
  workspaces: readonly HomeWorkspace[];
  /** The workspace the picker shows; null while none is chosen, when every design counts as its own. */
  chosen: string | null;
  /** The design the chosen workspace's agent is drawing. */
  drawing: DrawingProgress | null;
  layout: DesignList;
  showOthers: boolean;
  othersOpen: boolean;
  filter: string;
  showAll: boolean;
  /** The reviews were put off with Later: Needs you leaves them out until something changes. */
  later: boolean;
}

export interface ListActions {
  open(design: HomeDesign): Promise<void>;
  send(design: HomeDesign): Promise<void>;
  later(): void;
  toggleOthers(): void;
  filterChanged(text: string): void;
  showAll(): void;
}

type Kind = "item" | "mini" | "tile";
interface Row {
  root: HTMLElement;
  open: HTMLButtonElement;
  mark: HTMLElement;
  thumb: HTMLElement;
  tx: HTMLElement;
  title: HTMLElement;
  /** The age, at the end of the title line. */
  when: HTMLElement;
  /** Line 2. */
  line: HTMLElement;
  acts: HTMLElement;
  actsKey: string;
  note: HTMLElement;
  design: HomeDesign;
}

export interface List {
  node: HTMLElement;
  render(view: ListView): void;
  /** Whether the chosen workspace has designs (the panel shows the first-run screen when it has none). */
  isEmpty(view: ListView): boolean;
}

const idOf = (design: HomeDesign): string => `${design.ws}/${design.slug}`;
const inWorkspace = (view: ListView) => (design: HomeDesign) => !view.chosen || design.ws === view.chosen;

const MARKS: Record<RowMark, () => string> = {
  rest: () => '<i class="rest"></i>',
  review: () => icon("msgDot", 14).replace('class="ic"', 'class="ic b warning"'),
  unsent: () => icon("send", 14).replace('class="ic"', 'class="ic b warning"'),
  working: workingMark,
  error: () => icon("octagon", 14).replace('class="ic"', 'class="ic b danger"'),
};

/** "4 artboards · High fidelity": what a design is, when no state is speaking. */
const kindName = (design: HomeDesign): string | null => ((START_KINDS as readonly string[]).includes(design.kind ?? "") ? t(KIND_LABEL_KEY[design.kind as StartKind]) : null);

export function createList(actions: ListActions, deps: { newButton: HTMLElement }): List {
  const node = el("div", "sections");
  const rows = new Map<string, Row>();
  // One box per other workspace, kept from render to render like the rows in it.
  const groupNodes = new Map<string, { box: HTMLElement; heading: HTMLElement; list: HTMLElement }>();
  let seen: Set<string> | null = null;

  /** A card: its title row (icon, title, count, one control pushed right) and a body. */
  function card(title: string, iconHtml: string, className: string): { box: HTMLElement; head: HTMLElement; count: HTMLElement; body: HTMLElement } {
    const box = el("section", `card ${className}`);
    box.setAttribute("aria-label", title);
    const head = el("div", "st");
    head.insertAdjacentHTML("afterbegin", iconHtml);
    const count = el("span", "count num");
    head.append(el("h2", "", title), count);
    const body = el("div");
    box.append(head, body);
    return { box, head, count, body };
  }

  const needs = card(t("panelNeedsYou"), icon("msgDot", 14), "callout tone warning");
  const all = card(t("panelAllDesigns"), icon("grid", 14), "designs");
  all.head.append(el("span", "push"));
  all.head.lastElementChild!.append(deps.newButton);

  const filterInput = el("input", "filter");
  filterInput.type = "search";
  filterInput.placeholder = t("filterDesigns");
  filterInput.setAttribute("aria-label", t("filterDesigns"));
  filterInput.addEventListener("input", () => actions.filterChanged(filterInput.value));
  filterInput.addEventListener("keydown", (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key !== "Escape" || !filterInput.value) return;
    event.preventDefault();
    filterInput.value = "";
    actions.filterChanged("");
  });
  const allList = el("div");
  const allMessage = el("div", "linkrow quiet");
  const showAllButton = el("button", "linkrow action");
  showAllButton.type = "button";
  showAllButton.addEventListener("click", () => actions.showAll());
  // Designs still in an older canvas folder that isn't the one listed (see worker/paths.ts olderCanvas).
  const olderNote = el("div", "linkrow quiet older");
  // The older canvas folder the last open kept in use instead of renaming, and why (see worker/migrate.ts).
  const keptNote = el("div", "linkrow quiet kept");
  all.body.append(filterInput, allList, allMessage, olderNote, keptNote, showAllButton);

  const needsList = el("div");
  needs.body.append(needsList);

  const othersButton = el("button", "linkrow action more");
  othersButton.type = "button";
  othersButton.setAttribute("aria-expanded", "false");
  const othersLabel = el("span", "ell");
  othersButton.append(othersLabel);
  othersButton.insertAdjacentHTML("afterbegin", icon("folder", 14));
  othersButton.insertAdjacentHTML("beforeend", icon("chevronRight", 14));
  othersButton.addEventListener("click", () => actions.toggleOthers());
  const othersBox = el("div", "others");
  // The other workspaces' list has its own Show all, with its own count, when it runs long.
  const othersShowAll = el("button", "linkrow action");
  othersShowAll.type = "button";
  othersShowAll.addEventListener("click", () => actions.showAll());
  all.body.append(othersButton, othersBox);
  node.append(needs.box, all.box);
  watchSize(node);

  function build(kind: Kind): Row {
    const root = el("div", `design ${kind}`);
    const open = el("button", "open");
    open.type = "button";
    const mark = el("span", "mark");
    mark.setAttribute("aria-hidden", "true");
    const thumb = makeThumb();
    const tx = el("div", "tx");
    const title = el("span", "t");
    const when = el("span", "w num");
    const t1 = el("span", "t1");
    t1.append(title, when);
    const line = el("div", "s");
    tx.append(t1, line);
    if (kind === "mini") open.append(mark);
    open.append(thumb, tx);
    const acts = el("div", "acts");
    const note = el("div", "note error");
    note.hidden = true;
    root.append(open, acts);
    const row: Row = { root, open, mark, thumb, tx, title, when, line, acts, actsKey: "", note, design: undefined as unknown as HomeDesign };
    open.addEventListener("click", () => {
      note.hidden = true;
      const design = row.design;
      void actions.open(design).catch((error) => {
        note.textContent = t("panelOpenFailed", { title: design.title, reason: describeFailure(error) });
        note.hidden = false;
      });
    });
    return row;
  }

  interface Spec {
    kind: Kind;
    design: HomeDesign;
    /** The sentence under the title (Needs you). */
    say?: string;
    /** The workspace's name, under the title: where a row is not under a heading that names it. */
    where?: string;
    /** The row's actions (Needs you): which buttons, and whether this row carries Later. */
    actions?: { review: boolean; send: boolean; open: boolean; later: boolean };
    drawing: DrawingProgress | null;
  }

  const pillNode = (pill: StatePill): HTMLElement => el("span", `pill tone ${pill.tone}`, pill.text);
  const sep = (): HTMLElement => {
    const mark = el("span", "sep", " · ");
    mark.setAttribute("aria-hidden", "true");
    return mark;
  };

  function actionButton(row: Row, label: string, iconName: "eye" | "send" | null, onClick: () => void, className = "btn raised sm", aria?: string): HTMLButtonElement {
    const button = el("button", className);
    button.type = "button";
    if (iconName) button.insertAdjacentHTML("afterbegin", icon(iconName, 14));
    button.append(label);
    if (aria) {
      button.setAttribute("aria-label", aria);
      button.title = aria;
    }
    button.addEventListener("click", () => {
      row.note.hidden = true;
      onClick();
    });
    return button;
  }

  function fail(row: Row, design: HomeDesign, error: unknown): void {
    row.note.textContent = t("panelOpenFailed", { title: design.title, reason: describeFailure(error) });
    row.note.hidden = false;
  }

  function place(spec: Spec, used: Set<string>): HTMLElement {
    const { kind, design } = spec;
    const key = `${kind}|${idOf(design)}`;
    used.add(key);
    let row = rows.get(key);
    if (!row) {
      row = build(kind);
      rows.set(key, row);
      // Rows new since the last render fade in; the first render does not.
      if (seen && !seen.has(idOf(design))) row.root.classList.add("fresh");
    }
    row.design = design;
    updateThumb(row.thumb, design);
    row.title.textContent = design.title;
    const { mark, pill } = stateOfRow(design, spec.drawing);
    row.root.dataset.mark = mark;
    if (kind === "mini") row.mark.innerHTML = MARKS[mark]();
    // Line 2: the state pill (when there is one) and a fact or two; the sentence of Needs you instead of both.
    const parts: HTMLElement[] = [];
    const add = (node: HTMLElement): void => void (parts.length ? parts.push(sep(), node) : parts.push(node));
    const fact = (text: string): HTMLElement => el("span", "ell", text);
    let detail = pill?.text ?? "";
    if (kind === "item") {
      row.line.className = "s sub";
      parts.push(el("span", "", spec.say ?? ""));
      detail = spec.say ?? "";
    } else if (kind === "tile") {
      // The workspace (when no heading names it) and the age, each on a line of their own, so two designs with one title can be told apart.
      row.line.className = "s";
      if (pill) add(pillNode(pill));
      // A count read from a comments.json that failed is no count at all (C9).
      const count = design.openComments && !design.storageError ? ` · ${counted("openComments", design.openComments)}` : "";
      const bits = [...(spec.where ? [spec.where] : []), `${ago(design.updatedAt)}${count}`];
      add(fact(bits.join(" · ")));
      row.line.title = bits.join(" · ");
    } else {
      row.line.className = "s";
      if (pill) add(pillNode(pill));
      const artboards = counted("artboards", design.artboards);
      const kindText = kindName(design);
      const storage = storageLine(design);
      if (design.error) add(fact(describeDesignError(design.error)));
      else if (storage) add(fact(storage));
      else if (mark === "working") kindText && add(fact(kindText));
      else if (pill) add(fact(artboards));
      else {
        add(fact(artboards));
        kindText && add(fact(kindText));
      }
      if (spec.where) add(fact(spec.where));
    }
    row.line.replaceChildren(...parts);
    row.when.hidden = kind === "tile";
    row.when.textContent = kind === "tile" ? "" : short(design.updatedAt);
    row.when.title = ago(design.updatedAt);
    row.root.title = design.error ?? design.storageError?.detail ?? `${design.workspaceName} · ${design.slug}`;
    const counts = kind !== "item" && design.openComments && !design.storageError ? counted("openComments", design.openComments) : "";
    row.open.setAttribute("aria-label", [t("panelOpenAria", { title: design.title }), design.error ? t("designUnreadable") : detail, counts].filter(Boolean).join(", "));

    // The actions of a row in Needs you. They are made again only when they change, so a button keeps its focus through a refresh.
    const wanted = spec.actions;
    const actsKey = wanted ? `${wanted.review}${wanted.send}${wanted.open}${wanted.later}|${design.title}` : "";
    row.acts.hidden = !wanted;
    if (row.actsKey !== actsKey) {
      row.actsKey = actsKey;
      row.acts.replaceChildren();
      if (wanted?.review) row.acts.append(actionButton(row, t("panelReview"), "eye", () => void actions.open(row!.design).catch((error) => fail(row!, row!.design, error)), "btn raised sm", t("panelReviewAria", { title: design.title })));
      if (wanted?.send) row.acts.append(actionButton(row, t("panelSend"), "send", () => void actions.send(row!.design).catch((error) => fail(row!, row!.design, error)), "btn raised sm", t("panelSendAria", { title: design.title })));
      if (wanted?.open) row.acts.append(actionButton(row, t("panelOpen"), null, () => void actions.open(row!.design).catch((error) => fail(row!, row!.design, error)), "btn raised sm", t("panelOpenAria", { title: design.title })));
      if (wanted?.later) row.acts.append(actionButton(row, t("panelLater"), null, () => actions.later(), "btn ghost sm"));
    }
    // The note sits in the row's text column so it reads with its row.
    row.tx.append(row.note);
    return row.root;
  }

  /** Puts `nodes` in `into`, moving only those that are not already in place, so a row that stays keeps its focus and its live thumbnail. */
  function arrange(into: HTMLElement, nodes: readonly HTMLElement[]): void {
    nodes.forEach((child, at) => {
      if (into.children[at] !== child) into.insertBefore(child, into.children[at] ?? null);
    });
    while (into.children.length > nodes.length) into.lastElementChild!.remove();
  }

  function rowsFor(specs: Spec[], used: Set<string>, into: HTMLElement, className = ""): void {
    if (into.className !== className) into.className = className;
    arrange(into, specs.map((spec) => place(spec, used)));
  }

  function render(view: ListView): void {
    const used = new Set<string>();
    const inChosen = inWorkspace(view);
    const current = view.designs.filter(inChosen);
    // Only workspaces Orca still lists count: a removed project's designs may linger in what the panel holds.
    const listed = new Set(view.workspaces.map((workspace) => workspace.ws));
    const others = view.designs.filter((design) => !inChosen(design) && listed.has(design.ws));
    const needle = view.filter.trim().toLocaleLowerCase();
    const fits = (design: HomeDesign) => !needle || [design.title, design.workspaceName, design.project ?? ""].some((text) => text.toLocaleLowerCase().includes(needle));
    const cap = needle || view.showAll ? Infinity : SHOWN;
    const asRows = view.layout === "list";
    const kind: Kind = asRows ? "mini" : "tile";
    const chosen = view.workspaces.find((row) => row.ws === view.chosen);
    // With no workspace chosen the list is flat, so each row says where it is.
    const whereOf = (design: HomeDesign) => workspaceLabel(design.project, design.workspaceName);
    const where = (design: HomeDesign) => (chosen ? {} : { where: whereOf(design) });

    const hasCurrent = current.length > 0;

    // Needs you: every design that waits for the person, newest first as the worker sorted them. A review put off with Later leaves; a design with comments to send stays.
    // A design whose comments.json or tweaks.json can't be read waits for the person too (C9).
    const waiting = current.filter((design) => design.state.state === "needs-you" || storageLine(design) !== null);
    const shown = waiting.filter((design) => !view.later || !needsReview(design) || design.state.reasons.unsent > 0 || design.error);
    const firstReview = shown.find((design) => needsReview(design) && !view.later);
    needs.box.hidden = shown.length === 0;
    needs.count.textContent = shown.length ? String(shown.length) : "";
    rowsFor(
      shown.map((design): Spec => {
        const review = needsReview(design) && !view.later;
        // A design that can't be read has nothing to send: its reason is the error, and its action is Open.
        const storage = storageLine(design);
        const unreadable = Boolean(design.error) || storage !== null;
        return {
          kind: "item",
          design,
          drawing: view.drawing,
          say: design.error ? unreadableLine(design.error) : storage ?? sentence(needsLine(design.state).text),
          actions: { review: review && !unreadable, send: !unreadable && design.state.reasons.unsent > 0, open: unreadable, later: design === firstReview },
          ...where(design),
        };
      }),
      used,
      needsList,
    );

    // The Designs card: with none here it holds only the other workspaces' row.
    const matching = current.filter(fits);
    all.count.textContent = hasCurrent ? String(current.length) : "";
    all.head.hidden = !hasCurrent;
    filterInput.hidden = !(hasCurrent && (current.length >= FILTER_FROM || Boolean(needle)));
    if (filterInput.value !== view.filter) filterInput.value = view.filter;
    allMessage.hidden = !hasCurrent || matching.length > 0;
    allMessage.textContent = needle ? t("noMatchingDesigns") : "";
    rowsFor(matching.slice(0, cap).map((design) => ({ kind, design, drawing: view.drawing, ...where(design) })), used, allList, asRows ? "" : "grid");
    allList.hidden = !hasCurrent;
    const older = chosen?.olderCanvas;
    olderNote.hidden = !older;
    olderNote.textContent = older ? counted("panelOlderCanvas", older.designs, { folder: older.folder }) : "";
    const kept = chosen?.keptCanvas;
    keptNote.hidden = !kept;
    keptNote.textContent = kept ? t(`panelKeptCanvas_${kept.reason}`, { folder: kept.folder }) : "";

    // The other workspaces: one row to open, then their designs under each workspace's name.
    const matchOthers = others.filter(fits);
    const show = view.showOthers && others.length > 0;
    othersButton.hidden = !show;
    othersBox.hidden = !show || !(view.othersOpen || Boolean(needle));
    othersLabel.textContent = counted("panelOtherDesigns", others.length);
    othersButton.setAttribute("aria-expanded", String(!othersBox.hidden));
    const groups: HTMLElement[] = [];
    const wanted = new Set<string>();
    if (show) {
      let budget = cap;
      for (const workspace of view.workspaces) {
        const own = matchOthers.filter((design) => design.ws === workspace.ws).slice(0, Math.max(0, budget));
        if (own.length === 0) continue;
        budget -= own.length;
        wanted.add(workspace.ws);
        let parts = groupNodes.get(workspace.ws);
        if (!parts) {
          parts = { box: el("div"), heading: el("div", "ws-heading fb-label"), list: el("div") };
          parts.box.append(parts.heading, parts.list);
          groupNodes.set(workspace.ws, parts);
        }
        parts.heading.textContent = workspaceLabel(workspace.project, workspace.name);
        rowsFor(own.map((design) => ({ kind, design, drawing: null })), used, parts.list, asRows ? "" : "grid");
        groups.push(parts.box);
      }
    }
    for (const ws of [...groupNodes.keys()]) if (!wanted.has(ws)) groupNodes.delete(ws);
    // Each Show all is about the list it sits under, and counts that list only: never this workspace's row for the
    // designs of other workspaces (live check T05, finding B).
    const capped = Boolean(needle) || view.showAll;
    const othersOver = show && !capped && others.length > SHOWN;
    if (othersOver) othersShowAll.textContent = t("showAll", { count: String(others.length) });
    arrange(othersBox, othersOver ? [...groups, othersShowAll] : groups);
    showAllButton.hidden = capped || current.length <= SHOWN;
    showAllButton.textContent = t("showAll", { count: String(current.length) });
    // The card is there when it has a row to show.
    all.box.hidden = !hasCurrent && !show;

    for (const [key, row] of rows) {
      if (used.has(key)) continue;
      dropThumb(row.thumb);
      rows.delete(key);
    }
    seen = new Set(view.designs.map(idOf));
  }

  return { node, render, isEmpty: (view) => !view.designs.some(inWorkspace(view)) };
}
