// The panel's stylesheet. Colours come from the fishbone tokens (panel/fishbone-tokens.css, loaded first), which read
// Orca's --orca-* variables; working is --fb-info, needs you --fb-warning, done --fb-success (UI guide §3.2). Only the
// pin colour is the person's own (a setting).
export const css = `
:root { color-scheme: light dark; --oc-pin: #c2512f; }
*, *::before, *::after { box-sizing: border-box; }
/* The page's base (font, colour, 56px at the bottom to keep Orca's floating button clear) comes from the tokens. */
body { position: relative; min-height: 100vh; }
button, input, select, textarea { font: inherit; color: inherit; }
button { cursor: pointer; }
[hidden] { display: none !important; }
.ic, .agentmark, .logo svg, .spin { flex: none; display: block; }
.ic { fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.spin { animation: spin .9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.num { font-variant-numeric: tabular-nums; }
.hint { color: var(--fb-fg-muted); font-size: 12px; }
.error { color: var(--fb-danger-ink); font-size: 12px; line-height: 18px; margin: 6px 12px 0; }
.error:empty { display: none; }
.drop { outline: 2px dashed Highlight; outline-offset: -6px; }

/* Header (UI guide §5.1): the lockup and the gear, then the workspace as the context line with + New. A 6% accent wash fades out downwards onto the divider. */
.top { display: flex; flex-direction: column; gap: 6px; padding: 12px 12px 10px; background-image: linear-gradient(180deg, var(--fb-header-wash), transparent); box-shadow: inset 0 -1px 0 var(--fb-divider); }
.lockup { display: flex; align-items: flex-start; gap: 10px; }
.logo { flex: none; width: 37px; height: 37px; }
.logo svg { width: 37px; height: 37px; }
.wm { flex: none; margin: 0; padding: 0; font: inherit; color: var(--fb-fg); --fb-wm-faded: var(--fb-fg-muted); }
.wm span { display: block; }
.wm svg { display: block; }
.lockup .ib { margin: 4.5px 0 0 auto; }
.context { display: flex; align-items: center; gap: 8px; min-height: 28px; }
.wspick { position: relative; flex: 1; min-width: 0; display: inline-flex; align-items: center; gap: 2px; font-size: 12px; line-height: 18px; color: var(--fb-fg-muted); }
.wspick .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wspick select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.wspick:has(select:focus-visible) { outline: 2px solid Highlight; outline-offset: 2px; border-radius: 4px; }
.wspick.solo .ic { display: none; }
.wspick:not(.solo):hover { color: var(--fb-fg); }
.ib { width: 28px; height: 28px; display: grid; place-items: center; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--fb-fg-muted); }
.ib:hover, .ib[aria-expanded="true"] { background: var(--fb-surface-1); color: var(--fb-fg); }
.ib:active { background: var(--fb-surface-2); }
.new { flex: none; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px 0 8px; border: 0; border-radius: 6px; background: var(--fb-accent); color: var(--fb-accent-fg); font-weight: 600; font-size: 12px; transition: transform var(--fb-dur-press) var(--fb-ease), opacity var(--fb-dur-press); }
.new:hover { opacity: .85; }
.new:active { opacity: .7; }
.new:active, .btn:active { transform: scale(.96); }

/* The banner (UI guide §5.8): one sentence about the agent and the next thing to do, drawn in the state recipe: the
   state colour at 14% over the surface, a 1px ring at 32%, and ink text. Needs you is warning; the agent working is info. */
.banner { --fb-tone: var(--fb-fg-muted); margin: 12px 12px 0; padding: 12px; border-radius: 12px; background: var(--fb-surface-1); box-shadow: var(--fb-raised); }
.banner.needs { --fb-tone: var(--fb-warning); }
.banner.live { --fb-tone: var(--fb-info); }
.banner.needs, .banner.live { background: color-mix(in srgb, var(--fb-tone) 14%, var(--fb-bg)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--fb-tone) 32%, transparent); }
.banner .who { display: flex; flex-wrap: wrap; align-items: center; column-gap: 6px; font-size: 12px; line-height: 18px; color: var(--fb-fg-muted); }
.banner.needs .who, .banner.live .who { color: color-mix(in srgb, var(--fb-tone) 50%, var(--fb-fg)); }
.banner .who .text { flex: 1 1 auto; min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.banner .who .text.marked { display: inline-flex; align-items: center; gap: 6px; }
.banner .who .side { flex: none; }
.banner.live .who > .spin { color: var(--fb-info-ink); }
.banner .say { margin: 6px 0 0; font-size: 14px; line-height: 20px; font-weight: 600; text-wrap: pretty; }
.banner .say em { font-style: normal; text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--fb-fg) 35%, transparent); text-underline-offset: 3px; }
.banner .say q { quotes: none; display: block; margin-top: 2px; font-weight: 400; font-size: 12px; line-height: 18px; color: var(--fb-fg-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.banner .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.banner .acts .btn { height: 32px; }
.banner .acts .btn.stop { color: var(--fb-fg); }
.btn.busy { opacity: .6; cursor: default; transform: none; }
.btn:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
.banner .stopfail { margin: 8px 0 0; font-size: 12px; line-height: 18px; color: var(--fb-danger-ink); font-weight: 600; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: 6px; border: 0; background: var(--fb-surface-1); box-shadow: var(--fb-raised); color: var(--fb-fg); font-size: 12px; font-weight: 600; white-space: nowrap; transition: transform var(--fb-dur-press) var(--fb-ease), background-color var(--fb-dur-press); }
.btn:hover { background: var(--fb-surface-2); }
.btn.pri { background: var(--fb-accent); color: var(--fb-accent-fg); box-shadow: none; transition: transform var(--fb-dur-press) var(--fb-ease), opacity var(--fb-dur-press); }
.btn.pri:hover { background: var(--fb-accent); opacity: .85; }
.btn.pri:active { opacity: .7; }
.btn.sm { height: 28px; padding: 0 8px; font-size: 12px; }
.btn:disabled { opacity: .5; cursor: default; transform: none; }
/* Nothing is happening: one quiet line of facts. */
.facts { display: flex; align-items: center; gap: 8px; margin: 0 12px; padding: 10px 0 0; font-size: 12px; line-height: 18px; color: var(--fb-fg-muted); }
.facts .d { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--fb-fg-muted); opacity: .6; }
.facts.on .d { background: var(--fb-success-ink); opacity: 1; }
.facts .text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* While the agent draws, the banner is the artboards' checklist. */
.tl { margin: 10px 0 0; padding: 0; list-style: none; }
.tl li { display: flex; align-items: center; gap: 8px; min-height: 26px; padding-left: 2px; font-size: 12px; line-height: 18px; color: var(--fb-fg-muted); }
.tl li span.t { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tl .mk { width: 14px; height: 14px; display: grid; place-items: center; flex: none; }
.tl li.done { color: var(--fb-fg); }
.tl li.done .mk { color: var(--fb-success-ink); }
.tl li.active { color: var(--fb-info-ink); font-weight: 600; }
.tl li.active .mk { color: var(--fb-info-ink); }
.tl .o { width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid var(--fb-divider); }
/* A finished artboard's preview: the page drawn small in a 48 × 32 box, at its own proportions; a pending one is an empty dashed box. */
.bannerhost { container-type: inline-size; }
.tl .bthumb { display: grid; place-items: center; flex: none; width: 48px; height: 32px; pointer-events: none; }
.tl .bthumb .pg { position: relative; display: block; box-sizing: border-box; overflow: hidden; border-radius: var(--fb-radius-xs); background: var(--fb-surface-2); box-shadow: inset 0 0 0 1px var(--fb-border); }
.tl .bthumb.empty .pg { background: none; box-shadow: none; border: 1px dashed var(--fb-divider); }
.tl .bthumb iframe { position: absolute; left: 0; top: 0; border: 0; transform-origin: 0 0; opacity: 0; transition: opacity 180ms ease; }
.tl .bthumb iframe.on { opacity: 1; }
/* A panel this narrow has no room for the previews beside the words, so the words keep the row. */
@container (max-width: 240px) { .tl .bthumb { display: none; } }

/* Sections. */
.sec { display: flex; align-items: baseline; gap: 6px; margin: 12px 12px 4px; }
.sec h2 { margin: 0; font-size: 13px; line-height: 18px; font-weight: 600; color: var(--fb-fg); }
.sec .c { font-size: 12px; color: var(--fb-fg-muted); }
.sec .sp { flex: 1; }
.sec .ib { align-self: center; width: 24px; height: 24px; margin: -4px -4px -4px 0; }
.filter { display: block; width: calc(100% - 24px); height: 28px; margin: 4px 12px 6px; border: 1px solid var(--fb-divider); border-radius: 6px; padding: 0 8px; background: var(--fb-bg); }
.empty-line { margin: 0 12px; padding: 4px 0; }

/* Design rows: Needs you and Working (item), All designs as a list (mini), All designs as a grid (card). */
.design { position: relative; display: flex; align-items: center; gap: 8px; margin: 0 6px; padding: 0 6px; border-radius: 6px; }
.design:hover { background: var(--fb-surface-1); }
.design:active { background: var(--fb-surface-2); }
.design .open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 7px 0; border: 0; background: none; text-align: left; border-radius: 6px; }
.design.mini .open { padding: 7px 0; min-height: 34px; }
.design .tx { flex: 1; min-width: 0; }
.design .t { display: block; font-size: 13px; line-height: 18px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.design.item .t { font-weight: 600; }
.design .s { display: flex; align-items: center; gap: 5px; font-size: 12px; color: var(--fb-fg-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.design .s > span { overflow: hidden; text-overflow: ellipsis; }
.design .s .d { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.design .s .d.done { background: var(--fb-success-ink); }
.design .s .d.pin { background: var(--oc-pin); }
.design .s .spin { color: var(--fb-info-ink); }
.design > .btn.sm { flex: none; white-space: nowrap; }
/* A narrow panel: the title takes the line and the row's button shrinks to its icon (it keeps its name for readers and the tooltip). */
@media (max-width: 259px) {
  .design > .btn.sm { width: 28px; padding: 0; }
  .design > .btn.sm .bl { display: none; }
  .design.item .t { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
}
.design .w { flex: none; font-size: 12px; color: var(--fb-fg-muted); white-space: nowrap; }
.design .unread { display: block; font-size: 12px; color: var(--fb-warning-ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.design .note { margin: 2px 0 0; white-space: normal; }
.thumb { position: relative; display: block; flex: none; overflow: hidden; background: var(--fb-surface-2); pointer-events: none; box-shadow: 0 0 0 1px var(--fb-border); }
.item .thumb { width: 56px; height: 36px; border-radius: 4px; }
.mini .thumb { width: 30px; height: 20px; border-radius: 4px; }
/* Until its cover is drawn a thumbnail shows the design's title on the muted background; the frame fades in over it. */
.thumb .ph { position: absolute; inset: 0; padding: 2px 4px; overflow: hidden; color: var(--fb-fg-muted); font-size: 8px; line-height: 1.2; }
.card .thumb .ph { padding: 8px 10px; font-size: 12px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.item .thumb .ph, .mini .thumb .ph { font-size: 0; }
.thumb iframe { position: absolute; left: 0; top: 0; border: 0; transform-origin: 0 0; opacity: 0; transition: opacity 180ms ease; }
.thumb iframe.on { opacity: 1; }
.thumb:has(> iframe.on) .ph { opacity: 0; }
/* A design that can't be read: a warning mark in place of the thumbnail. */
.thumb .warn { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: var(--fb-surface-2); }
.thumb .warn svg { width: 22px; height: 22px; fill: none; stroke: var(--fb-danger-ink); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.mini .thumb .warn svg, .item .thumb .warn svg { width: 14px; height: 14px; }
.design.fresh { animation: row-in var(--fb-dur-enter) var(--fb-ease) both; }
@keyframes row-in { from { opacity: 0; transform: translateY(6px); } }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(150px, 100%), 1fr)); gap: 10px; margin: 0 12px; }
/* A narrow panel gets two columns. */
@media (max-width: 419px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.design.card { display: block; margin: 0; padding: 0; border: 1px solid var(--fb-border); border-radius: 6px; overflow: hidden; background: var(--fb-surface-1); }
.design.card:hover { border-color: var(--fb-ring); }
.design.card .open { display: block; width: 100%; padding: 0; border-radius: 0; }
.design.card .thumb { width: 100%; height: 110px; border-radius: 0; box-shadow: none; }
.design.card .tx { padding: 8px 10px; }
.design.card .t { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; white-space: normal; }
.design.card .unread { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }

.design.card:active { transform: scale(.985); transition: transform var(--fb-dur-press) var(--fb-ease); }

/* Other workspaces' designs, closed until opened. */
.more { display: flex; align-items: center; gap: 8px; width: calc(100% - 12px); margin: 6px 6px 0; height: 32px; padding: 0 6px; border: 0; border-radius: 6px; background: none; color: var(--fb-fg-muted); font-size: 12px; text-align: left; }
.more:hover { background: var(--fb-surface-1); color: var(--fb-fg); }
.more .ic:last-child { margin-left: 0; transition: transform var(--fb-dur-enter) var(--fb-ease); }
.more[aria-expanded="true"] .ic:last-child { transform: rotate(90deg); }
.others { margin-top: 4px; }
.ws-heading { margin: 8px 12px 2px; font-size: 12px; font-weight: 600; color: var(--fb-fg-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.showall { display: flex; width: calc(100% - 24px); margin: 8px 12px 0; }

/* First run and the composer. */
.hello { margin: 4px 12px 0; padding: 16px 12px 12px; border-radius: 12px; background: var(--fb-surface-1); box-shadow: var(--fb-raised); }
.hello h2 { margin: 0 0 4px; font-size: 14px; line-height: 20px; font-weight: 600; }
.hello p { margin: 0; color: var(--fb-fg-muted); }
.steps { margin: 12px 0 0; padding: 0; list-style: none; }
.steps li { position: relative; min-height: 26px; padding: 4px 0 4px 26px; font-size: 12px; line-height: 18px; color: var(--fb-fg-muted); }
.steps i { position: absolute; left: 0; top: 4px; width: 18px; height: 18px; border-radius: 50%; display: grid; place-items: center; background: var(--fb-surface-2); color: var(--fb-fg); font-size: 11px; font-weight: 600; font-style: normal; }
.steps b { color: var(--fb-fg); font-weight: 500; }
.back { display: inline-flex; align-items: center; gap: 4px; height: 28px; margin: 0 12px; padding: 0 8px 0 4px; border: 0; border-radius: 6px; background: none; color: var(--fb-fg-muted); font-size: 12px; }
.back:hover { color: var(--fb-fg); background: var(--fb-surface-1); }
.compose-title { margin: 6px 12px 0; font-size: 15px; line-height: 21px; font-weight: 600; }
.f { margin: 16px 12px 0; border: 0; padding: 0; min-width: 0; }
.f > label, .f > legend { display: block; margin: 0 0 6px; padding: 0; font-size: 12px; font-weight: 600; }
.f textarea { display: block; width: 100%; height: 84px; resize: none; padding: 8px 10px; border-radius: 6px; border: 1px solid var(--fb-divider); background: var(--fb-bg); }
.f textarea::placeholder { color: var(--fb-fg-muted); }
.kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.kind { position: relative; display: block; padding: 8px 10px; border-radius: 12px; border: 1px solid var(--fb-border); background: var(--fb-surface-1); cursor: pointer; }
.kind:hover { border-color: var(--fb-divider); }
.kind input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
.kind b { display: block; font-weight: 600; font-size: 12px; }
.kind span { font-size: 12px; color: var(--fb-fg-muted); }
.kind:has(input:checked) { border-color: var(--fb-ring); box-shadow: inset 0 0 0 1px var(--fb-ring); }
.kind:has(input:focus-visible) { outline: 2px solid Highlight; outline-offset: 2px; }
.kind.wide { grid-column: 1 / -1; display: flex; align-items: baseline; gap: 8px; }
.kind.wide b { display: inline; }
.gorow { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 14px 12px 0; }
.gorow .lead { font-size: 12px; color: var(--fb-fg-muted); }
.gorow .sp { flex: 1; }
.agent { position: relative; display: inline-flex; align-items: center; gap: 6px; min-width: 0; height: 28px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--fb-border); font-size: 12px; }
.agent:hover { border-color: var(--fb-divider); }
.agent:has(select:focus-visible) { outline: 2px solid Highlight; outline-offset: 2px; }
.agent .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agent select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.keys { color: var(--fb-fg-muted); font-size: 11px; }
.hint-ws { margin: 8px 12px 0; }
.alt { margin: 12px 12px 0; font-size: 12px; color: var(--fb-fg-muted); }
.link { border: 0; padding: 0; background: none; color: var(--fb-fg); text-decoration: underline; text-underline-offset: 2px; font: inherit; cursor: pointer; }
.drawing { margin: 0 12px; }
/* A failed read: danger before anything loaded, warning (stale) after; the designs stay on screen. */
.callout { --fb-tone: var(--fb-warning); display: flex; flex-direction: column; align-items: flex-start; gap: 8px; margin: 12px 12px 0; padding: 10px; border-radius: 6px; background: color-mix(in srgb, var(--fb-tone) 14%, var(--fb-bg)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--fb-tone) 32%, transparent); color: color-mix(in srgb, var(--fb-tone) 50%, var(--fb-fg)); font-size: 12px; line-height: 18px; }
.callout[data-tone="danger"] { --fb-tone: var(--fb-danger); }
.callout .msg { min-width: 0; overflow-wrap: anywhere; }
.callout .btn { color: var(--fb-fg); }
.updated { margin: 12px 12px 0; font-size: 12px; line-height: 18px; color: var(--fb-fg-muted); }

/* The settings menu under the gear. */
.dim { position: absolute; inset: 0; z-index: 4; background: color-mix(in srgb, var(--fb-bg) 55%, transparent); animation: fade 140ms ease-out both; }
.menu { position: absolute; top: 48px; right: 12px; z-index: 5; width: min(272px, calc(100% - 24px)); padding: 6px; border-radius: 8px; border: 1px solid var(--fb-border); background: var(--orca-popover, var(--fb-bg)); color: var(--orca-popover-foreground, var(--fb-fg)); box-shadow: var(--fb-floating); transform-origin: top right; animation: pop 150ms var(--fb-ease) both; }
@keyframes pop { from { opacity: 0; transform: scale(.96); } }
@keyframes fade { from { opacity: 0; } }
.menu h3 { margin: 8px 8px 4px; font-size: 12px; font-weight: 600; color: var(--fb-fg-muted); }
.menu h3:first-child { margin-top: 4px; }
.mi { display: flex; align-items: center; gap: 8px; width: 100%; height: 30px; padding: 0 8px; border: 0; border-radius: 6px; background: none; text-align: left; }
.mi:hover, .mi:focus { background: var(--fb-surface-1); }
/* :focus, not :focus-visible: the menu moves focus in itself, and after a mouse click the browser would not call that visible. */
.mi:focus { outline: 2px solid Highlight; outline-offset: -2px; }
.mi .ck { width: 16px; flex: none; display: grid; place-items: center; }
.mi .r { margin-left: auto; display: inline-flex; align-items: center; gap: 2px; font-size: 12px; color: var(--fb-fg-muted); }
.mi .r .ic { transition: transform var(--fb-dur-enter) var(--fb-ease); }
.mi[aria-expanded="true"] .r .ic { transform: rotate(90deg); }
.mi.opt { padding-left: 32px; height: 28px; }
.mi.opt .ck { width: 14px; }
.swatchrow { display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 8px 0 32px; }
.swatches { margin-left: auto; display: flex; gap: 5px; }
.sw { width: 14px; height: 14px; padding: 0; border: 0; border-radius: 50%; }
.sw[aria-checked="true"] { box-shadow: 0 0 0 2px var(--orca-popover, var(--fb-bg)), 0 0 0 3px var(--fb-fg); }
.sw:focus { outline: 2px solid Highlight; outline-offset: 3px; }
.msep { height: 1px; margin: 6px 4px; background: var(--fb-border); }
.mfoot { padding: 6px 8px 4px; font-size: 12px; color: var(--fb-fg-muted); }

@media (prefers-reduced-motion: reduce) {
  .spin { animation: none; }
  .menu, .dim { animation: fade 100ms linear both; }
  .design, .new, .btn, .more .ic, .mi .r .ic, .thumb iframe { transition: none; }
  .tl .bthumb iframe { transition: none; }
  .new:active, .btn:active, .design.card:active { transform: none; }
  .design.fresh { animation: fade 120ms linear both; }
}
`;
