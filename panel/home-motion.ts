// Section entrance (UI guide §8): a section that appears fades in with a 12px rise and a 4px blur over 300ms. During the first
// second after the panel loads the sections stagger by 60ms each; later ones enter at once. The stylesheet owns the movement, so
// reduced motion (read live by the browser) turns it into a short fade. Nothing here loops: a hidden window just skips the frames.
const FIRST_LOAD_MS = 1000;
const STAGGER_MS = 60;
const started = Date.now();
const entered = new WeakSet<Element>();

/** Gives each section in `sections` that is on screen now and was not before its entrance; one that is hidden is forgotten, so it enters again when it returns. */
export function reveal(sections: readonly (Element | null | undefined)[]): void {
  const first = Date.now() - started < FIRST_LOAD_MS;
  let order = 0;
  for (const section of sections) {
    if (!section) continue;
    const node = section as HTMLElement;
    if (node.hidden || node.closest("[hidden]")) {
      entered.delete(node);
      continue;
    }
    if (entered.has(node)) {
      order += 1;
      continue;
    }
    entered.add(node);
    node.style.setProperty("--enter-delay", `${first ? order * STAGGER_MS : 0}ms`);
    node.classList.add("enter");
    const done = (event?: Event): void => {
      if (event && event.target !== node) return;
      node.classList.remove("enter");
      node.removeEventListener("animationend", done);
    };
    node.addEventListener("animationend", done);
    // A window that is not drawing never ends the animation: the class goes anyway.
    const timer = setTimeout(() => done(), 1200);
    (timer as { unref?: () => void }).unref?.();
    order += 1;
  }
}
