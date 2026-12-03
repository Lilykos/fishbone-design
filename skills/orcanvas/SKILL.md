---
name: orcanvas
description: Use the local Orcanvas design canvas in Orca for UI concepts, artboards, wireframes, prototypes, and revisions requested through canvas comments or tweaks.
---

# Orcanvas

Use Orcanvas when the user asks to put design work on the local canvas. It displays self-contained HTML artboards for comparison and feedback inside the current Orca workspace.

1. Work in the project the user named. Store new canvas files in its `orcanvas/` directory. Open **Orcanvas: Open canvas** once to initialise the folder and install `orcanvas/.canvas/dc.mjs`. An existing canvas can still be in `design/` and will have its own guide and CLI there.
2. Read `orcanvas/.canvas/GUIDE.md` and run `node orcanvas/.canvas/dc.mjs list` from the project root. Use `read <slug>` for an existing design or `create <slug> @brief.json` to scaffold a new one. If the workspace was opened at the canvas directory itself, use `node .canvas/dc.mjs`.
3. Write one local HTML file per artboard. Keep its assets with the design and add stable `data-dc-id` attributes to elements the user might comment on. For alternatives, use the same representative content and viewport so the layout differences are easy to compare.
4. Preserve the user's saved tweak values. For a revision requested through comments, use `resolve <slug> <number> "<what changed>"` after making the change.
5. Run `node orcanvas/.canvas/dc.mjs validate <slug>`. Give the user the canvas entry path and the design name so they can review the artboards in Orca.
