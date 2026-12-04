# Large canvases: pages running before and after

A 20-artboard design, every artboard 1440 × 900, in a 1200 × 800 canvas (the fixture in
`editor/canvas.dom.test.ts`). "Running" means the artboard has an iframe; the others show an empty sheet.
Counts come from the canvas test run in happy-dom (no real rendering), so they show how many pages the
canvas keeps alive, not milliseconds.

| View                                        | Before | After |
| ------------------------------------------- | -----: | ----: |
| Fit (how a design opens), 13 %              |     20 |    20, started 4 at a time |
| 100 %, camera over the middle of the design |     20 |     6 |
| 100 %, camera at the top-left               |     20 |     9 |
| 100 %, camera about half way down           |     20 |    12 |
| 50 %                                        |     20 |    20, started 4 at a time |

Where every artboard is on screen (Fit, 50 %) the pages are no longer all started at once. A design of more than
6 artboards starts its pages 4 at a time, nearest the centre of the view first. The next page starts as soon as one
of the four reports ready, or 2 seconds after it started if it has not (so one slow page cannot hold up the rest).
Boards waiting their turn show the empty sheet. The order is worked out again whenever the view moves, and a board
the person works in (open comment, selection, text edit) starts at once, ahead of the queue.

Time until all 20 pages have started, the same fixture at Fit (measured in the canvas test, with the page's
"ready" simulated after a fixed delay):

| Each page takes to load | All 20 started after |
| ----------------------- | -------------------: |
| 100 ms                  |               0.8 s  |
| 300 ms                  |               1.5 s  |
| 1 s                     |               4.5 s  |
| never (worst case)      |               8.5 s  |

Before, all 20 started at the same moment, which is what made the first seconds heavy.

Notes:

- Before, every artboard ran at once, whatever the view.
- After, an artboard runs when it is inside the visible area plus one extra screen on every side. A page
  that falls out of that range is let go only after 20 seconds, so panning back and forth does not reload it.
- Every page still ends up running at Fit and 50 %; only the order and the pace change. A design of 6 boards or
  fewer starts them all at once, as before.
- A page with an open comment, a selection, a text edit in progress or a previewed tweak is never let go.
