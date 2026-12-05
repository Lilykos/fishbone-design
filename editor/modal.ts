// What makes a dialog modal, shared by the send sheet and the new-design dialog (review U3): Tab and Shift+Tab cycle
// through every control in it (disclosure summaries and text boxes too, not only buttons), everything behind it is inert
// while it is open, Escape closes it, and focus goes back to the control that opened it. aria-modal alone does none of this.

const FOCUSABLE = 'a[href], button, select, textarea, input, summary, [tabindex]:not([tabindex="-1"])';

/** Whether a control can take focus now: not disabled, not hidden, and not inside a closed disclosure (its own summary excepted). */
function reachable(node: HTMLElement): boolean {
  if ((node as HTMLButtonElement).disabled || node.closest("[hidden], [inert]")) return false;
  for (let details = node.closest("details"); details; details = details.parentElement?.closest("details") ?? null) {
    const isSummary = node.tagName === "SUMMARY" && node.parentElement === details;
    if (!details.open && !isSummary) return false;
  }
  return true;
}

/** The dialog's Tab stops, in order. */
export function focusStops(dialog: HTMLElement): HTMLElement[] {
  return [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(reachable);
}

/** Keeps Tab and Shift+Tab inside `dialog`: from its last control to its first, and back. With none (all busy), on the dialog. */
export function cycleFocus(event: KeyboardEvent, dialog: HTMLElement): void {
  const stops = focusStops(dialog);
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first || !last) {
    event.preventDefault();
    dialog.focus();
    return;
  }
  const active = dialog.ownerDocument.activeElement;
  const outside = !dialog.contains(active);
  if (event.shiftKey && (active === first || active === dialog || outside)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || outside)) {
    event.preventDefault();
    first.focus();
  }
}

/** Makes everything in the document outside `node` inert; the returned function undoes it, leaving alone what was inert before. */
function inertOutside(node: HTMLElement): () => void {
  const made: Element[] = [];
  const body = node.ownerDocument.body;
  for (let at: Element = node; at !== body && at.parentElement; at = at.parentElement) {
    for (const sibling of at.parentElement.children) {
      if (sibling === at || sibling.hasAttribute("inert") || sibling.tagName === "SCRIPT" || sibling.tagName === "STYLE") continue;
      sibling.setAttribute("inert", "");
      made.push(sibling);
    }
  }
  return () => {
    for (const sibling of made) sibling.removeAttribute("inert");
  };
}

/**
 * Makes `veil` (holding `dialog`) modal until the returned release is called: the rest of the page inert, Tab kept inside,
 * Escape calls `onEscape`, and no key leaves it for the page behind. Release puts focus back on what had it when this was called, the control that opened it.
 */
export function holdModal(veil: HTMLElement, dialog: HTMLElement, onEscape: () => void): () => void {
  const trigger = veil.ownerDocument.activeElement as HTMLElement | null;
  const undo = inertOutside(veil);
  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") onEscape();
    else if (event.key === "Tab") cycleFocus(event, dialog);
    // Nothing typed here is for what is behind the dialog: not Undo, a tool or zoom key, nor the Escape that just closed it (RR2-3).
    event.stopPropagation();
  };
  veil.addEventListener("keydown", onKey);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    veil.removeEventListener("keydown", onKey);
    undo();
    if (trigger?.isConnected) trigger.focus?.();
  };
}
