# Large canvases: pages running before and after

A 20-artboard design, every artboard 1440 × 900, in a 1200 × 800 canvas (the fixture in
`editor/canvas.dom.test.ts`). "Running" means the artboard has an iframe; the others show an empty sheet.
Counts come from the canvas test run in happy-dom (no real rendering), so they show how many pages the
canvas keeps alive, not milliseconds.

| View                                        | Before | After |
| ------------------------------------------- | -----: | ----: |
| Fit (how a design opens), 13 %              |     20 |    20 |
| 100 %, camera over the middle of the design |     20 |     6 |
| 100 %, camera at the top-left               |     20 |     9 |
| 100 %, camera about half way down           |     20 |    12 |
| 50 %                                        |     20 |    20 |

Notes:

- Before, every artboard ran at once, whatever the view.
- After, an artboard runs when it is inside the visible area plus one extra screen on every side. A page
  that falls out of that range is let go only after 20 seconds, so panning back and forth does not reload it.
- The Fit and 50 % rows stay at 20 because every artboard really is on screen there. Fit is how a design opens,
  so a design this size still starts with all its pages running. Skipping pages that are only a few pixels
  wide at Fit would change what people see (empty sheets instead of small previews), so it is not done here.
- A page with an open comment, a selection, a text edit in progress or a previewed tweak is never let go.
