# fishbone Design: the family look, panel and canvas

## Why
The owner wants every fishbone plugin to feel like one family. fishbone Progress (the reference) and fishbone API
Usage already share a shape that fishbone Design doesn't have yet. After this work, someone moving between the three
in Orca's sidebar, or opening a Design canvas, should recognise the same product family.

## Goals
- The **panel** uses the family skeleton (UI-GUIDELINES.md §5): a quiet header (lockup, context line, gear),
  a **headline pill** with muted follow-on facts, then **raised cards** with title rows, rows per §5.3, fact labels,
  the state recipe for every state, and the §6 states with family copy.
- The **canvas** (custom editor: header, state pill, floating dock, review panel and thread, menus, send sheet,
  toasts) uses the same vocabulary: tokens, pills, cards, fact labels, menus (radius 8, opaque), dialogs (radius 12),
  buttons (§5.7) and status colours (§3.2).
- The guide gains a short **editor section** recording what the canvas decides, so later plugins with editors
  follow it.

## Non-goals
- No changes to fishbone Progress, API Usage or other plugins. A shared kit extracted to fishbone-branding comes
  later, once Design proves the pieces.
- No new features and no behaviour changes, except where the family layout moves a control (e.g. "+ New" leaves
  the header).
- No Orca changes. Must work on the owner's Orca 1.4.287 as released.

## Anti-goals
- A brand colour scheme inside the panel (guide §1.1: native first, brand second).
- Colour as decoration; anything that shouts.
- Losing what the live checks proved works: Stop, review loop, keyboard menus, 220 px layout, large-canvas rendering.

## Approaches considered
1. Panel only: the smallest change, but the canvas would stay off-family.
2. **Panel and canvas (chosen by the owner):** both surfaces in the family vocabulary, built from fishbone
   Progress's implementations, with an editor section added to the guide.
3. Shared kit first: the most consistent long term, but it touches other repos and is the slowest start.

## Decided
- Mockups first: the owner picks from HTML mockups (panel at 320 px, canvas at Orca's real width, both themes)
  before anyone builds.
- Built by Orca workers. Rules: nothing is published (no push, PR, tag or release) until the owner says so; no
  Orca changes; live checks only in the owner's running Orca.

## Left to the builders
How to structure the CSS and components, as long as they use `fishbone-tokens.css`, keep copy in
`editor/locales/en.ts`, keep tests green and add contrast tests for new colours.
