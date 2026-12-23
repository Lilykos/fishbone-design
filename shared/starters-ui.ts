// The quiet row under a new design's brief: Template, Screenshot, URL. The home panel's composer and the canvas's new-design card
// both build it from here, so they cannot drift (like shared/kinds.ts). It holds no request logic: the host asks it what the person
// chose (`image()`, `url()`) and sends that itself.
import { imageProblem, IMAGE_TYPES, TEMPLATES, URL_MAX, URL_PROBLEM_KEY, checkUrl } from "./starters";
import type { StartKind } from "./kinds";

export interface StartersOptions {
  t(key: string, values?: Record<string, string>): string;
  /** The host's brief box. */
  brief: { value(): string; set(text: string): void; focus(): void };
  /** A template that fits a kind sets it. */
  setKind(kind: StartKind): void;
  /** What the person chose changed: the host looks at its Create button again. */
  changed(): void;
  /** Gives each id in the group its own prefix, so two composers in one page never share one. */
  idPrefix: string;
}

export interface Starters {
  node: HTMLElement;
  /** Pasting or dropping an image anywhere in `target` gives it to the starters. */
  attach(target: HTMLElement): void;
  image(): File | null;
  /** The normalised address, or null when the field is empty or not usable. */
  url(): string | null;
  /** Whether Create may go on: false (and the problem shown, the field focused) while the address is not usable. */
  checkUrl(): boolean;
  /** Something besides words to start from. */
  hasSource(): boolean;
  /** Back to empty, after a design was started. */
  clear(): void;
  /** Shows a sentence about the screenshot (a file that is wrong) the same way the picker's own problems show. */
  say(text: string): void;
}

const size = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

export function createStarters(options: StartersOptions): Starters {
  const { t, brief } = options;
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const id = (name: string): string => `${options.idPrefix}-${name}`;
  const node = make("div", "sx");
  node.setAttribute("role", "group");
  node.setAttribute("aria-label", t("startersLabel"));

  const button = (label: string, onClick: () => void): HTMLButtonElement => {
    const b = make("button", "sx-btn", label);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  };
  const row = make("div", "sx-row");
  const templateButton = button(t("starterTemplate"), () => toggleTemplates());
  const shotButton = button(t("starterScreenshot"), () => picker.click());
  const urlButton = button(t("starterUrl"), () => toggleUrl());
  for (const [b, panel] of [[templateButton, "templates"], [urlButton, "url"]] as const) {
    b.setAttribute("aria-expanded", "false");
    b.setAttribute("aria-controls", id(panel));
  }
  row.append(templateButton, shotButton, urlButton);

  // ---- Template ----
  const templates = make("div", "sx-panel sx-templates");
  templates.id = id("templates");
  templates.hidden = true;
  templates.setAttribute("role", "group");
  templates.setAttribute("aria-label", t("starterTemplates"));
  let inserted = "";
  const ask = make("div", "sx-ask");
  ask.hidden = true;
  ask.setAttribute("role", "group");
  const askText = make("span", "sx-ask-text");
  askText.id = id("ask");
  ask.setAttribute("aria-labelledby", askText.id);
  const replace = button(t("starterReplace"), () => {});
  const keep = button(t("starterKeep"), () => {});
  ask.append(askText, replace, keep);
  let pending: (typeof TEMPLATES)[number] | null = null;
  function fill(template: (typeof TEMPLATES)[number]): void {
    const text = t(`templateText_${template.id}`);
    brief.set(text);
    inserted = text;
    if (template.kind) options.setKind(template.kind);
    pending = null;
    ask.hidden = true;
    closeTemplates();
    options.changed();
    brief.focus();
  }
  for (const template of TEMPLATES) {
    const item = button(t(`template_${template.id}`), () => {
      const typed = brief.value().trim();
      // Words the person wrote are not replaced without asking; the text a template put there, left as it was, is.
      if (typed === "" || typed === inserted.trim()) return fill(template);
      pending = template;
      askText.textContent = t("starterAsk", { name: t(`template_${template.id}`) });
      ask.hidden = false;
      replace.focus();
    });
    item.classList.add("sx-item");
    templates.append(item);
  }
  replace.addEventListener("click", () => pending && fill(pending));
  keep.addEventListener("click", () => {
    pending = null;
    ask.hidden = true;
    brief.focus();
  });
  function closeTemplates(): void {
    templates.hidden = true;
    templateButton.setAttribute("aria-expanded", "false");
    templateButton.classList.remove("on");
  }
  function toggleTemplates(): void {
    const open = templates.hidden === true;
    templates.hidden = !open;
    templateButton.setAttribute("aria-expanded", String(open));
    templateButton.classList.toggle("on", open);
    if (!open) ask.hidden = true;
    else (templates.querySelector(".sx-item") as HTMLElement | null)?.focus();
  }
  node.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || (templates.hidden && ask.hidden)) return;
    event.stopPropagation();
    ask.hidden = true;
    pending = null;
    closeTemplates();
    templateButton.focus();
  });

  // ---- Screenshot ----
  const picker = make("input");
  picker.type = "file";
  picker.accept = IMAGE_TYPES.join(",");
  picker.hidden = true;
  picker.tabIndex = -1;
  picker.setAttribute("aria-hidden", "true");
  const shot = make("div", "sx-shot");
  shot.hidden = true;
  const thumb = make("img", "sx-thumb");
  // The picture is decoration: the name and size beside it say what it is.
  thumb.alt = "";
  const shotText = make("span", "sx-shot-text");
  const shotName = make("span", "sx-shot-name");
  const shotSize = make("span", "sx-shot-size");
  shotText.append(shotName, shotSize);
  const remove = make("button", "sx-x", "×");
  remove.type = "button";
  remove.setAttribute("aria-label", t("starterRemoveShot"));
  remove.title = t("starterRemoveShot");
  shot.append(thumb, shotText, remove);
  const message = make("div", "sx-msg");
  message.setAttribute("role", "alert");
  let file: File | null = null;
  function setImage(next: File | null): void {
    file = next;
    shot.hidden = !next;
    shotButton.classList.toggle("on", Boolean(next));
    thumb.removeAttribute("src");
    if (next) {
      shotName.textContent = next.name || t("starterPasted");
      shotSize.textContent = size(next.size);
      // The thumbnail is read from the file in the page: nothing is sent anywhere until Create.
      try {
        const reader = new FileReader();
        reader.onload = () => {
          if (file === next && typeof reader.result === "string") thumb.src = reader.result;
        };
        reader.readAsDataURL(next);
      } catch {
        // No thumbnail; the name and size still say what is attached.
      }
    }
    options.changed();
  }
  function take(files: File[]): void {
    message.textContent = "";
    if (files.length > 1) {
      message.textContent = t("starterOneImage");
      return;
    }
    const picked = files[0];
    if (!picked) return;
    const problem = imageProblem(picked);
    if (problem) {
      message.textContent = t(problem === "type" ? "starterImageType" : problem === "size" ? "starterImageSize" : "starterImageEmpty");
      return;
    }
    setImage(picked);
  }
  picker.addEventListener("change", () => {
    take(Array.from(picker.files ?? []));
    picker.value = "";
  });
  remove.addEventListener("click", () => {
    message.textContent = "";
    setImage(null);
    shotButton.focus();
  });

  // ---- URL ----
  const urlRow = make("div", "sx-panel sx-url");
  urlRow.id = id("url");
  urlRow.hidden = true;
  const urlLabel = make("label", "sx-label", t("starterUrlLabel"));
  const urlInput = make("input", "sx-input");
  urlInput.id = id("url-input");
  urlInput.type = "text";
  urlInput.inputMode = "url";
  urlInput.autocomplete = "off";
  urlInput.spellcheck = false;
  urlInput.maxLength = URL_MAX + 1;
  urlInput.placeholder = t("starterUrlPlaceholder");
  urlLabel.htmlFor = urlInput.id;
  const urlMessage = make("div", "sx-msg");
  urlMessage.id = id("url-msg");
  urlMessage.setAttribute("role", "alert");
  urlInput.setAttribute("aria-describedby", urlMessage.id);
  urlRow.append(urlLabel, urlInput, urlMessage);
  let urlTouched = false;
  function showUrlProblem(): boolean {
    const text = urlInput.value.trim();
    const checked = text === "" ? null : checkUrl(text);
    const bad = checked !== null && !checked.ok;
    urlMessage.textContent = bad && !checked.ok ? t(URL_PROBLEM_KEY[checked.problem]) : "";
    urlInput.setAttribute("aria-invalid", String(bad));
    return !bad;
  }
  function toggleUrl(): void {
    const open = urlRow.hidden === true;
    urlRow.hidden = !open;
    urlButton.setAttribute("aria-expanded", String(open));
    urlButton.classList.toggle("on", open || urlInput.value.trim() !== "");
    if (open) urlInput.focus();
  }
  urlInput.addEventListener("input", () => {
    // A problem is shown once the person has left the field or tried to go on; one that is fixed goes away at once.
    if (urlTouched || showUrlProblem()) showUrlProblem();
    urlButton.classList.toggle("on", urlInput.value.trim() !== "");
    options.changed();
  });
  urlInput.addEventListener("blur", () => {
    urlTouched = true;
    showUrlProblem();
  });
  // Typing an address must not reach the canvas's one-letter shortcuts; Escape still goes on, to close what is open.
  urlInput.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") event.stopPropagation();
  });

  node.append(row, templates, ask, shot, urlRow, message, picker);

  // ---- Paste and drop ----
  function imagesIn(transfer: DataTransfer | null): File[] | null {
    if (!transfer) return null;
    const files = Array.from(transfer.files ?? []);
    return files.length > 0 ? files : null;
  }
  function attach(target: HTMLElement): void {
    target.addEventListener("paste", (event) => {
      const files = imagesIn((event as ClipboardEvent).clipboardData);
      // Pasted words go to the brief as they always did.
      if (!files || !files.some((each) => each.type.startsWith("image/"))) return;
      event.preventDefault();
      take(files.filter((each) => each.type.startsWith("image/")));
    });
    const hasFiles = (event: DragEvent): boolean => Array.from(event.dataTransfer?.types ?? []).includes("Files");
    target.addEventListener("dragover", (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      target.classList.add("sx-over");
    });
    target.addEventListener("dragleave", (event) => {
      if (!event.relatedTarget || !target.contains(event.relatedTarget as Node)) target.classList.remove("sx-over");
    });
    target.addEventListener("drop", (event) => {
      target.classList.remove("sx-over");
      const files = imagesIn(event.dataTransfer);
      // A zip dropped here is still an import: the page's own drop handler takes it.
      if (!files || files.some((each) => /\.zip$/i.test(each.name))) return;
      event.preventDefault();
      event.stopPropagation();
      take(files);
    });
  }

  return {
    node,
    attach,
    image: () => file,
    url() {
      const checked = checkUrl(urlInput.value);
      return urlInput.value.trim() !== "" && checked.ok ? checked.url : null;
    },
    checkUrl() {
      urlTouched = true;
      if (showUrlProblem()) return true;
      if (urlRow.hidden) toggleUrl();
      urlInput.focus();
      return false;
    },
    hasSource: () => file !== null || (urlInput.value.trim() !== "" && checkUrl(urlInput.value).ok),
    clear() {
      urlInput.value = "";
      urlTouched = false;
      urlMessage.textContent = "";
      urlInput.removeAttribute("aria-invalid");
      urlButton.classList.remove("on");
      urlRow.hidden = true;
      urlButton.setAttribute("aria-expanded", "false");
      message.textContent = "";
      inserted = "";
      pending = null;
      ask.hidden = true;
      closeTemplates();
      setImage(null);
    },
    say: (text) => (message.textContent = text),
  };
}

/** The starters' styles for a host: `v` names the host's own colour variables, so both themes follow. */
export function startersCss(v: { fg: string; muted: string; line: string; hover: string; press: string; bg: string; ring: string; danger: string }): string {
  return `
.sx { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.sx-row { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.sx-btn { min-height: 24px; padding: 2px 8px; border: 0; border-radius: 6px; background: transparent; box-shadow: inset 0 0 0 1px ${v.line}; color: ${v.muted}; font-size: 12px; line-height: 18px; white-space: nowrap; cursor: pointer; transition: background-color .12s ease, color .12s ease; }
.sx-btn:hover { background: ${v.hover}; color: ${v.fg}; }
.sx-btn:active { background: ${v.press}; }
.sx-btn.on { color: ${v.fg}; box-shadow: inset 0 0 0 1px ${v.muted}; }
.sx-btn:focus-visible, .sx-x:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
.sx-btn:disabled { opacity: .5; cursor: default; }
.sx-templates { display: grid; grid-template-columns: repeat(auto-fit, minmax(132px, 1fr)); gap: 4px; }
.sx-item { text-align: left; overflow: hidden; text-overflow: ellipsis; color: ${v.fg}; }
.sx-item:hover { background: ${v.press}; }
.sx-ask { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; padding: 6px 8px; border-radius: 6px; background: ${v.hover}; font-size: 12px; line-height: 18px; color: ${v.fg}; }
.sx-ask[hidden], .sx-panel[hidden], .sx-shot[hidden] { display: none; }
.sx-ask-text { flex: 1 1 100%; min-width: 0; }
.sx-shot { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 4px; border-radius: 6px; box-shadow: inset 0 0 0 1px ${v.line}; }
.sx-thumb { flex: none; width: 40px; height: 40px; border-radius: 4px; object-fit: cover; background: ${v.hover}; box-shadow: 0 0 0 1px ${v.line}; }
.sx-thumb:not([src]) { visibility: hidden; }
.sx-shot-text { display: flex; flex-direction: column; min-width: 0; flex: 1; font-size: 12px; line-height: 16px; }
.sx-shot-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: ${v.fg}; }
.sx-shot-size { color: ${v.muted}; }
.sx-x { flex: none; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: ${v.muted}; font-size: 18px; line-height: 1; cursor: pointer; }
.sx-x:hover { background: ${v.hover}; color: ${v.fg}; }
.sx-url { display: flex; flex-direction: column; gap: 4px; }
.sx-label { font-size: 12px; line-height: 18px; font-weight: 600; color: ${v.fg}; }
.sx-input { display: block; width: 100%; min-height: 28px; padding: 4px 8px; border: 0; border-radius: 6px; background: ${v.bg}; box-shadow: inset 0 0 0 1px ${v.line}; color: ${v.fg}; font-size: 12px; line-height: 18px; }
.sx-input::placeholder { color: ${v.muted}; }
.sx-input:focus { outline: none; box-shadow: inset 0 0 0 1px ${v.ring}, 0 0 0 2px color-mix(in srgb, ${v.ring} 35%, transparent); }
.sx-input[aria-invalid="true"] { box-shadow: inset 0 0 0 1px ${v.danger}; }
.sx-msg { color: ${v.danger}; font-size: 12px; line-height: 18px; }
.sx-msg:empty { display: none; }
.sx-over { outline: 2px dashed Highlight; outline-offset: -4px; }
@media (prefers-reduced-motion: reduce) { .sx-btn { transition: none; } }
`;
}
