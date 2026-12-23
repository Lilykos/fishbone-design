// The panel's stylesheet. Colours come from the fishbone tokens (panel/fishbone-tokens.css, loaded first), which read
// Orca's --orca-* variables; working is --fb-info, needs you --fb-warning, done --fb-success (UI guide §3.2). Only the
// pin colour is the person's own (a setting).
import { startersCss } from "../shared/starters-ui";

export const css = `
:root { color-scheme: light dark; --oc-pin: #c2512f; --img-ring: rgba(0, 0, 0, .1); }
html.dark { --img-ring: rgba(255, 255, 255, .1); }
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
.ell { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hint { color: var(--fb-fg-muted); font-size: 12px; }
.hint:empty { display: none; }
.error { color: var(--fb-danger-ink); font-size: 12px; line-height: 18px; margin: 6px 12px 0; }
.error:empty { display: none; }
.drop { outline: 2px dashed Highlight; outline-offset: -6px; }

/* Header (UI guide §5.1): the lockup and the gear, then the workspace as the context line, then the headline. A 6% accent wash fades out downwards onto the divider. */
.top { display: flex; flex-direction: column; padding: 12px 12px 10px; background-image: linear-gradient(180deg, var(--fb-header-wash), transparent); box-shadow: inset 0 -1px 0 var(--fb-divider); }
.lockup { display: flex; align-items: flex-start; gap: 10px; }
.logo { flex: none; width: 37px; height: 37px; }
.logo svg { width: 37px; height: 37px; }
.wm { flex: none; margin: 0; padding: 0; font: inherit; color: var(--fb-fg); --fb-wm-faded: var(--fb-fg-muted); }
.wm span { display: block; }
.wm svg { display: block; }
.ctl { margin-left: auto; height: 37px; display: flex; align-items: center; gap: 2px; }
.context { display: flex; margin-top: 6px; }
.wspick { position: relative; display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 100%; min-height: 24px; margin: -3px -4px; padding: 0 4px; border-radius: 4px; font-size: 12px; line-height: 18px; color: var(--fb-fg-muted); }
.wspick .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wspick select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.wspick:has(select:focus-visible) { outline: 2px solid Highlight; outline-offset: 2px; }
.wspick.solo .ic { display: none; }
.wspick:not(.solo):hover { background: var(--fb-surface-1); color: var(--fb-fg); }
.ib { width: 28px; height: 28px; display: grid; place-items: center; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--fb-fg-muted); }
.ib:hover { background: var(--fb-surface-1); color: var(--fb-fg); }
.ib[aria-expanded="true"] { background: var(--fb-surface-2); color: var(--fb-fg); }
.ib:active { background: var(--fb-surface-2); }
/* The headline: the pill answers "what's going on", the facts that follow it are muted. The pill never breaks in two: when it is too long for the line it truncates (its title has all of it), and the facts wrap below it. */
.headline { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 4px; row-gap: 2px; margin-top: 4px; font-size: 12px; line-height: 18px; color: var(--fb-fg-muted); }
.hl-lead { display: inline-flex; align-items: baseline; min-width: 0; max-width: 100%; white-space: nowrap; }
.hl-pill { display: block; min-width: 0; margin: -2px 0; padding: 2px 8px; overflow: hidden; text-overflow: ellipsis; border-radius: 999px; background: var(--fb-accent); color: var(--fb-accent-fg); font-weight: 600; }
.hl-sep { flex: none; }
.headline.wrapped .hl-sep { visibility: hidden; }
.hl-rest.warn { color: var(--fb-warning-ink); }

/* Buttons (UI guide §5.7). The small ones are 24px tall with a 28px target. */
.btn { position: relative; display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 28px; padding: 6px 10px; border-radius: 6px; border: 0; background: transparent; color: var(--fb-fg); font-size: 12px; line-height: 16px; font-weight: 600; white-space: nowrap; transition: transform var(--fb-dur-press) var(--fb-ease), background-color var(--fb-dur-press); }
.btn:hover { background: var(--fb-surface-1); }
.btn:active { transform: scale(.96); }
.btn:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
.btn.raised { box-shadow: var(--fb-raised); }
html.dark .btn.raised { box-shadow: 0 0 0 1px rgba(255, 255, 255, .12); }
.btn.pri { background: var(--fb-accent); color: var(--fb-accent-fg); box-shadow: none; transition: transform var(--fb-dur-press) var(--fb-ease), opacity var(--fb-dur-press); }
.btn.pri:hover { background: var(--fb-accent); opacity: .85; }
.btn.pri:active { opacity: .7; }
.btn.sm { min-height: 24px; padding: 4px 8px; gap: 4px; }
.btn.sm::after { content: ""; position: absolute; inset: -2px 0; }
.btn:disabled { opacity: .5; cursor: default; transform: none; }
.btn.busy { opacity: .6; cursor: default; transform: none; }

/* The state recipe (UI guide §3.2): the status colour at 14% over the surface, a 1px ring at 32%, and ink text. */
.tone { --t: var(--fb-fg-muted); background: color-mix(in srgb, var(--t) 14%, var(--fb-bg)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--t) 32%, transparent); color: color-mix(in srgb, var(--t) 50%, var(--fb-fg)); }
.tone.warning, .tone[data-tone="warning"] { --t: var(--fb-warning); }
.tone.danger, .tone[data-tone="danger"] { --t: var(--fb-danger); }
.tone.info { --t: var(--fb-info); }
.tone.success { --t: var(--fb-success); }
.pill { display: inline-flex; align-items: center; flex: none; padding: 1px 7px; border-radius: 999px; font-size: 11px; line-height: 16px; font-weight: 700; letter-spacing: .2px; white-space: nowrap; }

/* Cards (UI guide §5.2): raised, radius 6; the first row is the title: a 14px icon, a 13/18 semibold title, at most one control pushed right. */
.card { margin: 12px 12px 0; border-radius: 6px; overflow: hidden; box-shadow: var(--fb-raised); }
.st { display: flex; align-items: center; gap: 6px; min-height: 34px; padding: 8px 10px; }
.st h2 { margin: 0; font-size: 13px; line-height: 18px; font-weight: 600; }
.st > .ic, .st > .spin { color: var(--fb-fg-muted); }
.st .count { font-size: 11px; line-height: 16px; color: var(--fb-fg-muted); }
.st .push { display: flex; align-items: center; gap: 4px; min-width: 0; margin-left: auto; }
.st .agentmark { width: 12px; height: 12px; }
.card.tone .st > .ic, .card.tone .st .count, .card.tone .st .push { color: inherit; }
.card.working .st > .spin, .spin.info { color: var(--fb-info-ink); }
.fb-label { display: inline-block; }
.sections { display: block; }
.sections > .card[hidden] { display: none; }

/* Rows (UI guide §5.3): a 16px state column, a 13/18 title with its age, line 2 of a state pill and facts. The whole row is the target. No animation: lists are pressed often. */
.design { position: relative; border-top: 1px solid var(--fb-border); }
.design:hover { background: var(--fb-surface-1); }
.design:active { background: var(--fb-surface-2); }
.design .open { display: flex; align-items: flex-start; gap: 6px; width: 100%; min-height: 32px; padding: 8px 10px; border: 0; background: none; text-align: left; }
.design .open:focus-visible { outline-offset: -2px; }
.design .mark { flex: none; align-self: stretch; width: 16px; display: grid; place-items: center; }
.mark .rest { width: 6px; height: 6px; border-radius: 50%; background: color-mix(in srgb, var(--fb-fg-muted) 60%, transparent); }
.ic.b { stroke-width: 2.25; }
.mark .ic.warning { color: var(--fb-warning-ink); }
.mark .ic.danger { color: var(--fb-danger-ink); }
.design .tx { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.design .t1 { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.design .t { flex: 1; min-width: 0; font-size: 13px; line-height: 18px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.design .w { flex: none; font-size: 11px; line-height: 18px; color: var(--fb-fg-muted); white-space: nowrap; }
.design .s { display: flex; align-items: center; min-width: 0; font-size: 12px; line-height: 17px; color: var(--fb-fg-muted); white-space: nowrap; overflow: hidden; }
.design .s .sep { flex: none; white-space: pre; }
.design .s .ell, .design .s > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.design .note { margin: 4px 0 0; white-space: normal; }
.thumb { position: relative; display: block; flex: none; width: 40px; height: 28px; overflow: hidden; border-radius: 4px; background: var(--fb-surface-2); pointer-events: none; }
.thumb::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px var(--img-ring); pointer-events: none; }
/* Until its cover is drawn a thumbnail shows the design's title on the muted background; the frame fades in over it. */
.thumb .ph { position: absolute; inset: 0; padding: 2px 4px; overflow: hidden; color: var(--fb-fg-muted); font-size: 0; line-height: 1.2; }
.design.tile .thumb .ph { padding: 8px 10px; font-size: 12px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.thumb iframe { position: absolute; left: 0; top: 0; border: 0; transform-origin: 0 0; opacity: 0; transition: opacity 180ms ease; }
.thumb iframe.on { opacity: 1; }
.thumb:has(> iframe.on) .ph { opacity: 0; }
/* A design that can't be read: a warning mark in place of the thumbnail. */
.thumb .warn { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: var(--fb-surface-2); }
.thumb .warn svg { width: 14px; height: 14px; fill: none; stroke: var(--fb-danger-ink); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.design.tile .thumb .warn svg { width: 22px; height: 22px; }
.design.fresh { animation: row-in var(--fb-dur-enter) var(--fb-ease) both; }
@keyframes row-in { from { opacity: 0; transform: translateY(6px); } }

/* Needs you (UI guide §5.8): a card in the warning recipe. Its rows carry the sentence and the actions; the rest of the card is ink on the tint. */
.callout .design { border-top-color: color-mix(in srgb, var(--t) 32%, transparent); }
.callout .design:hover { background: color-mix(in srgb, var(--t) 8%, transparent); }
.callout .design:active { background: color-mix(in srgb, var(--t) 14%, transparent); }
.callout .design .t { color: var(--fb-fg); }
.callout .design .w, .callout .design .s { color: inherit; }
.callout .design .s.sub { display: block; white-space: normal; overflow: visible; }
.design.item { --lead: 46px; }
.design.item .open { padding-bottom: 6px; }
.design .acts { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 10px 8px calc(10px + var(--lead, 0px)); }
.design .acts[hidden] { display: none; }
.callout .btn.raised { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--t) 40%, transparent); color: var(--fb-fg); background: color-mix(in srgb, var(--fb-bg) 55%, transparent); }
.callout .btn.raised:hover { background: color-mix(in srgb, var(--fb-bg) 80%, transparent); }
.callout .btn.ghost:hover { background: color-mix(in srgb, var(--t) 14%, transparent); }
.callout .btn { color: var(--fb-fg); }
.card.callout > .wk { padding-top: 0; }

/* The Working card: what the agent is drawing (UI guide §5.4, §5.5): the sentence, two stat tiles, the segmented bar and the checklist. */
.wk { display: flex; flex-direction: column; gap: 10px; padding: 0 10px 10px; }
.wk .say { margin: 0; font-size: 12px; line-height: 18px; text-wrap: pretty; }
.wk .say b { font-weight: 600; }
.wk .say q { quotes: none; display: block; margin-top: 2px; color: var(--fb-fg-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.card.tone .wk .say { color: var(--fb-fg); }
.tiles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
.tile { display: flex; align-items: center; gap: 6px; min-width: 0; }
.tile .sq { flex: none; width: 22px; height: 22px; border-radius: 6px; display: grid; place-items: center; }
.tile .v { font-size: 13px; line-height: 16px; font-weight: 600; white-space: nowrap; }
.bar { display: flex; gap: 2px; height: 8px; }
.bar i { flex: 1; border-radius: 4px; background: var(--fb-surface-2); }
html.dark .bar i:not(.done):not(.work) { background: color-mix(in srgb, var(--fb-fg) 12%, var(--fb-bg)); }
.bar i.done { background: var(--fb-accent); }
.bar i.work { background: linear-gradient(90deg, var(--fb-info) 0%, color-mix(in srgb, var(--fb-info) 55%, white) 55%, var(--fb-info) 100%) 0 0 / 200% 100%; animation: light 2.4s linear infinite; }
@keyframes light { to { background-position: -200% 0; } }
.tl { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; }
.tl li { display: flex; align-items: center; gap: 6px; min-height: 26px; font-size: 12px; line-height: 18px; color: var(--fb-fg-muted); }
.tl .mk { flex: none; width: 16px; display: grid; place-items: center; }
.tl .t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tl .when { flex: none; font-size: 11px; color: var(--fb-fg-muted); white-space: nowrap; }
.tl li.done, .tl li.active { color: var(--fb-fg); }
.tl li.done .mk { color: var(--fb-success-ink); }
.tl li.active .mk { color: var(--fb-info-ink); }
.tl .mk .ic { stroke-width: 2.25; }
.tl li:not(.done):not(.active) .mk { color: var(--fb-fg-muted); }
/* A finished artboard's preview: the page drawn small in a 32 × 22 box, at its own proportions; a pending one is an empty dashed box. */
.tl .bthumb { display: grid; place-items: center; flex: none; width: 32px; height: 22px; pointer-events: none; }
.tl .bthumb .pg { position: relative; display: block; box-sizing: border-box; overflow: hidden; border-radius: var(--fb-radius-xs); background: var(--fb-surface-2); }
.tl .bthumb .pg::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px var(--img-ring); pointer-events: none; }
.tl .bthumb.empty .pg { background: none; border: 1px dashed var(--fb-divider); }
.tl .bthumb.empty .pg::after { display: none; }
.tl .bthumb iframe { position: absolute; left: 0; top: 0; border: 0; transform-origin: 0 0; opacity: 0; transition: opacity 180ms ease; }
.tl .bthumb iframe.on { opacity: 1; }
.wk .acts { display: flex; flex-wrap: wrap; gap: 6px; }
.wk .acts .btn.stop { color: var(--fb-fg); }
.wk .stopfail { margin: 0; font-size: 12px; line-height: 18px; color: var(--fb-danger-ink); font-weight: 600; }

/* The Designs card's rows at the end: other workspaces, show all, nothing matching. */
.linkrow { display: flex; align-items: center; gap: 6px; width: 100%; min-height: 32px; padding: 7px 10px; border: 0; border-top: 1px solid var(--fb-border); background: none; color: var(--fb-fg-muted); font-size: 12px; line-height: 18px; text-align: left; }
.linkrow[hidden] { display: none; }
.linkrow.action:hover { background: var(--fb-surface-1); color: var(--fb-fg); }
.linkrow.action:active { background: var(--fb-surface-2); }
.linkrow.action:focus-visible { outline-offset: -2px; }
.linkrow > .ic:last-child { margin-left: auto; }
.linkrow .ic:last-child { transition: transform var(--fb-dur-enter) var(--fb-ease); }
.more[aria-expanded="true"] .ic:last-child { transform: rotate(90deg); }
.others { display: block; }
.ws-heading { display: block; padding: 8px 10px 4px; border-top: 1px solid var(--fb-border); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.filter { display: block; width: calc(100% - 20px); height: 28px; margin: 0 10px 8px; border: 0; border-radius: 6px; padding: 0 8px; background: var(--fb-bg); box-shadow: inset 0 0 0 1px var(--orca-input, var(--fb-divider)); }
.filter[hidden] { display: none; }
.designs > div > .filter { margin-top: 2px; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(150px, 100%), 1fr)); gap: 10px; padding: 10px; border-top: 1px solid var(--fb-border); }
/* A narrow panel gets two columns. */
@media (max-width: 419px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.design.tile { display: block; border: 0; border-radius: 6px; overflow: hidden; background: var(--fb-surface-1); box-shadow: 0 0 0 1px var(--fb-border); }
.design.tile:hover { box-shadow: 0 0 0 1px var(--fb-ring); }
.design.tile .open { display: block; padding: 0; }
.design.tile .thumb { width: 100%; height: 110px; border-radius: 0; }
.design.tile .tx { padding: 8px 10px; }
.design.tile .t { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; white-space: normal; }
.design.tile .s { white-space: normal; flex-wrap: wrap; }
.design.tile:active { transform: scale(.985); transition: transform var(--fb-dur-press) var(--fb-ease); }
/* A narrow panel has no room for previews beside the words: the words keep the row. */
@media (max-width: 259px) {
  .design.mini .thumb, .design.item .thumb, .tl .bthumb, .tiles { display: none; }
  .design .w { display: none; }
  .design.item { --lead: 0px; }
}

/* A failed read: danger before anything loaded, warning (stale) after; the designs stay on screen (UI guide §6). */
.notice { display: flex; gap: 8px; margin: 12px 12px 0; padding: 10px; border-radius: 6px; font-size: 12px; line-height: 18px; }
.notice[hidden] { display: none; }
.noticeicon { flex: none; margin-top: 2px; }
.notice .body { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 8px; }
.notice .msg { min-width: 0; overflow-wrap: anywhere; }
.notice .btn.raised { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--t) 40%, transparent); color: var(--fb-fg); background: color-mix(in srgb, var(--fb-bg) 55%, transparent); }
/* The footer (UI guide §6, Live). */
.foot { display: flex; align-items: center; gap: 6px; margin: 12px 12px 0; font-size: 12px; line-height: 18px; color: var(--fb-fg-muted); }
.foot[hidden] { display: none; }
.foot.warn { color: var(--fb-warning-ink); }

/* Section entrance (UI guide §8): fade, a 12px rise and a 4px blur over 300ms; the blur is only on while it moves. */
.enter { animation: enter var(--fb-dur-enter) var(--fb-ease) both; animation-delay: var(--enter-delay, 0ms); }
@keyframes enter { from { opacity: 0; transform: translateY(12px); filter: blur(4px); } }

/* First run: no card, just what this does and three steps; the composer card follows. */
.remotenote { margin: 12px 12px 0; font-size: 12px; line-height: 18px; color: var(--fb-fg-muted); }
.remotenote[hidden] { display: none; }
.hello { display: flex; flex-direction: column; gap: 8px; margin: 12px 12px 0; padding: 8px 0 0; }
.hello .hi { display: flex; align-items: center; gap: 8px; color: var(--fb-fg-muted); }
.hello h2 { margin: 0; font-size: 14px; line-height: 20px; font-weight: 600; color: var(--fb-fg); }
.hello p { margin: 0; color: var(--fb-fg-muted); }
.steps { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; color: var(--fb-fg-muted); }
.steps li { position: relative; padding-left: 24px; }
.steps i { position: absolute; left: 0; top: 1px; width: 16px; height: 16px; border-radius: 50%; display: grid; place-items: center; background: var(--fb-surface-2); color: var(--fb-fg-muted); font-size: 10px; line-height: 16px; font-weight: 700; font-style: normal; }
html.dark .steps i { background: color-mix(in srgb, var(--fb-fg) 10%, var(--fb-bg)); }
.steps b { color: var(--fb-fg); font-weight: 600; }

/* The composer card (UI guide §5.2): "New design" with Cancel on its own screen; the fields, Create, and Import as its last row. */
.composercard { margin-top: 12px; }
.form { display: flex; flex-direction: column; gap: 12px; padding: 0 10px 12px; }
.field { display: flex; flex-direction: column; gap: 6px; min-width: 0; margin: 0; padding: 0; border: 0; }
.field > .lab, .field > legend { display: block; margin: 0; padding: 0; font-size: 12px; line-height: 18px; font-weight: 600; }
.field legend { margin-bottom: 12px; }
.ta { display: block; width: 100%; min-height: 64px; height: 64px; resize: none; padding: 8px 10px; border: 0; border-radius: 6px; background: var(--fb-bg); box-shadow: inset 0 0 0 1px var(--orca-input, var(--fb-divider)); font-size: 12px; line-height: 18px; }
.ta::placeholder { color: var(--fb-fg-muted); }
.ta:focus { outline: none; box-shadow: inset 0 0 0 1px var(--fb-ring), 0 0 0 2px color-mix(in srgb, var(--fb-ring) 35%, transparent); }
.kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.kind { position: relative; display: flex; flex-direction: column; gap: 1px; min-width: 0; padding: 8px 10px; border-radius: 12px; box-shadow: inset 0 0 0 1px var(--fb-border); cursor: pointer; }
.kind:hover { box-shadow: inset 0 0 0 1px var(--fb-divider); }
.kind input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
.kind b { display: block; padding-right: 16px; font-size: 12px; line-height: 18px; font-weight: 600; }
.kind span { font-size: 11px; line-height: 16px; color: var(--fb-fg-muted); }
.kind .rad { position: absolute; top: 9px; right: 10px; width: 12px; height: 12px; border-radius: 50%; box-shadow: inset 0 0 0 1px var(--fb-divider); }
.kind:has(input:checked) { background: color-mix(in srgb, var(--fb-accent) 6%, var(--fb-bg)); box-shadow: inset 0 0 0 1.5px var(--fb-accent); }
.kind:has(input:checked) .rad { box-shadow: inset 0 0 0 3.5px var(--fb-accent); }
.kind:has(input:focus-visible) { outline: 2px solid Highlight; outline-offset: 2px; }
.kind.wide { grid-column: 1 / -1; }
.agent { position: relative; display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 28px; padding: 4px 8px 4px 10px; border-radius: 6px; background: var(--fb-bg); box-shadow: inset 0 0 0 1px var(--orca-input, var(--fb-divider)); font-size: 12px; line-height: 18px; }
.agent:hover { box-shadow: inset 0 0 0 1px var(--fb-divider); }
.agent:has(select:focus-visible) { outline: 2px solid Highlight; outline-offset: 2px; }
.agent .mark { display: contents; }
.agent .label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agent .sub { color: var(--fb-fg-muted); white-space: nowrap; }
.agent .ic { margin-left: auto; color: var(--fb-fg-muted); }
.agent select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.cta { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.keys { color: var(--fb-fg-muted); font-size: 11px; line-height: 16px; }
.hint-ws { margin: 0; }
.alt { width: auto; }
.alt { flex-wrap: wrap; }
.alt .ell { flex: 1 1 auto; }
.alt .link { margin-left: auto; flex: none; border: 0; padding: 0; background: none; color: var(--fb-fg); text-decoration: underline; text-decoration-color: var(--fb-divider); text-underline-offset: 3px; font: inherit; cursor: pointer; }
.alt .link:disabled { opacity: .5; cursor: default; }
.alt .link:focus-visible { outline: 2px solid Highlight; outline-offset: 2px; }
.form .error { margin: 0; }
/* A panel this narrow stacks the option cards. */
@media (max-width: 259px) { .kinds { grid-template-columns: 1fr; } }
.form .hint { margin: 0; }

/* The settings menu under the gear (UI guide §5.10): radius 8, opaque, fact-label headings; Escape closes and focus returns to the gear. */
/* Opaque whatever the theme gives: a surface colour that is a little see-through would show the button under the menu, so the layers stack until nothing does. */
:root { --fb-menu-bg: linear-gradient(var(--fb-surface-1), var(--fb-surface-1)), linear-gradient(var(--fb-surface-1), var(--fb-surface-1)), linear-gradient(var(--fb-surface-1), var(--fb-surface-1)), linear-gradient(var(--fb-surface-1), var(--fb-surface-1)), linear-gradient(var(--fb-bg), var(--fb-bg)), var(--fb-bg); }
.dim { position: absolute; inset: 0; z-index: 4; }
.menu { position: absolute; top: 48px; right: 8px; z-index: 5; width: min(276px, calc(100% - 16px)); padding: 4px; border-radius: 8px; background: var(--fb-menu-bg); color: var(--fb-fg); box-shadow: 0 0 0 1px rgba(0, 0, 0, .08), 0 12px 40px rgba(0, 0, 0, .18); transform-origin: top right; animation: pop 150ms var(--fb-ease) both; }
html.dark .menu { box-shadow: 0 0 0 1px rgba(255, 255, 255, .08), 0 12px 40px rgba(0, 0, 0, .45); }
@keyframes pop { from { opacity: 0; transform: scale(.96); } }
@keyframes fade { from { opacity: 0; } }
.menu h3 { margin: 0; padding: 8px 8px 2px; font-size: 9.5px; line-height: 14px; font-weight: 600; letter-spacing: .4px; text-transform: uppercase; color: var(--fb-fg-muted); }
.menu h3:first-child { padding-top: 8px; }
.mi { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 28px; padding: 5px 8px; border: 0; border-radius: 4px; background: none; font-size: 12px; line-height: 18px; text-align: left; }
.mi:hover, .mi:focus { background: var(--fb-surface-2); }
html.dark .mi:hover, html.dark .mi:focus { background: color-mix(in srgb, var(--fb-fg) 10%, var(--fb-surface-1)); }
/* :focus, not :focus-visible: the menu moves focus in itself, and after a mouse click the browser would not call that visible. */
.mi:focus { outline: 2px solid Highlight; outline-offset: -2px; }
.mi .ck { width: 14px; flex: none; display: grid; place-items: center; }
.mi .r { margin-left: auto; display: inline-flex; align-items: center; gap: 2px; flex: none; font-size: 11px; line-height: 16px; color: var(--fb-fg-muted); white-space: nowrap; }
.mi:hover .r, .mi:focus .r { color: var(--fb-fg); }
.mi .r .ic { transition: transform var(--fb-dur-enter) var(--fb-ease); }
.mi[aria-expanded="true"] .r .ic { transform: rotate(90deg); }
.mi.opt { padding-left: 30px; }
.mi.opt .ck { width: 14px; }
.mi .dot { flex: none; width: 10px; height: 10px; margin-left: auto; border-radius: 50%; }
.msep { height: 1px; margin: 4px -4px; background: var(--fb-border); }
.mfoot { padding: 6px 8px 4px; font-size: 11px; line-height: 16px; color: var(--fb-fg-muted); }

/* Reduced motion (UI guide §8): no movement, scale or blur, only fades of 150ms or less; the spinner and the bar's light hold still. */
@media (prefers-reduced-motion: reduce) {
  .spin, .bar i.work { animation: none; }
  .menu { animation: fade 100ms linear both; }
  .design, .btn, .linkrow .ic, .mi .r .ic, .thumb iframe, .tl .bthumb iframe { transition: none; }
  .btn:active, .design.tile:active { transform: none; }
  .more[aria-expanded="true"] .ic:last-child, .mi[aria-expanded="true"] .r .ic { transform: none; }
  .design.fresh { animation: fade 120ms linear both; }
  .enter { animation: fade 150ms linear both; animation-delay: 0ms; }
}

${startersCss({ fg: "var(--fb-fg)", muted: "var(--fb-fg-muted)", line: "var(--fb-divider)", hover: "var(--fb-surface-1)", press: "var(--fb-surface-2)", bg: "var(--fb-bg)", ring: "var(--fb-ring)", danger: "var(--fb-danger-ink)" })}
`;
