---
name: fishbone-design
description: Use the local fishbone Design canvas in Orca for UI concepts, artboards, wireframes, prototypes, and revisions requested through canvas comments or tweaks.
---

# fishbone Design

Use fishbone Design when the user asks to put design work on the local canvas. It displays self-contained HTML artboards for comparison and feedback inside the current Orca workspace.

1. Work in the project the user named. Store new canvas files in its `fishbone-design/` directory. Open **Design: Open canvas** once to initialise the folder and install `fishbone-design/.canvas/dc.mjs`. A canvas from an earlier version, in `orcanvas/` or `design/`, keeps working there and is renamed to `fishbone-design/` when Design: Open canvas opens it (a `design/` that also holds other project files stays where it is).
2. Read `fishbone-design/.canvas/GUIDE.md` and run `node fishbone-design/.canvas/dc.mjs list` from the project root. Use `read <slug>` for an existing design or `create <slug> @brief.json` to scaffold a new one. Pass JSON as `@file.json` or pipe it with `-`, never quoted on the command line, since quotes break on Windows. If the workspace was opened at the canvas directory itself, use `node .canvas/dc.mjs`.
3. Write one local HTML file per artboard. Keep its assets with the design and add stable `data-dc-id` attributes to elements the user might comment on. For alternatives, use the same representative content and viewport so the layout differences are easy to compare.
4. Preserve the user's saved tweak values. A request may name an area of the page (a box in px), images the user attached (open them), or an earlier exchange on a reopened comment; `GUIDE.md` explains each, and how to add variants of an artboard. A build request asks you to implement the design in the project's own code: follow the project's conventions and leave `fishbone-design/` unchanged. For a revision requested through comments, run the `resolve <slug> <comment id> "<what changed>"` command the request gives you after making the change; it names each comment by its id, so it resolves exactly the comments you were sent.
5. Run `node fishbone-design/.canvas/dc.mjs validate <slug>`. Give the user the canvas entry path and the design name so they can review the artboards in Orca.
