// The "what kind of design" choice, shared by the home panel and the canvas's new-design card so they can't drift.
import type { DesignKind } from "./design";

export const START_KINDS = ["wireframe", "prototype", "other"] as const;
export type StartKind = (typeof START_KINDS)[number];
export const DEFAULT_KIND: StartKind = "prototype";

/** en.ts keys: the segment label and the brief placeholder for each kind. */
export const KIND_LABEL_KEY: Record<StartKind, string> = { wireframe: "kind_wireframe", prototype: "highFidelity", other: "kind_other" };
export const KIND_PLACEHOLDER_KEY: Record<StartKind, string> = {
  wireframe: "briefPlaceholder_wireframe",
  prototype: "briefPlaceholder",
  other: "briefPlaceholder_other",
};

/** The kind the prompt names; "other" names none. */
export const promptKind = (kind: StartKind): DesignKind | undefined => (kind === "other" ? undefined : kind);

export interface KindControl {
  node: HTMLElement;
  value(): StartKind;
  /** Picks a kind from code (a template that fits one); `onChange` is told like for a click. */
  set(kind: StartKind): void;
}

/** One segmented control (Wireframe · High fidelity · Other). `className` is the host's own segment style. */
export function createKindControl(options: {
  label(key: string): string;
  className: string;
  initial?: StartKind;
  onChange?(kind: StartKind): void;
}): KindControl {
  let current: StartKind = options.initial ?? DEFAULT_KIND;
  const node = document.createElement("div");
  node.className = options.className;
  node.setAttribute("role", "group");
  const buttons = START_KINDS.map((kind) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = options.label(KIND_LABEL_KEY[kind]);
    b.addEventListener("click", (event) => {
      event.stopPropagation();
      current = kind;
      sync();
      options.onChange?.(kind);
    });
    node.append(b);
    return [kind, b] as const;
  });
  function sync(): void {
    for (const [kind, b] of buttons) {
      b.classList.toggle("on", kind === current);
      b.setAttribute("aria-pressed", String(kind === current));
    }
  }
  sync();
  return {
    node,
    value: () => current,
    set(kind) {
      current = kind;
      sync();
      options.onChange?.(kind);
    },
  };
}
