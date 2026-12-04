// The panel's sections: Needs you, Working, All designs, and the other workspaces' designs behind one row.
// Rows are reused from one render to the next (so a live thumbnail is not rebuilt), keyed by design and kind.
import type { DesignState, DrawingProgress, HomeDesign, HomeWorkspace } from "../shared/protocol";
import type { DesignList } from "../shared/settings";
import { describeFailure } from "../editor/errors";
import { t } from "../editor/i18n";
import { workspaceLabel } from "../shared/workspace-label";
import { ago, counted, el, icon, SPINNER } from "./home-dom";
import type { Line } from "./home-lines";
import { needsLine, workingLine } from "./home-lines";
import { dropThumb, makeThumb, unreadableLine, updateThumb, watchSize } from "./home-thumbs";

/** All designs and the other workspaces show this many until "Show all" (or a filter) reaches the rest. */
export const SHOWN = 12;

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
  filterOpen: boolean;
  showAll: boolean;
}

export interface ListActions {
  open(design: HomeDesign): Promise<void>;
  send(design: HomeDesign): Promise<void>;
  toggleOthers(): void;
  filterChanged(text: string): void;
  toggleFilter(): void;
  showAll(): void;
}

type Kind = "item" | "mini" | "card";
interface Row {
  root: HTMLElement;
  open: HTMLButtonElement;
  thumb: HTMLElement;
  tx: HTMLElement;
  side: HTMLElement;
  /** The row's action button: Send, or Open for a design that can't be read. */
  send: HTMLButtonElement;
  action: "send" | "open";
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

export function createList(actions: ListActions): List {
  const node = el("div", "sections");
  const rows = new Map<string, Row>();
  // One box per other workspace, kept from render to render like the rows in it.
  const groupNodes = new Map<string, { box: HTMLElement; heading: HTMLElement; list: HTMLElement }>();
  let seen: Set<string> | null = null;

  function section(title: string): { box: HTMLElement; head: HTMLElement; count: HTMLElement; body: HTMLElement } {
    const box = el("section");
    const head = el("div", "sec");
    const heading = el("h2", "", title);
    const count = el("span", "c num");
    head.append(heading, count);
    const body = el("div");
    box.append(head, body);
    return { box, head, count, body };
  }

  const needs = section(t("panelNeedsYou"));
  const working = section(t("panelWorking"));
  const all = section(t("panelAllDesigns"));
  needs.box.setAttribute("aria-label", t("panelNeedsYou"));
  working.box.setAttribute("aria-label", t("panelWorking"));
  all.box.setAttribute("aria-label", t("panelAllDesigns"));

  const searchButton = el("button", "ib");
  searchButton.type = "button";
  searchButton.innerHTML = icon("search", 13);
  searchButton.title = t("filterDesigns");
  searchButton.setAttribute("aria-label", t("filterDesigns"));
  searchButton.addEventListener("click", () => actions.toggleFilter());
  all.head.append(el("span", "sp"), searchButton);

  const filterInput = el("input", "filter");
  filterInput.type = "search";
  filterInput.placeholder = t("filterDesigns");
  filterInput.setAttribute("aria-label", t("filterDesigns"));
  filterInput.addEventListener("input", () => actions.filterChanged(filterInput.value));
  filterInput.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    filterInput.value = "";
    actions.filterChanged("");
    actions.toggleFilter();
  });
  const allList = el("div");
  const allMessage = el("div", "hint empty-line");
  const showAllButton = el("button", "btn showall");
  showAllButton.type = "button";
  showAllButton.addEventListener("click", () => actions.showAll());
  all.body.append(filterInput, allList, allMessage, showAllButton);

  const workingList = el("div");
  const workingNone = el("span", "c", t("panelWorkingNone"));
  working.head.append(workingNone);
  working.body.append(workingList);
  const needsList = el("div");
  needs.body.append(needsList);

  const othersButton = el("button", "more");
  othersButton.type = "button";
  othersButton.setAttribute("aria-expanded", "false");
  const othersLabel = el("span");
  othersButton.append(othersLabel);
  othersButton.insertAdjacentHTML("afterbegin", icon("folder"));
  othersButton.insertAdjacentHTML("beforeend", icon("chevronRight", 13));
  othersButton.addEventListener("click", () => actions.toggleOthers());
  const othersBox = el("div", "others");
  node.append(needs.box, working.box, all.box, othersButton, othersBox);
  watchSize(node);

  function build(kind: Kind): Row {
    const root = el("div", `design ${kind}`);
    const open = el("button", "open");
    open.type = "button";
    const thumb = makeThumb();
    const tx = el("div", "tx");
    open.append(thumb, tx);
    const side = el("span", "w");
    const send = el("button", "btn sm");
    send.type = "button";
    send.innerHTML = `${icon("send", 12)}`;
    send.append(el("span", "bl", t("panelSend")));
    const note = el("div", "note error");
    note.hidden = true;
    root.append(open, side, send);
    const row = { root, open, thumb, tx, side, send, action: "send" as "send" | "open", note, design: undefined as unknown as HomeDesign };
    open.addEventListener("click", () => {
      note.hidden = true;
      const design = row.design;
      void actions.open(design).catch((error) => {
        note.textContent = t("panelOpenFailed", { title: design.title, reason: describeFailure(error) });
        note.hidden = false;
      });
    });
    send.addEventListener("click", () => {
      note.hidden = true;
      const design = row.design;
      const act = row.action === "open" ? actions.open(design) : actions.send(design);
      void act.catch((error) => {
        note.textContent = t("panelOpenFailed", { title: design.title, reason: describeFailure(error) });
        note.hidden = false;
      });
    });
    return row;
  }

  interface Spec {
    kind: Kind;
    design: HomeDesign;
    /** The line under the title (Needs you, Working). */
    line?: Line;
    /** The workspace's name, under the title: where a row is not under a heading that names it. */
    where?: string;
    send?: boolean;
    /** The row's action is Open rather than Send (a design that can't be read has nothing to send). */
    open?: boolean;
  }

  function lineNode(line: Line): HTMLElement {
    const node = el("div", "s");
    if (line.spin) node.insertAdjacentHTML("afterbegin", SPINNER.replace('width="12" height="12"', 'width="11" height="11"'));
    else if (line.dot) node.append(el("i", `d ${line.dot}`));
    node.append(el("span", "", line.text));
    node.title = line.text;
    return node;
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
    const title = el("span", "t", design.title);
    const parts: HTMLElement[] = [title];
    if (design.error) parts.push(el("span", "unread", unreadableLine(design.error)));
    if (spec.line) parts.push(lineNode(spec.line));
    if (kind === "card") {
      // The workspace (when no heading names it) and the age, each on a line of their own, so two designs with one title can be told apart.
      const sub = el("div", "s");
      const bits = [...(spec.where ? [spec.where] : []), `${ago(design.updatedAt)}${design.openComments ? ` · ${counted("openComments", design.openComments)}` : ""}`];
      sub.append(el("span", "", bits.join(" · ")));
      sub.title = bits.join(" · ");
      parts.push(sub);
    } else if (spec.where) {
      parts.push(el("div", "s", spec.where));
    }
    row.tx.replaceChildren(...parts);
    row.side.hidden = kind !== "mini";
    row.side.textContent = kind === "mini" ? ago(design.updatedAt) : "";
    row.send.hidden = !(spec.send || spec.open);
    const action = spec.open ? "open" : "send";
    if (row.action !== action) {
      row.action = action;
      row.send.textContent = "";
      if (action === "send") row.send.insertAdjacentHTML("afterbegin", icon("send", 12));
      row.send.append(el("span", "bl", action === "send" ? t("panelSend") : t("panelOpen")));
    }
    const actionName = action === "send" ? t("panelSendAria", { title: design.title }) : t("panelOpenAria", { title: design.title });
    row.send.setAttribute("aria-label", actionName);
    row.send.title = actionName;
    row.root.title = design.error ?? `${design.workspaceName} · ${design.slug}`;
    const detail = spec.line ? spec.line.text : design.error ? t("designUnreadable") : "";
    row.open.setAttribute("aria-label", [t("panelOpenAria", { title: design.title }), detail, kind !== "item" && design.openComments ? counted("openComments", design.openComments) : ""].filter(Boolean).join(", "));
    // The note sits in the row's text column so it reads with its row.
    row.tx.append(row.note);
    return row.root;
  }

  /** Puts `nodes` in `into`, moving only those that are not already in place, so a row that stays keeps its focus and its live thumbnail. */
  function arrange(into: HTMLElement, nodes: readonly HTMLElement[]): void {
    nodes.forEach((node, at) => {
      if (into.children[at] !== node) into.insertBefore(node, into.children[at] ?? null);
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
    const kind: Kind = asRows ? "mini" : "card";
    const chosen = view.workspaces.find((row) => row.ws === view.chosen);
    // With no workspace chosen the list is flat, so each row says where it is.
    const whereOf = (design: HomeDesign) => workspaceLabel(design.project, design.workspaceName);

    const hasCurrent = current.length > 0;
    needs.box.hidden = !hasCurrent;
    working.box.hidden = !hasCurrent;
    all.box.hidden = !hasCurrent;

    const needing = current.filter((design) => design.state.state === "needs-you");
    needs.box.hidden = !hasCurrent || needing.length === 0;
    needs.count.textContent = String(needing.length);
    rowsFor(
      needing.map((design): Spec => {
        // A design that can't be read has nothing to send: its reason is the error (on the row already), and its action is Open.
        const action = design.error ? { open: true } : { line: needsLine(design.state), send: design.state.reasons.unsent > 0 };
        return { kind: "item", design, ...action, ...(chosen ? {} : { where: whereOf(design) }) };
      }),
      used,
      needsList,
    );

    const busy = current.filter((design) => design.state.state === "working");
    working.count.textContent = busy.length ? String(busy.length) : "";
    workingNone.hidden = busy.length > 0;
    rowsFor(busy.map((design) => ({ kind: "item", design, line: workingLine(design.slug, view.drawing), ...(chosen ? {} : { where: whereOf(design) }) })), used, workingList);

    const matching = current.filter(fits);
    all.count.textContent = String(current.length);
    searchButton.setAttribute("aria-pressed", String(view.filterOpen || Boolean(needle)));
    filterInput.hidden = !(view.filterOpen || needle);
    if (filterInput.value !== view.filter) filterInput.value = view.filter;
    allMessage.hidden = matching.length > 0;
    allMessage.textContent = needle ? t("noMatchingDesigns") : "";
    rowsFor(matching.slice(0, cap).map((design) => ({ kind, design, ...(chosen ? {} : { where: whereOf(design) }) })), used, allList, asRows ? "" : "grid");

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
          parts = { box: el("div"), heading: el("div", "ws-heading"), list: el("div") };
          parts.box.append(parts.heading, parts.list);
          groupNodes.set(workspace.ws, parts);
        }
        parts.heading.textContent = workspaceLabel(workspace.project, workspace.name);
        rowsFor(own.map((design) => ({ kind, design })), used, parts.list, asRows ? "" : "grid");
        groups.push(parts.box);
      }
    }
    for (const ws of [...groupNodes.keys()]) if (!wanted.has(ws)) groupNodes.delete(ws);
    arrange(othersBox, groups);
    const overflow = current.length > SHOWN || (show && others.length > SHOWN);
    showAllButton.hidden = Boolean(needle) || view.showAll || !overflow;
    showAllButton.textContent = t("showAll", { count: String(view.designs.length) });

    for (const [key, row] of rows) {
      if (used.has(key)) continue;
      dropThumb(row.thumb);
      rows.delete(key);
    }
    seen = new Set(view.designs.map(idOf));
  }

  return { node, render, isEmpty: (view) => !view.designs.some(inWorkspace(view)) };
}
