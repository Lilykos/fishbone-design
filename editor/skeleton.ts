// The editor's first paint: the toolbar's frame and a quiet loading line, drawn on the first tick of
// boot, before any worker round trip. mountCanvas replaces it (see remove()).
import type { ThemeColors } from "./styles";

export interface Skeleton {
  /** Shows the design the canvas will open on (the one used last), once storage has answered. */
  setName(name: string): void;
  remove(): void;
}

export function paintSkeleton(host: HTMLElement, colors: ThemeColors, loadingText: string): Skeleton {
  const root = document.createElement("div");
  root.dataset.testid = "design-canvas-skeleton";
  root.style.cssText =
    `position:absolute;inset:0;display:flex;flex-direction:column;background:${colors.surface0};color:${colors.foreground};` +
    "font:13px/1.4 var(--orca-font-sans,system-ui,sans-serif)";
  const bar = document.createElement("div");
  bar.style.cssText = `display:flex;align-items:center;gap:8px;padding:6px 10px;min-height:42px;box-sizing:border-box;flex:none;border-bottom:1px solid ${colors.border};background:${colors.surface1}`;
  const name = document.createElement("span");
  name.style.cssText = "max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500";
  bar.append(name);
  for (const width of [72, 28, 28, 28]) {
    const block = document.createElement("span");
    block.style.cssText = `width:${width}px;height:16px;border-radius:5px;background:${colors.surface2}`;
    bar.append(block);
  }
  const body = document.createElement("div");
  body.style.cssText = `flex:1;display:grid;place-items:center;color:${colors.foregroundMuted}`;
  const text = document.createElement("span");
  text.textContent = loadingText;
  body.append(text);
  root.append(bar, body);
  host.append(root);
  return {
    setName(value) {
      name.textContent = value;
    },
    remove() {
      root.remove();
    },
  };
}
