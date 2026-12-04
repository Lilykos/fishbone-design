// The panel's stylesheet. Colours come from Orca's --orca-* tokens; the four state tones below are fishbone Design's own
// (Orca has no tokens for "working", "needs you" or "done"), one set per theme like the canvas's.
export const css = `
:root { color-scheme: light dark;
  --oc-live: #6a4fa6; --oc-needs: #a86f00; --oc-done: #1f8a5b; --oc-pin: #c2512f;
  --oc-shadow: 0 1px 2px rgb(20 20 40 / .08), 0 8px 24px rgb(20 20 40 / .14);
  --ease-out: cubic-bezier(.23, 1, .32, 1); }
:root.dark { --oc-live: #a493e0; --oc-needs: #e2b052; --oc-done: #4cc38a; --oc-shadow: 0 1px 2px rgb(0 0 0 / .4), 0 8px 24px rgb(0 0 0 / .35); }
*, *::before, *::after { box-sizing: border-box; }
/* 56px at the bottom keeps Orca's floating button in the bottom-right corner clear of the last row. */
body { position: relative; margin: 0; padding: 0 0 56px; min-height: 100vh; font: 13px/1.45 var(--orca-font-sans, system-ui); color: var(--orca-foreground); background: var(--orca-background); -webkit-font-smoothing: antialiased; }
button, input, select, textarea { font: inherit; color: inherit; }
button { cursor: pointer; }
button:focus-visible, select:focus-visible, textarea:focus-visible, input:focus-visible { outline: 2px solid var(--orca-ring); outline-offset: 1px; }
[hidden] { display: none !important; }
.ic, .agentmark, .logo svg, .spin { flex: none; display: block; }
.ic { fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.spin { animation: spin .9s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
.num { font-variant-numeric: tabular-nums; }
.hint { color: var(--orca-muted-foreground); font-size: 12px; }
.error { color: var(--orca-destructive); font-size: 12px; margin: 6px 12px 0; }
.error:empty { display: none; }
.drop { outline: 2px dashed var(--orca-ring); outline-offset: -6px; }

/* Header: the mark and the name, the workspace as the picker, settings, and + New. */
.top { display: flex; align-items: center; gap: 8px; height: 48px; padding: 0 8px 0 12px; }
.logo { flex: none; width: 24px; height: 24px; }
.logo svg { width: 24px; height: 24px; }
.nm { flex: 1; display: flex; flex-direction: column; min-width: 0; line-height: 1.2; }
.nm b { font-size: 14px; font-weight: 600; letter-spacing: -.01em; }
.wspick { position: relative; display: inline-flex; align-items: center; gap: 2px; max-width: 100%; font-size: 12px; color: var(--orca-muted-foreground); }
.wspick .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wspick select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.wspick:has(select:focus-visible) { outline: 2px solid var(--orca-ring); outline-offset: 2px; border-radius: 4px; }
.wspick.solo .ic { display: none; }
.wspick:not(.solo):hover { color: var(--orca-foreground); }
.ib { width: 28px; height: 28px; display: grid; place-items: center; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--orca-muted-foreground); transition: background-color 120ms, color 120ms; }
.ib:hover, .ib[aria-expanded="true"] { background: var(--orca-accent, var(--orca-muted)); color: var(--orca-foreground); }
.new { flex: none; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px 0 8px; border: 0; border-radius: 6px; background: var(--orca-primary); color: var(--orca-primary-foreground); font-weight: 500; font-size: 12.5px; transition: transform 120ms var(--ease-out), filter 120ms; }
.new:hover { filter: brightness(1.08); }
.new:active, .btn:active { transform: scale(.97); }

/* The banner: one sentence about the agent and the next thing to do. Its tone follows the state. */
.banner { margin: 4px 12px 0; padding: 16px 15px; border-radius: 12px; background: var(--orca-card); border: 1px solid var(--orca-border); border-inline-start-width: 3px; }
.banner.needs { background: color-mix(in srgb, var(--oc-needs) 12%, var(--orca-card)); border-color: color-mix(in srgb, var(--oc-needs) 35%, var(--orca-border)); border-inline-start-color: var(--oc-needs); }
.banner.live { background: color-mix(in srgb, var(--oc-live) 12%, var(--orca-card)); border-color: color-mix(in srgb, var(--oc-live) 40%, var(--orca-border)); border-inline-start-color: var(--oc-live); }
.banner .who { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--orca-muted-foreground); }
.banner .who .text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.banner .who .text.marked { display: inline-flex; align-items: center; gap: 6px; }
.banner .who .side { flex: none; }
.banner.live .who > .spin { color: var(--oc-live); }
.banner .say { margin: 9px 0 0; font-size: 17px; line-height: 1.35; font-weight: 600; letter-spacing: -.015em; text-wrap: pretty; }
.banner .say em { font-style: normal; text-decoration: underline; text-decoration-color: color-mix(in srgb, var(--orca-foreground) 35%, transparent); text-underline-offset: 3px; }
.banner .say q { quotes: none; display: block; margin-top: 2px; font-weight: 400; font-size: 12.5px; color: var(--orca-muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.banner .acts { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 14px; }
.banner .acts .btn { height: 32px; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: 6px; border: 1px solid var(--orca-border); background: var(--orca-secondary); color: var(--orca-secondary-foreground); font-size: 12.5px; white-space: nowrap; transition: transform 120ms var(--ease-out), filter 120ms; }
.btn:hover { filter: brightness(1.08); }
.btn.pri { background: var(--orca-primary); color: var(--orca-primary-foreground); border-color: transparent; }
.btn.sm { height: 24px; padding: 0 8px; font-size: 12px; }
.btn:disabled { opacity: .5; cursor: default; filter: none; transform: none; }
/* Nothing is happening: one quiet line of facts. */
.facts { display: flex; align-items: center; gap: 8px; margin: 0 12px; padding: 4px 0 0; font-size: 12px; color: var(--orca-muted-foreground); }
.facts .d { width: 7px; height: 7px; border-radius: 50%; flex: none; background: var(--orca-muted-foreground); opacity: .6; }
.facts.on .d { background: var(--oc-done); opacity: 1; }
.facts .text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* While the agent draws, the banner is the artboards' checklist. */
.tl { margin: 10px 0 0; padding: 0; list-style: none; }
.tl li { display: flex; align-items: center; gap: 8px; min-height: 26px; padding-left: 2px; font-size: 12.5px; color: var(--orca-muted-foreground); }
.tl li span.t { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tl .mk { width: 14px; height: 14px; display: grid; place-items: center; flex: none; }
.tl li.done { color: var(--orca-foreground); }
.tl li.done .mk { color: var(--oc-done); }
.tl li.active { color: var(--orca-foreground); font-weight: 500; }
.tl li.active .mk { color: var(--oc-live); }
.tl .o { width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid var(--orca-input); }

/* Sections. */
.sec { display: flex; align-items: baseline; gap: 6px; margin: 18px 12px 4px; }
.sec h2 { margin: 0; font-size: 12px; font-weight: 600; color: var(--orca-foreground); }
.sec .c { font-size: 12px; color: var(--orca-muted-foreground); }
.sec .sp { flex: 1; }
.sec .ib { align-self: center; width: 24px; height: 24px; margin: -4px -4px -4px 0; }
.filter { display: block; width: calc(100% - 24px); height: 28px; margin: 4px 12px 6px; border: 1px solid var(--orca-input); border-radius: 6px; padding: 0 8px; background: var(--orca-background); }
.empty-line { margin: 0 12px; padding: 4px 0; }

/* Design rows: Needs you and Working (item), All designs as a list (mini), All designs as a grid (card). */
.design { position: relative; display: flex; align-items: center; gap: 8px; margin: 0 6px; padding: 0 6px; border-radius: 7px; transition: background-color 120ms; }
.design:hover { background: var(--orca-accent, var(--orca-muted)); }
.design .open { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 7px 0; border: 0; background: none; text-align: left; border-radius: 6px; }
.design.mini .open { padding: 7px 0; min-height: 34px; }
.design .tx { flex: 1; min-width: 0; }
.design .t { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.design.item .t { font-weight: 600; }
.design .s { display: flex; align-items: center; gap: 5px; font-size: 12px; color: var(--orca-muted-foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.design .s > span { overflow: hidden; text-overflow: ellipsis; }
.design .s .d { width: 7px; height: 7px; border-radius: 50%; flex: none; }
.design .s .d.done { background: var(--oc-done); }
.design .s .d.pin { background: var(--oc-pin); }
.design .s .spin { color: var(--oc-live); }
.design .w { flex: none; font-size: 12px; color: var(--orca-muted-foreground); white-space: nowrap; }
.design .unread { display: block; font-size: 12px; color: var(--orca-destructive); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.design .note { margin: 2px 0 0; white-space: normal; }
.thumb { position: relative; display: block; flex: none; overflow: hidden; background: var(--orca-muted); pointer-events: none; box-shadow: 0 0 0 1px var(--orca-border); }
.item .thumb { width: 56px; height: 36px; border-radius: 4px; }
.mini .thumb { width: 30px; height: 20px; border-radius: 3px; }
/* Until its cover is drawn a thumbnail shows the design's title on the muted background; the frame fades in over it. */
.thumb .ph { position: absolute; inset: 0; padding: 2px 4px; overflow: hidden; color: var(--orca-muted-foreground); font-size: 8px; line-height: 1.2; }
.card .thumb .ph { padding: 8px 10px; font-size: 12px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
.item .thumb .ph, .mini .thumb .ph { font-size: 0; }
.thumb iframe { position: absolute; left: 0; top: 0; border: 0; transform-origin: 0 0; opacity: 0; transition: opacity 180ms ease; }
.thumb iframe.on { opacity: 1; }
.thumb:has(> iframe.on) .ph { opacity: 0; }
/* A design that can't be read: a warning mark in place of the thumbnail. */
.thumb .warn { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; background: var(--orca-muted); }
.thumb .warn svg { width: 22px; height: 22px; fill: none; stroke: var(--orca-destructive); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.mini .thumb .warn svg, .item .thumb .warn svg { width: 14px; height: 14px; }
.design.fresh { animation: row-in 180ms var(--ease-out) both; }
@keyframes row-in { from { opacity: 0; transform: translateY(6px); } }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(150px, 100%), 1fr)); gap: 10px; margin: 0 12px; }
/* A narrow panel gets two columns. */
@media (max-width: 419px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
.design.card { display: block; margin: 0; padding: 0; border: 1px solid var(--orca-border); border-radius: var(--orca-radius, 8px); overflow: hidden; background: var(--orca-card); }
.design.card:hover { border-color: var(--orca-ring); }
.design.card .open { display: block; width: 100%; padding: 0; border-radius: 0; }
.design.card .thumb { width: 100%; height: 110px; border-radius: 0; box-shadow: none; }
.design.card .tx { padding: 8px 10px; }
.design.card .t { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; white-space: normal; }
.design.card .unread { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }

.design.card:active { transform: scale(.985); transition: transform 120ms var(--ease-out); }

/* Other workspaces' designs, closed until opened. */
.more { display: flex; align-items: center; gap: 8px; width: calc(100% - 12px); margin: 6px 6px 0; height: 32px; padding: 0 6px; border: 0; border-radius: 6px; background: none; color: var(--orca-muted-foreground); font-size: 12.5px; text-align: left; transition: background-color 120ms, color 120ms; }
.more:hover { background: var(--orca-accent, var(--orca-muted)); color: var(--orca-foreground); }
.more .ic:last-child { margin-left: 0; transition: transform 160ms var(--ease-out); }
.more[aria-expanded="true"] .ic:last-child { transform: rotate(90deg); }
.others { margin-top: 4px; }
.ws-heading { margin: 8px 12px 2px; font-size: 12px; font-weight: 600; color: var(--orca-muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.showall { display: flex; width: calc(100% - 24px); margin: 8px 12px 0; }

/* First run and the composer. */
.hello { margin: 4px 12px 0; padding: 14px 12px 12px; border-radius: 10px; background: var(--orca-card); border: 1px solid var(--orca-border); }
.hello h2 { margin: 0 0 4px; font-size: 15px; font-weight: 600; letter-spacing: -.01em; }
.hello p { margin: 0; color: var(--orca-muted-foreground); }
.steps { margin: 12px 0 0; padding: 0; list-style: none; }
.steps li { display: flex; align-items: center; gap: 8px; min-height: 26px; font-size: 12.5px; color: var(--orca-muted-foreground); }
.steps i { width: 18px; height: 18px; flex: none; border-radius: 50%; display: grid; place-items: center; background: var(--orca-muted); color: var(--orca-foreground); font-size: 11px; font-weight: 600; font-style: normal; }
.steps b { color: var(--orca-foreground); font-weight: 500; }
.back { display: inline-flex; align-items: center; gap: 4px; height: 28px; margin: 0 12px; padding: 0 8px 0 4px; border: 0; border-radius: 6px; background: none; color: var(--orca-muted-foreground); font-size: 12.5px; }
.back:hover { color: var(--orca-foreground); background: var(--orca-accent, var(--orca-muted)); }
.compose-title { margin: 6px 12px 0; font-size: 15px; font-weight: 600; letter-spacing: -.01em; }
.f { margin: 16px 12px 0; border: 0; padding: 0; min-width: 0; }
.f > label, .f > legend { display: block; margin: 0 0 6px; padding: 0; font-size: 12px; font-weight: 600; }
.f textarea { display: block; width: 100%; height: 84px; resize: none; padding: 8px 10px; border-radius: 7px; border: 1px solid var(--orca-input); background: var(--orca-background); }
.f textarea:focus { outline: 0; border-color: var(--orca-ring); box-shadow: 0 0 0 3px color-mix(in srgb, var(--orca-ring) 22%, transparent); }
.f textarea::placeholder { color: var(--orca-muted-foreground); }
.kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.kind { position: relative; display: block; padding: 8px 10px; border-radius: 7px; border: 1px solid var(--orca-border); background: var(--orca-card); cursor: pointer; transition: border-color 120ms; }
.kind:hover { border-color: var(--orca-input); }
.kind input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
.kind b { display: block; font-weight: 600; font-size: 12.5px; }
.kind span { font-size: 11.5px; color: var(--orca-muted-foreground); }
.kind:has(input:checked) { border-color: var(--orca-ring); box-shadow: inset 0 0 0 1px var(--orca-ring); }
.kind:has(input:focus-visible) { outline: 2px solid var(--orca-ring); outline-offset: 1px; }
.kind.wide { grid-column: 1 / -1; display: flex; align-items: baseline; gap: 8px; }
.kind.wide b { display: inline; }
.gorow { display: flex; align-items: center; gap: 8px; margin: 14px 12px 0; }
.gorow .lead { font-size: 12px; color: var(--orca-muted-foreground); }
.gorow .sp { flex: 1; }
.agent { position: relative; display: inline-flex; align-items: center; gap: 6px; min-width: 0; height: 28px; padding: 0 8px; border-radius: 6px; border: 1px solid var(--orca-border); font-size: 12.5px; }
.agent:hover { border-color: var(--orca-input); }
.agent:has(select:focus-visible) { outline: 2px solid var(--orca-ring); outline-offset: 1px; }
.agent .label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.agent select { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.keys { opacity: .7; font-size: 11px; }
.hint-ws { margin: 8px 12px 0; }
.alt { margin: 12px 12px 0; font-size: 12px; color: var(--orca-muted-foreground); }
.link { border: 0; padding: 0; background: none; color: var(--orca-foreground); text-decoration: underline; text-underline-offset: 2px; font: inherit; cursor: pointer; }
.drawing { margin: 0 12px; }
.loadnote { display: flex; align-items: center; gap: 8px; margin: 0 12px 8px; }

/* The settings menu under the gear. */
.dim { position: absolute; inset: 48px 0 0; z-index: 4; background: color-mix(in srgb, var(--orca-background) 55%, transparent); animation: fade 140ms ease-out both; }
.menu { position: absolute; top: 44px; right: 12px; z-index: 5; width: min(272px, calc(100% - 24px)); padding: 6px; border-radius: 10px; border: 1px solid var(--orca-border); background: var(--orca-popover, var(--orca-background)); color: var(--orca-popover-foreground, var(--orca-foreground)); box-shadow: var(--oc-shadow); transform-origin: top right; animation: pop 150ms var(--ease-out) both; }
@keyframes pop { from { opacity: 0; transform: scale(.96); } }
@keyframes fade { from { opacity: 0; } }
.menu h3 { margin: 8px 8px 4px; font-size: 11.5px; font-weight: 600; color: var(--orca-muted-foreground); }
.menu h3:first-child { margin-top: 4px; }
.mi { display: flex; align-items: center; gap: 8px; width: 100%; height: 30px; padding: 0 8px; border: 0; border-radius: 6px; background: none; text-align: left; }
.mi:hover, .mi:focus-visible { background: var(--orca-accent, var(--orca-muted)); outline: 0; }
.mi .ck { width: 16px; flex: none; display: grid; place-items: center; }
.mi .r { margin-left: auto; display: inline-flex; align-items: center; gap: 2px; font-size: 12px; color: var(--orca-muted-foreground); }
.mi .r .ic { transition: transform 160ms var(--ease-out); }
.mi[aria-expanded="true"] .r .ic { transform: rotate(90deg); }
.mi.opt { padding-left: 32px; height: 28px; }
.mi.opt .ck { width: 14px; }
.swatchrow { display: flex; align-items: center; gap: 8px; height: 30px; padding: 0 8px 0 32px; }
.swatches { margin-left: auto; display: flex; gap: 5px; }
.sw { width: 14px; height: 14px; padding: 0; border: 0; border-radius: 50%; }
.sw[aria-checked="true"] { box-shadow: 0 0 0 2px var(--orca-popover, var(--orca-background)), 0 0 0 3px var(--orca-foreground); }
.sw:focus-visible { outline: 2px solid var(--orca-ring); outline-offset: 3px; }
.msep { height: 1px; margin: 6px 4px; background: var(--orca-border); }
.mfoot { padding: 6px 8px 4px; font-size: 11.5px; color: var(--orca-muted-foreground); }

@media (prefers-reduced-motion: reduce) {
  .spin { animation: none; }
  .menu, .dim { animation: fade 100ms linear both; }
  .design, .new, .btn, .more .ic, .mi .r .ic, .thumb iframe { transition: none; }
  .new:active, .btn:active, .design.card:active { transform: none; }
  .design.fresh { animation: fade 120ms linear both; }
}
`;
