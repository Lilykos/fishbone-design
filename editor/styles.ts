// Ported from paseo-design-canvas 0.4.1 (MIT, © 2026 961853266hyt).
import { COMMENT_CURSOR } from "./cursors";
import { PIN_COLORS } from "../shared/pin-colors";
import { startersCss } from "../shared/starters-ui";

/** The colors the canvas chrome uses; main.ts reads them from Orca's --orca-* variables. */
export interface ThemeColors {
  surface0: string;
  surface1: string;
  surface2: string;
  border: string;
  foreground: string;
  foregroundMuted: string;
  accent: string;
  accentForeground: string;
  statusSuccess: string;
  statusWarning: string;
  statusInfo: string;
  statusDanger: string;
}

/** Theme colors as CSS variables on the canvas root, so a theme switch restyles without a rebuild. */
export function applyTheme(root: HTMLElement, colors: ThemeColors): void {
  const vars: Record<string, string> = {
    "--dc-bg": colors.surface0,
    "--dc-surface": colors.surface1,
    "--dc-surface2": colors.surface2,
    "--dc-border": colors.border,
    "--dc-fg": colors.foreground,
    "--dc-muted": colors.foregroundMuted,
    "--dc-accent": colors.accent,
    "--dc-accent-fg": colors.accentForeground,
    "--dc-success": colors.statusSuccess,
    "--dc-warning": colors.statusWarning,
    "--dc-info": colors.statusInfo,
    "--dc-danger": colors.statusDanger,
  };
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
}

export const CANVAS_CSS = `
.dc-root { position: absolute; inset: 0; display: flex; flex-direction: column; background: var(--dc-bg); color: var(--dc-fg);
  font: 13px/1.4 var(--orca-font-sans, system-ui, -apple-system, "Segoe UI", sans-serif); overflow: hidden; outline: none;
  --dc-radius: var(--orca-radius, 6px); --dc-mono: var(--orca-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace); container-type: inline-size;
  --dc-ease-out: cubic-bezier(0.23, 1, 0.32, 1); --dc-ease-drawer: cubic-bezier(0.32, 0.72, 0, 1);
  /* Small text in a status colour uses its ink (the colour mixed 50% with the text colour), as everywhere in the fishbone family. */
  --dc-success-ink: color-mix(in srgb, var(--dc-success) 50%, var(--dc-fg)); --dc-warning-ink: color-mix(in srgb, var(--dc-warning) 50%, var(--dc-fg));
  --dc-info-ink: color-mix(in srgb, var(--dc-info) 50%, var(--dc-fg)); --dc-danger-ink: color-mix(in srgb, var(--dc-danger) 50%, var(--dc-fg));
  /* The family tokens the canvas shares with the panels (fishbone-tokens.css), built from the colours above. */
  --dc-divider: color-mix(in srgb, var(--dc-border) 75%, var(--dc-fg)); --dc-wash: color-mix(in srgb, var(--dc-accent) 6%, transparent);
  --dc-ring: var(--orca-ring, color-mix(in srgb, var(--dc-fg) 40%, var(--dc-bg)));
  --dc-opaque: linear-gradient(var(--dc-surface), var(--dc-surface)), var(--dc-bg);
  --dc-raised: 0 0 0 1px rgba(0,0,0,.06), 0 1px 2px -1px rgba(0,0,0,.06), 0 2px 4px rgba(0,0,0,.04);
  --dc-floating: 0 0 0 1px rgba(0,0,0,.08), 0 12px 40px rgba(0,0,0,.18); --dc-backdrop: rgba(0,0,0,.45); }
html.dark .dc-root { --dc-raised: 0 0 0 1px rgba(255,255,255,.08); --dc-floating: 0 0 0 1px rgba(255,255,255,.08), 0 12px 40px rgba(0,0,0,.45); }
.dc-root * { box-sizing: border-box; }
.dc-root button { font: inherit; color: inherit; }
.dc-root .dc-btn { font-size: 12px; line-height: 16px; }
.dc-toolbar { position: relative; z-index: 5; display: flex; align-items: center; gap: 8px; padding: 0 8px 0 10px; flex: none; height: 44px; overflow-x: clip;
  background: linear-gradient(180deg, var(--dc-wash), transparent), var(--dc-bg); box-shadow: inset 0 -1px 0 var(--dc-divider); }
.dc-sep { width: 1px; align-self: stretch; margin: 4px 2px; background: var(--dc-border); }
/* The state pill is a family pill (guide 5.6): 11/16 bold, an icon, the state recipe (guide 3.2), fully round. The facts beside it are plain muted text. */
.dc-pill { --t: var(--dc-muted); display: inline-flex; align-items: center; gap: 4px; padding: 1px 7px 1px 6px; border-radius: 999px; font-size: 11px; line-height: 16px; font-weight: 700;
  letter-spacing: .2px; white-space: nowrap; flex: none; background: color-mix(in srgb, var(--t) 14%, var(--dc-bg)); color: color-mix(in srgb, var(--t) 50%, var(--dc-fg));
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--t) 32%, transparent); }
.dc-pill[hidden] { display: none; }
.dc-pill svg { width: 12px; height: 12px; flex: none; }
.dc-pill[data-tone="needs"] { --t: var(--dc-warning); }
.dc-pill[data-tone="live"] { --t: var(--dc-info); }
.dc-pill[data-tone="done"] { --t: var(--dc-success); }
.dc-pill[data-tone="danger"] { --t: var(--dc-danger); }
.dc-pill[data-tone="quiet"] { background: none; color: var(--dc-muted); box-shadow: inset 0 0 0 1px var(--dc-border); }
.dc-pill[data-tone="live"] svg { animation: dc-rot 1s linear infinite; }
.dc-chip { padding: 0; background: none; box-shadow: none; border-radius: 0; font-size: 12px; line-height: 18px; font-weight: 400; letter-spacing: 0; color: var(--dc-muted); font-variant-numeric: tabular-nums; }
/* The tools: a floating dock at the bottom centre of the canvas. */
.dc-stage { position: relative; flex: 1; display: flex; min-width: 0; }
.dc-dock { position: absolute; left: calc((100% - var(--dc-covered, 0px)) / 2); bottom: 16px; transform: translateX(-50%); z-index: 5; display: flex; align-items: center; gap: 2px; padding: 4px;
  border-radius: 12px; background: var(--dc-opaque); box-shadow: var(--dc-floating); }
/* Family icon buttons (guide 5.7): 28 px, ghost, muted; the selected tool takes the accent, as a selected tab does. */
.dc-dock .dc-btn { height: 28px; width: 28px; border-radius: 6px; color: var(--dc-muted); }
.dc-dock .dc-btn:hover:not(:disabled) { color: var(--dc-fg); }
.dc-dock .dc-btn.dc-on, .dc-dock .dc-btn.dc-on:hover:not(:disabled) { background: var(--dc-accent); color: var(--dc-accent-fg); border-color: transparent; }
.dc-dock .dc-btn.dc-icon.dc-zoom { width: auto; min-width: 46px; padding: 0 4px; font-size: 12px; font-weight: 600; color: var(--dc-fg); }
.dc-dock .dc-sep { align-self: auto; height: 16px; margin: 0 4px; }
.dc-dock .dc-btn[data-tip]::after { top: auto; bottom: calc(100% + 8px); }
.dc-dock[data-warm] .dc-btn[data-tip]:hover::after { transition-delay: 0s; transition-duration: 0s; }
.dc-unloaded .dc-dock { opacity: .5; }
.dc-dock-away .dc-dock { opacity: 0; pointer-events: none; }
.dc-head-zoom[hidden] { display: none; }
.dc-dock[data-compact] .dc-step { display: none; }
.dc-dock[data-compact="2"] .dc-guides-sep, .dc-dock[data-compact="2"] .dc-guides, .dc-dock[data-compact="3"] .dc-guides-sep, .dc-dock[data-compact="3"] .dc-guides { display: none; }
.dc-dock[data-compact="3"] [data-tool="hand"], .dc-dock[data-compact="3"] [data-tool="preview"] { display: none; }
.dc-spacer { flex: 1; }
/* Keyboard focus and press feedback. The ring follows Orca's; the press scales the content, so a tooltip stays put. */
.dc-root :is(button, select, input, summary):not(.dc-menu-pick, .dc-switch input, .dc-input, .dc-textarea, .dc-menu-field, .dc-menu-filter):focus-visible { outline: 2px solid Highlight; outline-offset: 1px; }
.dc-btn, .dc-tab, .dc-segment, .dc-picker { transition: background-color .12s ease, transform .12s cubic-bezier(.23, 1, .32, 1); }
.dc-btn svg, .dc-btn .dc-label { transition: transform .12s cubic-bezier(.23, 1, .32, 1); }
.dc-btn:not([data-tip]):active:not(:disabled), .dc-tab:active, .dc-segment:active { transform: scale(.97); }
.dc-btn[data-tip]:active:not(:disabled) svg, .dc-btn[data-tip]:active:not(:disabled) .dc-label { transform: scale(.94); }
@media (prefers-reduced-motion: reduce) { .dc-btn, .dc-tab, .dc-segment, .dc-picker, .dc-btn svg { transition: none; }
  /* The same selectors as the press rules above, so these are as specific and win. */
  .dc-btn:not([data-tip]):active:not(:disabled), .dc-tab:active, .dc-segment:active { transform: none; }
  .dc-btn[data-tip]:active:not(:disabled) svg, .dc-btn[data-tip]:active:not(:disabled) .dc-label { transform: none; } }
.dc-btn { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: 6px; font-size: 12px; line-height: 16px;
  border: 1px solid transparent; background: transparent; cursor: pointer; white-space: nowrap; }
.dc-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--dc-fg) 6%, transparent); }
.dc-btn:disabled { opacity: .5; cursor: default; }
.dc-btn.dc-on, .dc-btn.dc-on:hover:not(:disabled) { background: var(--dc-surface2); color: var(--dc-fg); }
.dc-btn.dc-primary { background: var(--dc-accent); color: var(--dc-accent-fg); font-weight: 600; }
.dc-btn.dc-primary:hover:not(:disabled) { background: var(--dc-accent); opacity: .85; }
.dc-btn.dc-icon { width: 28px; padding: 0; justify-content: center; }
.dc-btn[data-tip] { position: relative; }
.dc-btn[data-tip]::after { content: attr(data-tip); position: absolute; top: calc(100% + 6px); left: 50%; transform: translateX(-50%);
  padding: 4px 8px; border-radius: var(--dc-radius); background: var(--dc-fg); color: var(--dc-bg); font-size: 12px; font-weight: 500; line-height: 16px;
  white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity 0.08s; z-index: 40; box-shadow: 0 4px 12px rgba(0,0,0,.2); }
.dc-btn[data-tip][data-key]::after { content: attr(data-tip) "\\00a0\\00a0\\00a0" attr(data-key); }
.dc-btn[data-tip]:hover::after, .dc-btn[data-tip]:focus-visible::after { opacity: 1; transition-delay: 0.4s; }
/* Warm: just after one tooltip showed, the next appears at once. */
.dc-toolbar[data-warm] .dc-btn[data-tip]:hover::after { transition-delay: 0s; transition-duration: 0s; }
.dc-toolbar > .dc-btn:last-child[data-tip]::after { left: auto; right: 0; transform: none; }
.dc-btn.dc-collapsible[data-tip]::after { display: none; }
.dc-popover .dc-btn[data-tip]::after { left: auto; right: 0; transform: none; }
.dc-btn svg { width: 15px; height: 15px; flex: none; }
.dc-picker { flex: 0 1 auto; max-width: clamp(96px, 34cqw, 280px); display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 4px 6px; margin-left: -2px; border-radius: 6px;
  border: 0; background: transparent; color: var(--dc-fg); font: inherit; font-size: 13px; line-height: 18px; cursor: pointer; }
.dc-picker:hover, .dc-picker.dc-on { background: var(--dc-surface2); }
.dc-picker[hidden] { display: none; }
.dc-picker-label { flex: 0 1 auto; min-width: 0; font-weight: 600; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dc-picker svg { width: 14px; height: 14px; flex: none; color: var(--dc-muted); }
.dc-menu { position: absolute; z-index: 25; min-width: 232px; max-width: 320px; max-height: 60%; overflow: auto; padding: 4px; border-radius: 8px;
  background: var(--dc-opaque); box-shadow: var(--dc-floating); font-size: 12px; line-height: 18px;
  transform-origin: top left; animation: dc-pop 120ms var(--dc-ease-out) both; }
/* One grid for every row: 4px menu padding, 8px row inset, a 16px icon column, 8px gap, then the name. */
.dc-menu-item { position: relative; display: flex; align-items: center; min-height: 28px; border-radius: 4px; }
.dc-menu-item:hover, .dc-menu-item:focus-within { background: color-mix(in srgb, var(--dc-fg) 8%, var(--dc-surface)); }
.dc-menu-pick { flex: 1; min-width: 0; min-height: 28px; display: flex; align-items: center; gap: 8px; padding: 5px 8px; border: 0; border-radius: 4px;
  background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; outline: none; }
.dc-menu-pick:focus-visible { outline: 2px solid Highlight; outline-offset: -2px; }
.dc-menu-icon { width: 16px; height: 16px; flex: none; display: grid; place-items: center; color: var(--dc-muted); }
.dc-current .dc-menu-icon { color: var(--dc-accent); }
.dc-menu-icon svg { width: 16px; height: 16px; display: block; }
#dc-design-menu { min-width: 360px; }
/* A design in the picker: a small thumbnail of its first page, its name, then its state tag or how long ago it changed. */
.dc-menu-thumb { position: relative; flex: none; width: 36px; height: 24px; margin: 2px 0; overflow: hidden; border-radius: 4px; background: var(--dc-surface2); box-shadow: inset 0 0 0 1px var(--dc-border); pointer-events: none; }
.dc-menu-thumb iframe { position: absolute; top: 0; border: 0; background: #fff; transform-origin: top left; opacity: 0; transition: opacity 150ms linear; pointer-events: none; }
.dc-menu-thumb iframe.dc-on { opacity: 1; }
.dc-menu-age { flex: none; margin-left: 8px; font-size: 11px; line-height: 16px; color: var(--dc-muted); font-variant-numeric: tabular-nums; }
.dc-menu-tag { flex: none; margin-left: 8px; padding: 0 6px; border-radius: 999px; font-size: 11px; line-height: 16px; font-weight: 700; letter-spacing: .2px; white-space: nowrap; }
.dc-tag-warning { color: var(--dc-warning-ink); background: color-mix(in srgb, var(--dc-warning) 16%, var(--dc-surface)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dc-warning) 40%, transparent); }
.dc-tag-info { color: var(--dc-info-ink); background: color-mix(in srgb, var(--dc-info) 14%, var(--dc-surface)); }
.dc-tag-danger { color: var(--dc-danger-ink); background: color-mix(in srgb, var(--dc-danger) 14%, var(--dc-surface)); }
.dc-menu-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dc-menu-filter { position: sticky; top: -4px; z-index: 1; width: 100%; height: 28px; margin: -4px 0 4px; padding: 0 8px; border: 0; border-bottom: 1px solid var(--dc-border);
  border-radius: 6px 6px 0 0; background: var(--dc-surface); color: var(--dc-fg); font: inherit; box-sizing: border-box; }
.dc-menu-filter:focus { outline: none; box-shadow: inset 0 -1.5px 0 var(--dc-accent); }
.dc-menu-foot { position: sticky; bottom: -4px; z-index: 1; margin: 4px -4px -4px; padding: 4px; border-top: 1px solid var(--dc-border); background: var(--dc-opaque); border-radius: 0 0 8px 8px; }
.dc-current .dc-menu-title { font-weight: 600; }
.dc-menu-actions { display: flex; gap: 2px; margin-right: 4px; opacity: 0; }
.dc-menu-item.dc-current .dc-menu-actions { opacity: .55; }
.dc-menu-item:hover .dc-menu-actions, .dc-menu-item:focus-within .dc-menu-actions, .dc-menu-item.dc-open .dc-menu-actions { opacity: 1; }
.dc-menu-item.dc-open { background: color-mix(in srgb, var(--dc-fg) 8%, var(--dc-surface)); }
.dc-menu-item.dc-open .dc-more { background: var(--dc-border); color: var(--dc-fg); }
.dc-menu-item.dc-open .dc-more::after { opacity: 0; }
.dc-menu.dc-row-menu { min-width: 168px; z-index: 26; animation-duration: 100ms; }
.dc-menu-danger .dc-menu-pick, .dc-menu-danger .dc-menu-icon { color: var(--dc-danger); }
.dc-btn.dc-act { width: 24px; height: 24px; color: var(--dc-muted); }
.dc-btn.dc-act svg { width: 14px; height: 14px; }
.dc-btn.dc-act:hover:not(:disabled) { background: var(--dc-border); color: var(--dc-fg); }
.dc-btn.dc-act-danger:hover:not(:disabled) { color: var(--dc-danger); }
.dc-menu .dc-btn[data-tip]::after { left: auto; right: 0; transform: none; }
/* Renaming: the field starts where the name was. */
.dc-menu-item.dc-renaming { gap: 8px; padding: 0 8px; background: var(--dc-surface2); }
.dc-menu-field { flex: 1; min-width: 0; height: 24px; margin: 0 -6px; padding: 0 5px; border: 1px solid var(--dc-accent); border-radius: 5px;
  background: var(--dc-bg); color: var(--dc-fg); font: inherit; font-weight: 600; outline: none;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dc-accent) 18%, transparent); }
/* Deleting: the row asks. */
.dc-menu-item.dc-asking { gap: 8px; padding: 0 4px 0 8px; background: color-mix(in srgb, var(--dc-danger) 10%, var(--dc-surface)); }
.dc-asking .dc-menu-icon, .dc-asking .dc-menu-title { color: var(--dc-danger); }
.dc-btn.dc-mini { height: 24px; padding: 0 8px; font-size: 12px; color: var(--dc-fg); }
.dc-btn.dc-mini:hover:not(:disabled) { background: color-mix(in srgb, var(--dc-fg) 8%, transparent); color: var(--dc-fg); }
.dc-btn.dc-mini-danger { background: var(--dc-danger); color: #fff; font-weight: 600; }
.dc-btn.dc-mini-danger:hover:not(:disabled) { background: var(--dc-danger); color: #fff; filter: brightness(1.08); }
.dc-menu-sep { height: 1px; margin: 4px -4px; background: var(--dc-border); }
/* A heading in a menu is a fact label (guide 5.4): 9.5px, bold, capitals, muted. */
.dc-menu-head { padding: 8px 8px 2px; font-size: 9.5px; line-height: 14px; font-weight: 600; letter-spacing: .4px; text-transform: uppercase; color: var(--dc-muted); }
.dc-menu-meta { flex: none; margin-left: auto; color: var(--dc-muted); font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.dc-menu-item:hover :is(.dc-menu-meta, .dc-menu-sub), .dc-menu-item:focus-within :is(.dc-menu-meta, .dc-menu-sub) { color: var(--dc-fg); }
.dc-menu-sub { color: var(--dc-muted); font-size: 11px; }
.dc-menu-new { color: var(--dc-fg); }
.dc-btn.dc-danger { background: var(--dc-danger); color: #fff; }
.dc-btn.dc-danger:hover:not(:disabled) { background: var(--dc-danger); filter: brightness(1.08); }
.dc-board-label .dc-count { display: inline-grid; place-items: center; min-width: 17px; height: 17px; padding: 0 5px; border-radius: 9px;
  background: #0d99ff; color: #fff; font-size: 10.5px; font-weight: 700; line-height: 1; opacity: 0; transform: scale(.6); transition: opacity .14s, transform .14s; }
.dc-board-label .dc-count.dc-on { opacity: 1; transform: none; }
.dc-select { height: 28px; max-width: 260px; padding: 0 8px; border-radius: var(--dc-radius); border: 1px solid var(--dc-border);
  background: var(--dc-bg); color: var(--dc-fg); font: inherit; }
.dc-btn.dc-icon.dc-zoom { width: auto; min-width: 48px; padding: 0 6px; justify-content: center; font-variant-numeric: tabular-nums; color: var(--dc-muted); }
.dc-btn.dc-icon.dc-zoom:hover:not(:disabled) { color: var(--dc-fg); }
.dc-badge { position: absolute; top: -3px; right: -3px; display: grid; place-items: center; min-width: 15px; height: 15px; padding: 0 4px; border-radius: 999px;
  background: var(--dc-accent); color: var(--dc-accent-fg); font-size: 9.5px; font-weight: 700; line-height: 15px; font-variant-numeric: tabular-nums; pointer-events: none; box-shadow: 0 0 0 2px var(--dc-bg); }
.dc-badge:empty { display: none; }
/* The pill already says the agent is revising: the header's own status line steps aside. */
.dc-toolbar:has(.dc-pill[data-tone="live"]:not([hidden])) .dc-status { display: none; }
.dc-status { min-width: 150px; justify-content: flex-end; max-width: 320px; overflow: hidden; text-overflow: ellipsis; display: inline-flex; align-items: center; gap: 6px; color: var(--dc-muted); white-space: nowrap; }
.dc-status-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.dc-dot { flex: none; width: 8px; height: 8px; border-radius: 4px; background: var(--dc-info); animation: dc-pulse 1.6s ease-in-out infinite; }
@keyframes dc-pulse { 50% { opacity: .3; } }
/* The status dot stops pulsing while the editor is in the background (canvas.ts sets dc-hidden). */
.dc-root.dc-hidden .dc-dot { animation-play-state: paused; }
.dc-dot.dc-still { animation: none; background: var(--dc-muted); }
.dc-dot.dc-still.dc-success { background: var(--dc-success); }
.dc-dot.dc-still.dc-warning { background: var(--dc-warning); }
.dc-review { display: flex; flex: 0 1 auto; align-items: center; gap: 2px 6px; min-width: 0; font-size: 12px; color: var(--dc-muted); }
.dc-review:empty { display: none; }
/* A narrow canvas: the sentence wraps inside its own space and the Review button stays whole at the end of the line. */
.dc-review > span { flex: 0 1 auto; min-width: 0; }
.dc-review > .dc-btn { flex: none; }
/* The generic .dc-mini is a 22px square for icons; the Review button is a word. */
.dc-review .dc-btn.dc-mini { width: auto; height: 24px; padding: 0 8px; white-space: nowrap; }
.dc-new { padding: 0 5px; border-radius: calc(var(--dc-radius) + 2px); font-size: 10px; font-weight: 600; color: var(--dc-accent-fg); background: var(--dc-accent); }
.dc-check-mark { color: var(--dc-success); }
.dc-btn.dc-primary.dc-success { background: var(--dc-success); }
.dc-btn.dc-primary { transition: background-color 150ms; }
.dc-item.dc-flash { animation: dc-flash 600ms ease-out; }
@keyframes dc-flash { from { box-shadow: 0 0 0 2px color-mix(in srgb, var(--dc-accent) 35%, transparent); } to { box-shadow: 0 0 0 2px transparent; } }
[data-round].dc-round-flash { animation: dc-flash 900ms ease-out; border-radius: var(--dc-radius); }
@media (prefers-reduced-motion: reduce) { .dc-item.dc-flash, .dc-dot, [data-round].dc-round-flash { animation: none; } [data-round].dc-round-flash { box-shadow: 0 0 0 2px color-mix(in srgb, var(--dc-accent) 35%, transparent); } }
.dc-body { position: relative; flex: 1; display: flex; min-height: 0; }
.dc-viewport { position: relative; flex: 1; overflow: hidden; cursor: default; touch-action: none;
  background-color: var(--dc-bg);
  background-image: radial-gradient(circle, color-mix(in srgb, var(--dc-muted) 28%, transparent) 1px, transparent 1px);
  background-size: 20px 20px; background-position: 0 0; }
.dc-root[data-mode="comment"] .dc-viewport { cursor: ${COMMENT_CURSOR}; }
.dc-viewport.dc-grab { cursor: grab; }
.dc-viewport.dc-grabbing { cursor: grabbing; }
.dc-world { position: absolute; left: 0; top: 0; transform-origin: 0 0; }
.dc-world.dc-panning iframe { pointer-events: none; }
.dc-board { position: absolute; }
.dc-board-label { position: absolute; left: 0; bottom: 100%; white-space: nowrap; color: var(--dc-muted); font-size: 12px; line-height: 18px;
  transform-origin: 0 100%; padding: 0 4px 6px; border-radius: 4px; display: flex; gap: 8px; align-items: baseline; cursor: pointer; }
.dc-group-head { position: absolute; height: 20px; line-height: 20px; transform-origin: 0 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  font-size: 13px; font-weight: 600; color: var(--dc-fg); letter-spacing: .01em; pointer-events: none; padding: 0 4px; }
.dc-board-label:hover, .dc-board-label:focus-within { color: var(--dc-fg); background: var(--dc-surface2); }
.dc-board-label.dc-label-off { padding: 0; gap: 0; }
.dc-board-label [hidden] { display: none !important; }
/* "Changed" is news, not a demand: a neutral family chip (guide 5.6) with the 5px "something new" dot, not amber. */
.dc-changed { display: inline-flex; align-items: center; gap: 4px; font-size: 11px; line-height: 16px; font-weight: 700; letter-spacing: .2px; padding: 0 6px; border-radius: 999px; align-self: center;
  background: var(--dc-bg); color: var(--dc-fg); box-shadow: inset 0 0 0 1px var(--dc-border); }
.dc-changed::before { content: ""; width: 5px; height: 5px; border-radius: 50%; background: var(--dc-warning-ink); flex: none; }
/* "1 of 3": quiet text, since the group's own heading above the row already names the group. */
.dc-variant-pos { font-size: 11px; line-height: 18px; color: var(--dc-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.dc-board-name { font: inherit; font-weight: 500; color: var(--dc-fg); background: none; border: 0; padding: 0; margin: 0; cursor: inherit; border-radius: 3px; }
.dc-board-name:focus-visible, .dc-board-reload:focus-visible, .dc-board-size:focus-visible { outline: 2px solid Highlight; outline-offset: 1px; }
.dc-board-size { font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; border-radius: 3px; }
.dc-board-size:hover, .dc-board-size[aria-expanded="true"] { color: var(--dc-fg); text-decoration: underline; text-underline-offset: 2px; }
.dc-root[data-mode="move"] .dc-board-label::before { content: ""; flex: none; align-self: center; width: 6px; height: 9px; opacity: .6;
  background: radial-gradient(circle, currentColor 0.9px, transparent 1.2px) 0 0 / 3px 3px; }
.dc-board-status { display: inline-flex; align-items: center; gap: 6px; color: var(--dc-warning-ink); }
.dc-board-status.dc-broken { color: var(--dc-danger-ink); }
.dc-board-status svg, .dc-board-reload-icon svg { width: 14px; height: 14px; flex: none; }
.dc-board-reload { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 6px; border-radius: 4px; border: 1px solid var(--dc-border);
  background: var(--dc-surface); color: var(--dc-fg); font: inherit; font-size: 12px; cursor: pointer; }
.dc-board-reload:hover { background: var(--dc-surface2); }
.dc-board-reload[aria-busy="true"] { cursor: progress; color: var(--dc-muted); }
.dc-board-reload.dc-icon-only { color: var(--dc-danger); }
.dc-board-loading { display: none; position: absolute; inset: 0; border-radius: 2px; pointer-events: none;
  background: linear-gradient(90deg, var(--dc-surface) 25%, var(--dc-surface2) 50%, var(--dc-surface) 75%) 0 0 / 200% 100%;
  animation: dc-shimmer 1.2s linear infinite; }
.dc-board.dc-loading .dc-board-loading { display: block; }
@keyframes dc-shimmer { from { background-position: 100% 0; } to { background-position: -100% 0; } }
@media (prefers-reduced-motion: reduce) { .dc-board-loading { animation: none; } }
.dc-board-frame { display: block; border: 0; background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.12), 0 8px 24px rgba(0,0,0,.10);
  border-radius: 2px; }
.dc-root[data-mode="move"] .dc-board-label { cursor: move; }
.dc-root[data-mode="hand"] .dc-board-label { cursor: grab; }
/* The focus ring fades in and out: canvas.ts drops .dc-focus 300 ms before the outline is gone. */
/* The width handle: a strip over the right edge that keeps its size on screen at any zoom, with a grip that shows on hover and focus. */
.dc-board-resize { position: absolute; top: 0; bottom: 0; right: calc(-8px / var(--dc-zoom, 1)); width: calc(16px / var(--dc-zoom, 1)); z-index: 2;
  cursor: ew-resize; touch-action: none; display: grid; place-items: center; outline: none; }
.dc-board-resize[hidden] { display: none; }
.dc-board-resize::before { content: ""; width: calc(6px / var(--dc-zoom, 1)); height: min(calc(48px / var(--dc-zoom, 1)), 40%); border-radius: 999px;
  background: var(--dc-accent); box-shadow: 0 0 0 calc(1.5px / var(--dc-zoom, 1)) var(--dc-bg); opacity: 0; transition: opacity 120ms ease; }
.dc-board:hover .dc-board-resize::before, .dc-board-resize:focus-visible::before, .dc-board.dc-resizing .dc-board-resize::before { opacity: 1; }
.dc-board-resize:focus-visible::after { content: ""; position: absolute; inset: 0 calc(5px / var(--dc-zoom, 1)); border-radius: 2px; outline: 2px solid Highlight; outline-offset: calc(2px / var(--dc-zoom, 1)); }
.dc-board-readout { position: absolute; top: 0; left: calc(100% + 12px / var(--dc-zoom, 1)); transform-origin: 0 0; transform: scale(calc(1 / var(--dc-zoom, 1))); z-index: 2;
  padding: 2px 8px; border-radius: 6px; font-size: 12px; line-height: 18px; font-weight: 600; white-space: nowrap; pointer-events: none;
  background: var(--dc-surface); color: var(--dc-fg); box-shadow: inset 0 0 0 1px var(--dc-border), 0 2px 8px rgba(0,0,0,.18); }
.dc-board-readout[hidden] { display: none; }
@media (prefers-reduced-motion: reduce) { .dc-board-resize::before { transition: none; } }
.dc-board-frame { outline: 2px solid transparent; outline-offset: 2px; transition: outline-color 300ms ease; }
.dc-board.dc-focus .dc-board-frame { outline-color: var(--dc-accent); }
/* The look at the pages before a round: boards that differ from now keep a warm ring, and their label's tag says how; nothing else on them is live. */
.dc-looking .dc-board.dc-differs .dc-board-frame { outline: calc(2px / var(--dc-zoom, 1)) solid var(--dc-warning); outline-offset: calc(3px / var(--dc-zoom, 1)); }
.dc-board-error { position: absolute; inset: 0; display: grid; place-items: center; text-align: center;
  background: color-mix(in srgb, var(--dc-fg) 4%, var(--dc-surface)); color: var(--dc-danger-ink, var(--dc-danger)); border: 1px dashed var(--dc-border); font-size: 13px; line-height: 18px;
  overflow: hidden; overflow-wrap: anywhere; }
/* The message keeps its size on screen whatever the zoom, as the labels do: drawn with the page, it was a few pixels tall
   at Fit and nobody could read why the page is missing. Its box is the board's width on screen, then scaled back. */
.dc-board-error.dc-tiny .dc-board-error-text { display: none; }
.dc-board-error-text { box-sizing: border-box; width: calc(100% * var(--dc-zoom, 1)); padding: 12px; transform: scale(calc(1 / var(--dc-zoom, 1))); }
.dc-banner { display: flex; align-items: center; gap: 8px; margin: 8px; padding: 8px 8px 8px 12px; border-radius: var(--dc-radius); background: color-mix(in srgb, var(--dc-danger) 14%, var(--dc-surface));
  color: var(--dc-fg); border: 1px solid color-mix(in srgb, var(--dc-danger) 40%, transparent); position: absolute; left: 0; right: 0; top: 0; z-index: 3; }
.dc-banner-icon { display: grid; flex: none; color: var(--dc-danger); }
.dc-banner-icon svg { width: 16px; height: 16px; }
.dc-banner-text { flex: 1; min-width: 0; overflow-wrap: anywhere; max-height: 4.2em; overflow: auto; }
.dc-banner .dc-btn { flex: none; }
.dc-empty { position: absolute; inset: 0; display: grid; place-items: center; padding: 24px; z-index: 2; }
.dc-start { width: min(640px, 100%); text-align: center; }
.dc-start-mark { display: block; margin: 0 auto; width: 40px; height: 40px; color: var(--dc-accent); }
.dc-start-mark svg { width: 100%; height: 100%; }
.dc-start h2 { margin: 12px 0 4px; font-size: 18px; font-weight: 600; letter-spacing: -.015em; }
.dc-start p { margin: 0 auto 20px; max-width: 46ch; color: var(--dc-muted); }
.dc-lane { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 0; padding: 0; list-style: none; text-align: left; }
.dc-lane li { padding: 12px; border-radius: 10px; background: var(--dc-surface); border: 1px solid var(--dc-border); }
.dc-lane-n { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; background: var(--dc-surface2); font-size: 12px; font-weight: 600; margin-bottom: 8px; }
.dc-lane b { display: block; font-weight: 600; margin-bottom: 2px; }
.dc-lane li > span:last-child { font-size: 12px; color: var(--dc-muted); }
.dc-cta { margin-top: 20px; display: inline-flex; gap: 8px; }
.dc-btn.dc-big { height: 32px; padding: 0 14px; border-radius: 7px; }
.dc-btn.dc-outline { border-color: var(--dc-border); background: var(--dc-surface2); }
@container (max-width: 560px) { .dc-lane { grid-template-columns: 1fr; } }
.dc-card { width: min(560px, 100%); padding: 24px; border-radius: 12px; background: var(--dc-opaque); border: 0;
  box-shadow: 0 12px 32px rgba(0,0,0,.18); }
.dc-card h2 { margin: 0 0 6px; font-size: 16px; }
.dc-card p { margin: 0 0 12px; color: var(--dc-muted); font-size: 13px; }
.dc-seg { display: flex; gap: 2px; padding: 2px; border-radius: 7px; background: var(--dc-surface2); margin-bottom: 8px; }
.dc-seg button { flex: 1; border: 0; border-radius: 5px; padding: 4px 6px; background: transparent; color: var(--dc-muted); font: inherit; cursor: pointer; }
.dc-seg button.on { background: var(--dc-bg); color: var(--dc-fg); box-shadow: 0 0 0 1px var(--dc-border); }
.dc-btn.dc-ghost { background: transparent; border-color: transparent; color: var(--dc-fg); }
.dc-spin { width: 14px; height: 14px; border-radius: 50%; border: 2px solid currentColor; border-right-color: transparent; animation: dc-rot .8s linear infinite; }
@keyframes dc-rot { to { transform: rotate(360deg); } }
.dc-waiting { position: absolute; top: 12px; left: 50%; transform: translateX(-50%); z-index: 2; width: min(360px, calc(100% - 24px)); pointer-events: none; }
.dc-waiting.dc-waiting-alone { top: 50%; transform: translate(-50%, -50%); width: min(480px, calc(100% - 48px)); }
.dc-skel { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 14px 16px; border-radius: calc(var(--dc-radius) + 4px); background: var(--dc-surface2);
  border: 1px dashed var(--dc-border); color: var(--dc-muted); text-align: center; }
.dc-waiting-alone .dc-skel { aspect-ratio: 16 / 10; padding: 24px; }
.dc-skel .dc-dot { flex: none; }
.dc-none .dc-side, .dc-none .dc-chip, .dc-none .dc-toolbar > .dc-btn, .dc-none .dc-dock .dc-zoom { display: none; }
.dc-unloaded .dc-dock { pointer-events: none; }
.dc-waiting.dc-waiting-slow { pointer-events: auto; z-index: 3; }
.dc-waiting-slow .dc-skel { flex-wrap: wrap; }
/* Reduced motion: the busy ring holds still, as the panel's working mark does. */
@media (prefers-reduced-motion: reduce) { .dc-spin { animation: none; } }
.dc-textarea { width: 100%; min-height: 96px; resize: vertical; padding: 8px 10px; border-radius: 6px; border: 0; box-shadow: inset 0 0 0 1px var(--orca-input, var(--dc-border));
  background: var(--dc-bg); color: var(--dc-fg); font: inherit; font-size: 12px; line-height: 18px; outline: none; }
.dc-textarea:focus { box-shadow: inset 0 0 0 1px var(--dc-ring), 0 0 0 2px color-mix(in srgb, var(--dc-ring) 35%, transparent); }
.dc-row { display: flex; gap: 8px; justify-content: flex-end; align-items: center; margin-top: 10px; }
.dc-hint { color: var(--dc-muted); font-size: 12px; margin-right: auto; }
.dc-modal { position: absolute; inset: 0; z-index: 20; display: grid; place-items: center; background: var(--dc-backdrop); padding: 24px;
  animation: dc-fade 120ms linear both; }
.dc-modal > .dc-card { animation: dc-rise 180ms var(--dc-ease-out) both; }
.dc-modal.dc-leaving { animation: dc-fade-out 100ms linear both; }
.dc-popover { position: absolute; z-index: 10; width: 300px; max-height: calc(100% - 16px); display: flex; flex-direction: column; box-sizing: border-box;
  padding: 10px; border-radius: 8px; background: var(--dc-opaque);
  box-shadow: var(--dc-floating); transition: box-shadow 120ms ease-out;
  transform-origin: left top; animation: dc-pop 140ms var(--dc-ease-out) both; }
/* Flipped above its anchor, it grows from the bottom edge. */
.dc-popover[data-side="above"] { transform-origin: left bottom; }
.dc-popover.dc-pulse { box-shadow: 0 0 0 2px var(--dc-accent), 0 12px 40px rgba(0,0,0,.25); }
.dc-popover > * { flex: none; }
.dc-popover > .dc-popover-body, .dc-popover > .dc-resolution { flex: 0 1 auto; min-height: 0; max-height: 40%; overflow: auto; overflow-wrap: anywhere; }
.dc-popover-head > span:not(.dc-num):not(.dc-spacer) { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dc-popover-sub { margin: -2px 0 6px; color: var(--dc-muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dc-btn.dc-danger-hover:hover:not(:disabled) { color: var(--dc-danger); }
.dc-popover .dc-textarea { min-height: 72px; }
.dc-popover-head { display: flex; gap: 6px; align-items: center; margin-bottom: 6px; color: var(--dc-muted); font-size: 12px; }
.dc-popover-head b { color: var(--dc-fg); font-weight: 600; }
/* The new-comment popover leads with its place as a fact label; its name stays for screen readers. */
.dc-popover-head > b:first-child:has(+ .dc-popover-where) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
/* A new comment's place reads as a fact label: the artboard, in capitals. */
.dc-popover-where { flex: 1; font-size: 9.5px; line-height: 14px; font-weight: 600; letter-spacing: .4px; text-transform: uppercase; }
.dc-popover-head > .dc-mini { flex: none; margin: -4px 0; }
.dc-popover-head > .dc-mini:first-of-type { margin-left: auto; }
.dc-popover-body { white-space: pre-wrap; margin: 4px 0 8px; }
/* Pictures on a comment: thumbnails in the composer, the popover and the thread; a click shows one larger. */
.dc-pics { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 0; }
.dc-popover > .dc-pics:not(:last-child) { margin-bottom: 8px; }
.dc-pic { position: relative; }
.dc-pic-open { width: 56px; height: 56px; padding: 0; border: 0; border-radius: 6px; overflow: hidden; background: color-mix(in srgb, var(--dc-fg) 6%, var(--dc-bg));
  box-shadow: inset 0 0 0 1px var(--dc-border); cursor: zoom-in; display: grid; place-items: center; color: var(--dc-muted); }
.dc-pic-open img { width: 100%; height: 100%; object-fit: cover; display: block; }
.dc-pic-open svg { width: 18px; height: 18px; }
.dc-pic-open.dc-pic-broken { cursor: default; }
.dc-pic-open:focus-visible { outline: 2px solid Highlight; outline-offset: 1px; }
.dc-pic-x.dc-btn.dc-icon.dc-mini { position: absolute; top: -6px; right: -6px; width: 18px; height: 18px; border-radius: 50%; background: var(--dc-opaque); color: var(--dc-fg);
  box-shadow: 0 0 0 1px var(--dc-border), 0 1px 3px rgba(0,0,0,.25); }
.dc-pic-x svg { width: 11px; height: 11px; }
.dc-pic-x[data-tip]::after { display: none; }
.dc-pic-msg { margin-top: 6px; color: var(--dc-danger); font-size: 12px; line-height: 16px; }
.dc-pic-msg:empty { display: none; }
.dc-pic-over .dc-textarea { box-shadow: inset 0 0 0 1px var(--dc-ring), 0 0 0 2px color-mix(in srgb, var(--dc-ring) 35%, transparent); }
.dc-item > .dc-item-pics { margin: 0; padding: 0 10px 8px 28px; }
.dc-item-pics .dc-pic-open { width: 40px; height: 40px; }
.dc-lightbox { display: flex; align-items: center; justify-content: center; }
.dc-lightbox-card { position: relative; max-width: 100%; max-height: 100%; display: flex; min-height: 0; }
.dc-lightbox-card img { display: block; max-width: 100%; max-height: 100%; min-width: 0; min-height: 0; object-fit: contain; border-radius: 6px; background: var(--dc-opaque); box-shadow: var(--dc-floating); }
.dc-lightbox-close.dc-btn.dc-icon { position: absolute; top: 8px; right: 8px; background: var(--dc-opaque); color: var(--dc-fg); box-shadow: var(--dc-floating); }
/* A reopened comment: the earlier exchange above the agent's latest note, and the reply field with Reopen under a resolved one. */
.dc-exchange { color: var(--dc-muted); }
.dc-exchange-line { overflow-wrap: anywhere; }
.dc-exchange-line + .dc-exchange-line { margin-top: 4px; }
.dc-reopen-row { display: flex; align-items: center; gap: 6px; margin: 0 0 8px; }
.dc-item > .dc-reopen-row { margin: 0; padding: 0 10px 8px 28px; }
.dc-input.dc-reply { font-family: inherit; }
.dc-reopen-row .dc-btn { flex: none; }
.dc-resolution { margin: 0 0 8px; padding: 8px 10px; border-radius: 6px; background: color-mix(in srgb, var(--dc-fg) 6%, var(--dc-bg));
  font-size: 12px; }
/* Closing slides the width to 0 (the canvas re-centres as it goes); the inner wrapper keeps its own width, so nothing reflows. */
.dc-side { width: clamp(240px, 32%, 320px); flex: none; border-left: 1px solid var(--dc-border); background: var(--dc-bg); display: flex; flex-direction: column; min-height: 0;
  overflow: hidden; transition: width 200ms var(--dc-ease-drawer), border-color 200ms; }
.dc-side.dc-closed { width: 0; border-left-color: transparent; }
.dc-side-inner { flex: 1; min-height: 0; width: clamp(240px, 32cqi, 320px); display: flex; flex-direction: column; }
/* The panel docks beside the canvas (pushing it) down to 480px; only below that does it float over the canvas. */
@container (max-width: 480px) {
  .dc-side { position: absolute; right: 0; top: 0; bottom: 0; width: min(300px, 100%); z-index: 15; box-shadow: -8px 0 24px rgba(0,0,0,.18); }
  .dc-side.dc-closed { box-shadow: none; }
  .dc-side-inner { width: min(300px, 100cqi); }
}
@container (max-width: 1000px) {
  .dc-btn.dc-collapsible { width: 28px; padding: 0; justify-content: center; }
  .dc-btn.dc-collapsible .dc-label { display: none; }
  .dc-btn.dc-collapsible[data-tip]::after { display: block; }
}
@container (max-width: 760px) {
  .dc-status { min-width: 0; max-width: 120px; }
  .dc-chip { display: none; }
}
/* Underlined family tabs (guide 5.9; the W3C tab pattern): 34 px, 13/500, the selected one 600 with a 2px accent underline. */
.dc-side-head { display: flex; align-items: center; gap: 2px; padding: 0 8px; box-shadow: inset 0 -1px 0 var(--dc-border); flex: none; }
.dc-side-head .dc-tab { display: inline-flex; align-items: center; gap: 6px; min-height: 34px; padding: 0 8px; border: 0; border-radius: 0; background: transparent; cursor: pointer;
  font-size: 13px; font-weight: 500; color: var(--dc-muted); white-space: nowrap; }
.dc-side-head .dc-tab:hover { color: var(--dc-fg); }
.dc-side-head .dc-tab:disabled, .dc-side-head .dc-tab:disabled:hover { opacity: .45; cursor: default; color: var(--dc-muted); }
.dc-side-head .dc-tab.dc-on { color: var(--dc-fg); font-weight: 600; box-shadow: inset 0 -2px 0 var(--dc-accent); background: transparent; }
.dc-tab-n { font-size: 10px; line-height: 14px; font-weight: 500; font-variant-numeric: tabular-nums; }
.dc-tab-n:empty { display: none; }
.dc-pane-bar { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 8px; padding: 10px 12px 0; }
.dc-pane { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.dc-pane[hidden] { display: none; }
.dc-side-list { flex: 1; overflow: auto; padding: 8px 12px; }
.dc-side-list:not(.dc-tweaks) { padding: 0 0 12px; }
.dc-tweak { position: relative; margin: 0 -8px; padding: 10px 8px; border-radius: calc(var(--dc-radius) + 2px); transition: background .12s, box-shadow .12s; }
.dc-tweak + .dc-tweak::before { content: ""; position: absolute; left: 8px; right: 8px; top: 0; border-top: 1px solid var(--dc-border); }
.dc-tweak:hover, .dc-tweak.dc-linked { background: var(--dc-bg); box-shadow: 0 0 0 1px var(--dc-border); }
.dc-tweak.dc-linked { box-shadow: 0 0 0 1.5px #0d99ff; }
.dc-tweak:hover::before, .dc-tweak:hover + .dc-tweak::before, .dc-tweak.dc-linked::before, .dc-tweak.dc-linked + .dc-tweak::before { opacity: 0; }
.dc-tweak-uses { display: flex; align-items: center; gap: 6px; margin-top: 7px; font-size: 12px; color: var(--dc-muted); }
.dc-tweak-uses:empty { display: none; }
.dc-tweak-uses::before { content: ""; width: 7px; height: 7px; flex: none; border-radius: 2px; border: 1.5px solid #0d99ff; background: rgba(13,153,255,.12); }
.dc-tweak-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; min-height: 18px; }
.dc-tweak-name { flex: 1; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dc-btn.dc-reset { display: none; width: 18px; height: 18px; flex: none; color: var(--dc-accent); }
.dc-btn.dc-reset svg { width: 12px; height: 12px; }
.dc-tweak.dc-changed .dc-btn.dc-reset { display: inline-flex; }
.dc-tweak .dc-btn[data-tip]::after { left: auto; right: 0; transform: none; }
.dc-tweak-value { color: var(--dc-muted); font-size: 12px; font-variant-numeric: tabular-nums; }
.dc-range { display: block; width: 100%; margin: 0; accent-color: var(--dc-accent); cursor: pointer; }
.dc-tweak-color { display: flex; gap: 8px; align-items: center; }
.dc-tweak-color input[type="color"] { width: 32px; height: 28px; padding: 2px; flex: none; border: 1px solid var(--dc-border);
  border-radius: var(--dc-radius); background: var(--dc-bg); cursor: pointer; }
.dc-input { flex: 1; min-width: 0; height: 28px; padding: 0 8px; border-radius: var(--dc-radius); border: 1px solid var(--dc-border);
  background: var(--dc-bg); color: var(--dc-fg); font: 12px var(--dc-mono); outline: none; }
.dc-input:focus { border-color: var(--dc-accent); }
.dc-tweak .dc-select { width: 100%; max-width: none; }
.dc-segments { display: flex; flex-wrap: wrap; gap: 2px; padding: 2px; border-radius: 7px; border: 1px solid var(--dc-border); background: var(--dc-bg); }
.dc-segment { flex: 1 1 auto; min-width: 0; height: 24px; padding: 0 6px; border: 0; border-radius: 5px; background: transparent;
  color: var(--dc-muted); font-size: 12px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dc-segment:hover { color: var(--dc-fg); }
.dc-segment.dc-on { background: var(--dc-surface2); color: var(--dc-fg); box-shadow: 0 1px 2px rgba(0,0,0,.12); }
.dc-switch { position: relative; flex: none; width: 30px; height: 18px; cursor: pointer; }
.dc-switch input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }
.dc-switch span { position: absolute; inset: 0; border-radius: 9px; background: var(--dc-border); transition: background .12s; pointer-events: none; }
.dc-switch span::after { content: ""; position: absolute; left: 2px; top: 2px; width: 14px; height: 14px; border-radius: 7px;
  background: #fff; box-shadow: 0 1px 2px rgba(0,0,0,.25); transition: transform .12s; }
.dc-switch input:checked + span { background: var(--dc-accent); }
.dc-switch input:checked + span::after { transform: translateX(12px); }
.dc-switch input:focus-visible + span { outline: 2px solid Highlight; outline-offset: 2px; }
.dc-tweak-warn { overflow-wrap: anywhere; margin-top: 6px; font-size: 12px; color: var(--dc-warning-ink); }
.dc-row.dc-tweak-actions { margin-top: 0; }
/* The thread is raised cards by round (guide 5.2); what is not sent yet is a warning callout, the round being worked on an info one (guide 5.8). */
.dc-group { --t: var(--dc-muted); margin: 10px 12px 0; border-radius: 6px; overflow: hidden; box-shadow: var(--dc-raised); }
.dc-group.dc-callout { background: color-mix(in srgb, var(--t) 14%, var(--dc-bg)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--t) 32%, transparent); color: color-mix(in srgb, var(--t) 50%, var(--dc-fg)); }
.dc-group.dc-warning { --t: var(--dc-warning); } .dc-group.dc-info { --t: var(--dc-info); }
.dc-side-section { display: flex; align-items: center; gap: 6px; padding: 8px 10px; min-height: 34px; font-size: 13px; line-height: 18px; font-weight: 600; }
.dc-side-section > svg { width: 14px; height: 14px; flex: none; color: var(--dc-muted); }
.dc-callout .dc-side-section > svg { color: inherit; }
.dc-callout .dc-side-section > svg.dc-spinning { animation: dc-rot 1s linear infinite; }
.dc-count-n { font-weight: 400; font-size: 11px; line-height: 16px; color: var(--dc-muted); font-variant-numeric: tabular-nums; }
.dc-callout .dc-count-n { color: inherit; }
.dc-count-n.dc-when { margin-left: auto; }
/* A round's See before and Restore, under its facts. */
.dc-snap { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 0 10px 8px; }
.dc-snap .dc-btn.dc-mini { box-shadow: inset 0 0 0 1px var(--dc-border); }
.dc-snap .dc-btn.dc-mini.dc-primary { box-shadow: none; color: var(--dc-accent-fg); }
.dc-snap .dc-btn.dc-on { background: var(--dc-surface2); }
.dc-snap-ask { flex: 1 1 100%; font-size: 12px; line-height: 17px; color: var(--dc-fg); }
/* The bar across the top of the canvas while looking at earlier pages. */
.dc-look { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; flex: none; min-height: 40px; padding: 6px 12px; font-size: 12px; line-height: 18px;
  background: color-mix(in srgb, var(--dc-info) 14%, var(--dc-bg)); color: var(--dc-info-ink); box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--dc-info) 32%, transparent); }
.dc-look[hidden] { display: none; }
/* What the look turns off looks off: the comments, the tweaks and the send button take no input there (inert). */
.dc-looking .dc-item[inert], .dc-looking .dc-pane[inert], .dc-looking .dc-side-foot[inert] { opacity: .55; }
.dc-look > svg { width: 14px; height: 14px; flex: none; }
.dc-look-title { font-size: 13px; font-weight: 700; color: var(--dc-fg); }
/* A long note (pages that differ, artboards added since, files left out) wraps inside itself, so the two buttons stay on its line. */
.dc-look-note { flex: 1 1 280px; min-width: 0; }
.dc-look .dc-snap-ask { flex: 1 1 280px; min-width: 0; color: var(--dc-fg); }
.dc-look .dc-btn.dc-mini { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dc-info) 40%, transparent); }
.dc-look .dc-btn.dc-mini.dc-primary { box-shadow: none; color: var(--dc-accent-fg); }
.dc-facts { display: flex; flex-wrap: wrap; gap: 4px 16px; padding: 0 10px 8px; }
.dc-fact { display: flex; flex-direction: column; min-width: 0; }
.dc-fact-label { font-size: 9.5px; line-height: 14px; font-weight: 600; letter-spacing: .4px; text-transform: uppercase; color: var(--dc-muted); }
.dc-callout .dc-fact-label { color: inherit; }
.dc-fact-value { font-size: 12px; line-height: 16px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--dc-fg); white-space: nowrap; }
@container (max-width: 560px) { .dc-fact-agent { display: none; } }
/* Orca's narrow editor width: the zoom menu carries - and +, so the dock keeps the room. */
@container (max-width: 560px) { .dc-dock .dc-step { display: none; } }
.dc-item { position: relative; padding: 8px 10px; cursor: pointer; border-top: 1px solid var(--dc-border); color: var(--dc-fg); }
.dc-callout .dc-item { border-top-color: color-mix(in srgb, var(--t) 32%, transparent); }
.dc-item:hover { background: color-mix(in srgb, var(--dc-fg) 5%, transparent); }
.dc-item-hit { display: flex; gap: 9px; align-items: flex-start; width: 100%; padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.dc-item-text { flex: 1; min-width: 0; }
.dc-item:has(.dc-item-hit:focus-visible) { outline: 2px solid Highlight; outline-offset: -2px; }
.dc-item-hit:focus-visible { outline: 0; }
.dc-item.dc-dim .dc-num { opacity: .8; }
.dc-item-done { margin-left: auto; display: inline-flex; color: var(--dc-success); }
.dc-item-done svg { width: 13px; height: 13px; }
.dc-when { font-weight: 400; }
.dc-side-section:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; border-radius: 4px; }
.dc-item-where { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dc-item-more { margin: 2px 0 0 25px; width: auto; height: 22px; }
.dc-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; }
.dc-item.dc-on { box-shadow: inset 0 0 0 1.5px var(--dc-accent); }
.dc-item-head { display: flex; gap: 6px; align-items: center; font-size: 11px; line-height: 16px; color: var(--dc-muted); }
.dc-callout .dc-item-head { color: color-mix(in srgb, var(--t) 50%, var(--dc-fg)); }
.dc-num { flex: none; }
.dc-num { display: inline-grid; place-items: center; min-width: 20px; height: 20px; padding: 0 5px; border-radius: 10px 10px 10px 2px;
  color: #fff; font-weight: 600; font-size: 11px; transition: background-color 200ms ease; }
.dc-num.pending { background: var(--dc-pin, ${PIN_COLORS.pending}); } .dc-num.sent { background: ${PIN_COLORS.sent}; }
.dc-num.resolved { background: #fff; color: ${PIN_COLORS.resolved}; box-shadow: inset 0 0 0 1.5px ${PIN_COLORS.resolved}; }
.dc-item-body { margin-top: 1px; font-size: 12px; line-height: 18px; white-space: pre-wrap; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.dc-item.dc-on .dc-item-body, .dc-item.dc-expanded .dc-item-body { display: block; -webkit-line-clamp: unset; }
.dc-item-meta.dc-resolved-note { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border-radius: 6px; background: color-mix(in srgb, var(--dc-fg) 6%, var(--dc-bg)); color: var(--dc-fg); white-space: normal; overflow: visible; }
.dc-resolved-who { display: flex; align-items: center; gap: 6px; font-size: 12px; line-height: 18px; font-weight: 600; }
.dc-resolved-who > svg { width: 12px; height: 12px; flex: none; }
.dc-resolved-who .dc-pill { margin-left: auto; }
.dc-resolved-text { font-size: 12px; line-height: 18px; overflow-wrap: anywhere; }
.dc-item-meta { margin-top: 6px; font-size: 12px; color: var(--dc-muted); }
/* Orca: 56px on the right keeps the editor's floating button in the bottom-right corner clear of the buttons. */
.dc-side-foot { padding: 10px 56px 10px 12px; box-shadow: inset 0 1px 0 var(--dc-border); display: flex; flex-direction: column; gap: 6px; }
.dc-side-foot[hidden] { display: none; }
.dc-split { display: flex; }
.dc-split .dc-btn { height: auto; min-height: 28px; padding: 6px 10px; }
.dc-split .dc-btn:first-child { flex: 1; min-width: 0; border-radius: 6px 0 0 6px; padding: 6px 8px; gap: 5px; }
.dc-split .dc-btn.dc-caret { flex: none; width: auto; padding: 6px 7px; justify-content: center; border-radius: 0 6px 6px 0;
  box-shadow: inset 1px 0 0 color-mix(in srgb, var(--dc-accent-fg) 30%, transparent); }
.dc-popup { z-index: 30; min-width: 220px; }
/* The label stays on one line (an earlier fix, kept): in a narrow panel it is cut with an ellipsis. */
.dc-split .dc-btn:first-child > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dc-side-foot .dc-btn { justify-content: center; height: auto; min-height: 28px; white-space: normal; text-align: center; }
.dc-side-foot .dc-hint { margin-right: 0; font-size: 11px; line-height: 16px; text-align: center; }
/* Tweaks footer: the primary button, then the text buttons and the hint, all on the list's left edge (12px, as the tweak text). */
.dc-tweak-foot { padding-left: 12px; }
.dc-tweak-foot .dc-hint { text-align: start; }
.dc-tweak-foot .dc-row.dc-tweak-actions { justify-content: flex-start; }
.dc-tweak-quiet { display: flex; flex-wrap: wrap; align-items: center; }
.dc-tweak-quiet:empty, .dc-tweak-foot .dc-hint:empty { display: none; }
.dc-tweak-quiet .dc-btn:first-child { margin-left: -10px; }
.dc-tweak-foot .dc-hint { margin-right: 0; line-height: 1.4; }
.dc-check { display: flex; gap: 6px; align-items: center; color: var(--dc-muted); font-size: 12px; cursor: pointer; accent-color: var(--dc-accent); }
.dc-switch.dc-switch-sm { width: 24px; height: 14px; }
.dc-switch-sm span::after { width: 10px; height: 10px; border-radius: 5px; }
.dc-switch-sm input:checked + span::after { transform: translateX(10px); }
.dc-toast { position: absolute; left: 0; right: 0; bottom: 68px; margin: 0 auto; width: max-content; max-width: min(80%, 420px); z-index: 30;
  display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px 8px 12px; border-radius: 8px; font-size: 12px; line-height: 18px;
  background: var(--dc-opaque); color: var(--dc-fg); box-shadow: var(--dc-floating); overflow-wrap: anywhere;
  animation: dc-toast-in 180ms var(--dc-ease-out) both; }
/* A toast that replaces one on screen dips in place instead of sliding up again. */
.dc-toast.dc-toast-swap { animation: dc-swap 120ms ease-out both; }
.dc-toast.dc-leaving { animation: dc-toast-out 150ms var(--dc-ease-out) both; pointer-events: none; }
/* Guide 5.10: no coloured strip; the icon and the ink carry the state. */
.dc-toast.dc-toast-error > svg { color: var(--dc-danger); }
.dc-toast.dc-toast-ok > svg { color: var(--dc-success); }
.dc-toast-lead { color: var(--dc-danger-ink); }
.dc-toast-text { flex: 1; min-width: 0; }
.dc-toast svg { width: 14px; height: 14px; flex: none; margin-top: 2px; }
.dc-toast .dc-btn { height: 22px; padding: 0 6px; margin: -2px 0; color: var(--dc-fg); flex: none; font-weight: 600; }
.dc-toast .dc-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--dc-fg) 8%, transparent); }
.dc-toast .dc-btn.dc-icon { width: 22px; padding: 0; justify-content: center; font-weight: 400; color: var(--dc-muted); }
.dc-toast .dc-btn[data-tip]::after { display: none; }
.dc-muted { color: var(--dc-muted); }
.dc-side-empty { padding: 10px; color: var(--dc-muted); }
/* Checks tab: a status line, the add-all button, and findings grouped by artboard. */
.dc-checks-bar { align-items: center; padding-bottom: 2px; }
.dc-checks-status { flex: 1 1 140px; min-width: 0; font-size: 12px; line-height: 16px; color: var(--dc-muted); }
.dc-checks-bar .dc-btn { flex: none; }
.dc-checks-ask { margin: 8px 12px 0; }
.dc-checks-ask[hidden] { display: none; }
.dc-checks-sure { display: flex; flex-direction: column; gap: 8px; padding: 10px; border-radius: 6px; font-size: 12px; line-height: 16px; color: var(--dc-fg);
  background: color-mix(in srgb, var(--dc-accent) 8%, var(--dc-bg)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dc-accent) 30%, transparent); }
.dc-checks-sure-row { display: flex; flex-wrap: wrap; gap: 6px; }
.dc-check-item { cursor: default; display: flex; flex-direction: column; gap: 6px; }
.dc-check-item .dc-item-hit { cursor: pointer; font-size: 12px; line-height: 17px; overflow-wrap: anywhere; }
.dc-check-item .dc-item-text { display: block; }
.dc-check-actions { display: flex; align-items: center; min-height: 24px; margin-left: -8px; }
.dc-check-actions .dc-check-added { margin-left: 8px; }
/* .dc-mini sets its own ink, which would sit dark on the primary fill. */
.dc-checks-sure .dc-btn.dc-mini.dc-primary { color: var(--dc-accent-fg); }
.dc-check-added { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 600; color: color-mix(in srgb, var(--dc-success) 50%, var(--dc-fg)); }
.dc-check-added svg { width: 13px; height: 13px; color: var(--dc-success); }
.dc-check-group .dc-side-section { padding-right: 10px; }
.dc-check-unknown-text { font-size: 12px; line-height: 17px; color: var(--dc-muted); }

/* Orca additions */
/* Only an icon is a 22px square. A small button with a word (Cancel, Delete, Retry, Show more) is as wide as its word:
   sized as a square, its word spilled out and two of them side by side drew on top of each other. */
.dc-btn.dc-icon.dc-mini { width: 22px; height: 22px; padding: 0; }
.dc-btn.dc-mini:not(.dc-icon) { width: auto; white-space: nowrap; }
/* The send sheet is a family dialog (guide 5.10): radius 12, padding 24, gap 16, at most 560 wide, over a 45% black backdrop. */
.dc-sheet-veil { position: absolute; inset: 0; z-index: 50; display: grid; place-items: center; background: var(--dc-backdrop);
  animation: dc-fade 120ms linear both; }
.dc-sheet { width: min(560px, calc(100% - 32px)); max-height: calc(100% - 32px); overflow: auto; display: flex; flex-direction: column; gap: 16px; padding: 24px;
  border-radius: 12px; background: var(--dc-opaque); box-shadow: var(--dc-floating); animation: dc-rise 180ms var(--dc-ease-out) both; }
.dc-sheet h3 { margin: 0; font-size: 14px; line-height: 20px; font-weight: 600; }
.dc-sheet-head { display: flex; flex-direction: column; gap: 2px; }
.dc-sheet .dc-facts { padding: 0; gap: 4px 24px; }
.dc-sheet-note { display: flex; align-items: center; gap: 6px; padding: 6px 10px; border-radius: 6px; font-size: 12px; line-height: 18px; color: var(--dc-fg);
  background: color-mix(in srgb, var(--dc-warning) 16%, var(--dc-surface)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--dc-warning) 40%, transparent); }
.dc-variants { display: flex; flex-direction: column; gap: 12px; }
.dc-variants-field { display: flex; flex-direction: column; gap: 6px; }
.dc-variants-field > label, .dc-variants-legend { font-size: 12px; line-height: 18px; font-weight: 600; color: var(--dc-fg); }
.dc-variants-count { display: inline-flex; align-self: flex-start; padding: 2px; gap: 2px; border-radius: 8px; background: color-mix(in srgb, var(--dc-fg) 6%, var(--dc-opaque)); }
.dc-variants-option { font: inherit; font-size: 12px; line-height: 18px; padding: 3px 12px; border: 0; border-radius: 6px; background: none; color: var(--dc-muted); cursor: pointer; }
.dc-variants-option:hover:not(:disabled) { color: var(--dc-fg); }
.dc-variants-option:disabled { cursor: default; opacity: .5; }
.dc-variants-option.dc-on { background: var(--dc-opaque); color: var(--dc-fg); font-weight: 600; box-shadow: 0 0 0 1px var(--dc-border); }
.dc-variants-option:focus-visible, .dc-variants-explore:focus-visible { outline: 2px solid Highlight; outline-offset: 1px; }
.dc-variants-explore { font: inherit; font-size: 12px; min-height: 28px; padding: 4px 8px; border-radius: 6px; border: 0; color: var(--dc-fg);
  box-shadow: inset 0 0 0 1px var(--orca-input, var(--dc-border)); background: color-mix(in srgb, var(--dc-fg) 4%, var(--dc-surface)); }
.dc-variants-explore::placeholder { color: var(--dc-muted); }
.dc-keep-body { display: flex; flex-direction: column; }
.dc-keep-body p:last-child { margin-bottom: 16px; }
.dc-sheet pre { margin: 0; flex: none; min-height: 0; max-height: 40vh; overflow: auto; padding: 10px; border-radius: 6px; background: color-mix(in srgb, var(--dc-fg) 6%, var(--dc-bg));
  font: 12px/18px var(--dc-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
/* The agent picker is drawn as the family's field with its own chevron: the system's select came with a black fill in dark themes. */
.dc-sheet select { flex: 1; min-width: 0; min-height: 28px; padding: 4px 28px 4px 8px; border-radius: 6px; border: 0; box-shadow: inset 0 0 0 1px var(--orca-input, var(--dc-border)); color: var(--dc-fg); font: inherit; font-size: 12px;
  -webkit-appearance: none; appearance: none; text-overflow: ellipsis; cursor: pointer;
  background: color-mix(in srgb, var(--dc-fg) 4%, var(--dc-surface)) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%238b8d98' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E") no-repeat right 8px center / 14px 14px; }
.dc-sheet select:hover:not(:disabled) { background-color: color-mix(in srgb, var(--dc-fg) 8%, var(--dc-surface)); }
.dc-sheet select:focus-visible { outline: 2px solid Highlight; outline-offset: 1px; }
.dc-sheet select:disabled { cursor: default; opacity: .6; }
.dc-sheet .dc-row { flex-wrap: wrap; margin-top: 0; }
.dc-sheet-agent { display: flex; flex-direction: column; gap: 6px; }
.dc-sheet-agent > label { font-size: 12px; line-height: 18px; font-weight: 600; color: var(--dc-fg); }
.dc-sheet-agent .dc-select-row { display: flex; align-items: center; gap: 8px; }
.dc-agent-mark { display: inline-flex; flex: none; color: var(--dc-muted); }
.dc-agent-mark:empty { display: none; }
.dc-agent-mark svg { width: 14px; height: 14px; }
.dc-sheet-acts { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.dc-lead { font-size: 12px; line-height: 18px; color: var(--dc-muted); }
.dc-discs { display: flex; flex-direction: column; gap: 4px; }
.dc-sheet details { display: flex; flex-direction: column; gap: 6px; }
.dc-sheet summary { display: flex; align-items: center; gap: 4px; cursor: pointer; color: var(--dc-muted); font-size: 12px; line-height: 18px; list-style: none; }
.dc-sheet summary::-webkit-details-marker { display: none; }
.dc-sheet summary::before { content: ""; width: 14px; height: 14px; flex: none; background: currentColor; -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m9 18 6-6-6-6'/%3E%3C/svg%3E") center / contain no-repeat; mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m9 18 6-6-6-6'/%3E%3C/svg%3E") center / contain no-repeat; transition: transform .12s ease; }
.dc-sheet details[open] > summary::before { transform: rotate(90deg); }
.dc-how p { margin: 0; color: var(--dc-muted); font-size: 12px; line-height: 18px; }
.dc-target { margin: 0 0 8px; }
.dc-unreadable .dc-card { display: flex; flex-direction: column; align-items: flex-start; }
.dc-unreadable .dc-card .dc-banner-icon { margin-bottom: 8px; }
.dc-unreadable .dc-card .dc-row { align-self: stretch; }
.dc-unloaded .dc-viewport { cursor: default; }
.dc-sheet .dc-btn.dc-primary .dc-dot { background: var(--dc-accent-fg); }
@media (prefers-reduced-motion: reduce) { .dc-sheet .dc-dot { animation: none; } }
.dc-sheet:focus { outline: none; }
.dc-error { margin: 0; color: var(--dc-danger-ink); font-size: 12px; overflow-wrap: anywhere; max-height: 72px; overflow: auto; }
/* Empty, it stays in the DOM for screen readers but takes no space: its flex gap is cancelled here. */
.dc-error:empty { margin-top: -10px; }
.dc-sheet .dc-error:empty { margin-top: -16px; }
.dc-error svg { width: 14px; height: 14px; vertical-align: -2px; margin-right: 6px; }
/* Orca: the delete confirmation wraps in the 260px menu: the question, then the buttons right-aligned below it. */
.dc-menu-item.dc-asking { flex-wrap: wrap; height: auto; gap: 6px 8px; padding: 6px 4px 6px 8px; }
.dc-asking .dc-menu-title { white-space: normal; overflow-wrap: anywhere; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
.dc-tweak:focus-within { background: var(--dc-bg); box-shadow: 0 0 0 1px var(--dc-border); }
.dc-asking-actions { flex: 0 0 100%; display: flex; justify-content: flex-end; gap: 6px; }

/* Motion. Overlays enter from their anchor (menus, popover) or rise into the centre (modal, send sheet);
   toasts slide up. Exits are short: the modal and toast fade, the popover and menus close at once. */
@keyframes dc-fade { from { opacity: 0; } }
@keyframes dc-fade-out { to { opacity: 0; } }
@keyframes dc-pop { from { opacity: 0; transform: scale(.96); } }
@keyframes dc-rise { from { opacity: 0; transform: translateY(8px) scale(.98); } }
@keyframes dc-toast-in { from { opacity: 0; translate: 0 8px; } }
@keyframes dc-toast-out { to { opacity: 0; translate: 0 4px; } }
@keyframes dc-swap { from { opacity: .4; } }
/* Reduced motion keeps every change and drops the movement: transitions end at once, overlays only fade (120 ms),
   the agent dot stays lit, nothing spins, and the count badge stops scaling. */
@media (prefers-reduced-motion: reduce) {
  .dc-root *, .dc-root *::before, .dc-root *::after { transition-duration: .01ms !important; }
  .dc-root .dc-dot, .dc-root .dc-pill svg, .dc-pill[data-tone="live"] svg, .dc-callout .dc-side-section > svg.dc-spinning { animation: none; }
  /* Success, warning and danger dots keep their full colour; only the neutral working dot is dimmed. */
  .dc-root .dc-dot:not(.dc-still.dc-success):not(.dc-still.dc-warning):not(.dc-still.dc-danger) { opacity: .7; }
  .dc-root .dc-count { transform: none; }
  .dc-root .dc-popover, .dc-root .dc-menu, .dc-root .dc-sheet, .dc-root .dc-modal > .dc-card, .dc-root .dc-toast:not(.dc-toast-swap) { animation-name: dc-fade; animation-duration: 120ms; animation-timing-function: linear; }
  .dc-root .dc-toast.dc-leaving, .dc-root .dc-modal.dc-leaving { animation-name: dc-fade-out; }
}
${startersCss({ fg: "var(--dc-fg)", muted: "var(--dc-muted)", line: "var(--dc-border)", hover: "color-mix(in srgb, var(--dc-fg) 6%, transparent)", press: "color-mix(in srgb, var(--dc-fg) 12%, transparent)", bg: "var(--dc-bg)", ring: "var(--dc-ring)", danger: "var(--dc-danger-ink)" })}
.dc-card > .sx { margin-top: 8px; }
.dc-card > .sx + .dc-target { margin-top: 8px; }
`;
