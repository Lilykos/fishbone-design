# fishbone Design

Formerly Orcanvas (plugin id `orcanvas`), and before that “Design canvas” (`design-canvas`).

Where you and your agents design together, in [Orca](https://github.com/stablyai/orca). Your agent draws
designs as HTML artboards in `fishbone-design/`; you look at them side by side on a canvas, point at what should
change, move things, fix text and tune values, and the agent revises. The designs are files in your repo,
so the agent that drew them can build them too.

[![Watch the 54-second fishbone Design preview. A pinned comment asks the agent to make the ticket button orange.](https://lilykos.github.io/fishbone-design/media/poster.jpg)](https://lilykos.github.io/fishbone-design/#demo)

**[Watch the narrated demo (0:54)](https://lilykos.github.io/fishbone-design/#demo)** · [Explore the features](https://lilykos.github.io/fishbone-design/#features) · [Download the MP4](https://lilykos.github.io/fishbone-design/media/demo.mp4)

Follow a festival site from its first brief to a build request. The video previews Studio, Compare and
in-panel model controls. The [installation guide](https://lilykos.github.io/fishbone-design/#install) covers the released v1.1.0 plugin.

A port of the MIT-licensed Paseo plugin
[paseo-design-canvas](https://github.com/961853266hyt/paseo-plugins/tree/main/plugins/design-canvas)
0.4.1, with fixes for what got in the way in real use (see [CHANGELOG](CHANGELOG.md)). Designs made with
the Paseo plugin open unchanged.

## Install

Run `orca plugin install Lilykos/fishbone-design`, then approve the access Orca lists. It needs Orca 1.4.274 or
newer. Open the **fishbone Design** panel from the right sidebar to start.

## Use it

![The fishbone Design canvas in Orca: four artboards of a tea shop landing page, the floating toolbar, and the Review thread on the right with a comment Claude has resolved and one waiting to be sent.](docs/images/canvas-review-dark.png)

1. **Start a design.** Open the **fishbone Design** panel in the right sidebar (the status bar item and **Design: Open panel** do the same; or press `Cmd/Ctrl+Alt+G` for
   **Design: Open canvas**, which creates `fishbone-design/canvas.design.json` the first time). Describe what you want,
   pick the agent, and press **Create** (`Cmd/Ctrl+Enter`). The agent draws it as HTML artboards in `fishbone-design/`,
   and the canvas opens on them. An agent has to be installed; with none running, the panel starts one.
   Under the brief, **Template** fills it with a starting point to edit, **Screenshot** takes an image of what exists
   today (the agent looks at it first), and **URL** gives the agent a web address to open itself.
   While it draws, the panel's banner shows the checklist with a thumbnail for each artboard as it finishes,
   and a **Stop** button if fishbone Design started the agent.

   ![The panel's drawing banner at 320 px wide: Claude is drawing the Quiet Leaf landing page, with a checklist of five artboards (three done with thumbnails, one being drawn, one still to come), Watch on canvas and Stop.](docs/images/drawing-banner-dark.png)

2. **Point at what should change.** Press **Comment** (`C`) and click an element. It picks the nearest named
   element (Alt+click picks the exact one). Write what should change. The popover's ↑ steps to the parent
   element and ↓ back to the child. To point at a part of the page instead, drag a box. A comment can carry up to
   three images: paste, drop or **Attach image**.
3. **Send it.** Comments wait as numbered pins until **Send to the agent**, which shows the exact request first
   and lets you pick the agent, or start Claude when none is running. The agent reads the request and revises
   the design.

   ![The Send these comments sheet: the comment's design and artboard, the exact request text the agent will read, the agent to send it to (Claude), and Cancel and Send.](docs/images/send-sheet-dark.png)

4. **Check the result.** A pin turns green when the agent has resolved its comment; open the pin to read the
   agent's note. Not right yet? **Reopen** it, with a reply if you like, and it goes out with the next Send along
   with what was said so far. Tweak the design with **Tweaks**, which shows the values the agent declared (colors, sliders,
   switches, choices); changes show on every artboard as you drag, and are saved to the design's `tweaks.css`.

More on the canvas:

- **Tools:** **Move** (`V`) drags a named element, and dragging the bottom-right handle of the selected one
  resizes it (Shift keeps the ratio). **Hand** (`H`, or hold Space) pans, and **Preview** (`P`) turns off
  selecting and commenting, so the design works as it would in a browser.
- **Artboards:** drag an artboard's right edge to see its page at another width; its size label (or a right-click)
  opens a menu with Mobile, Tablet and Desktop, and **Export PNG** for a 2x picture of the whole artboard.
- **Variants:** **Ask for variants…** in an artboard's menu asks the agent for 2 or 3 alternatives, drawn beside the
  original and marked "1 of 3". **Keep this one** removes the others (it can be undone right after).
- **Build it:** when a design is approved, **Build this design…** (design menu) or **Build this artboard…** (artboard
  menu) asks the agent to build it in your project's code, with the tweak values and what was decided in review.
- **Checks:** the **Checks** tab lists text with too little contrast, images without a description, pages that scroll
  sideways and text cut off by its box. Click a finding to see its element; **Add as comment** sends it with the rest.
- **Export:** the canvas's design menu exports a design as a zip to import elsewhere, or with **Export as HTML** as
  one file that opens in any browser and prints one artboard per page (print it to get a PDF).
- **History:** the pages, and the stylesheets, scripts and images they use from the design's folder, are kept
  before every request that changes a design. Under Review, each round has
  **See before**, a read-only look at the pages as they were, and **Restore**, which can be undone.
- **Navigate:** scroll to pan, `Cmd/Ctrl`+scroll to zoom, `+` and `-` to zoom, `0` to fit, `1` for 100%, `Shift+G` for the layout grid.
  `Cmd/Ctrl+Z` undoes moves, resizes and text edits.
- **Designs:** **Design: New design…** opens the canvas on its new-design card. The **fishbone Design** panel is an inbox.
  Its headline says what is going on (“2 comments to send”, “Claude is drawing, 4 of 5”). **Needs you** lists designs
  with comments to send (Send) or changes to review (Review changes); **Working** appears only while an agent draws,
  with the artboard checklist, Watch on canvas and Stop; and **Designs** lists the rest, each with a thumbnail and its
  state, and the other workspaces' designs one row away. **+ New** opens the composer, the gear opens the settings,
  and exported zips can be imported. Workspaces on another machine are listed but not supported yet. It follows
  Orca's light and dark themes.

  | Dark | Light |
  | --- | --- |
  | ![The panel in dark: two designs under Needs you, each with a comment not sent yet and a Send button, above the Designs list.](docs/images/panel-needs-you-dark.png) | ![The same panel in the light theme.](docs/images/panel-needs-you-light.png) |

## Settings

Settings › Plugins › fishbone Design: default agent, how new designs start (wireframe or high fidelity), whether the canvas
opens on create, the designs list (grid or list), other workspaces, the pin colour for unsent comments, showing the
request before sending, and desktop notifications when the agent finishes or needs an answer.

## How the agent hears you

Orca plugins can't add agent tools yet, so the canvas writes each request to
`fishbone-design/<slug>/.requests/<time>-<kind>.md` and types one line into the agent's terminal:
`Read fishbone-design/<slug>/.requests/… and do what it asks.` It goes to the agent that drew the design (resumed if
it was closed), else the only agent in the workspace, else the one you pick.

For a new agent, Orca's desktop picker offers the installed agents and their model and thinking
options. The default agent in fishbone Design settings preselects an agent. The request is written after
you confirm. Orca versions without the native picker offer the agent list in fishbone Design.

Agents work with a small CLI the canvas installs at `fishbone-design/.canvas/dc.mjs` (guide:
`fishbone-design/.canvas/GUIDE.md`):

```bash
node fishbone-design/.canvas/dc.mjs create <slug> <json> [--request <id>]  # set a design up
node fishbone-design/.canvas/dc.mjs list                                   # designs, with artboard and open-comment counts
node fishbone-design/.canvas/dc.mjs read <slug> [--all]                    # manifest, open comments (--all: resolved too), tweak values
node fishbone-design/.canvas/dc.mjs resolve <slug> <id|n> <note> ...       # comments by the ids the request names, one note each
node fishbone-design/.canvas/dc.mjs tweaks <slug> <json>                   # replace the design's tweaks (a JSON list)
node fishbone-design/.canvas/dc.mjs validate [slug]                        # check manifests, comments, tweak values and pages
```

A JSON argument is the text itself, `@file` (the file's contents) or `-` (stdin). Put JSON in a file or pipe it
rather than quoting it, since quotes break in cmd.exe and PowerShell 5.1.

## Files

Everything lives under `fishbone-design/`: `<slug>/design.json` (artboards, tweaks), one `<artboard>.html` per
artboard, `comments.json` (with its images in `.comments/`), `tweaks.json`/`tweaks.css`, `.requests/`, and
`.snapshots/` (the pages before each of the newest 20 rounds); `canvas.design.json` opens the
canvas and remembers which agent session drew each design; `.canvas/` holds the CLI and guide, and `.briefs/` the screenshots new designs started from. A
`fishbone-design/README.md` you (or Paseo) wrote is left alone. A canvas from an earlier version, in `orcanvas/` or `design/`, keeps working where it is. It is renamed to
`fishbone-design/` only when you open it (Design: Open canvas, its `canvas.design.json`, or New design); close any tab
showing its old `canvas.design.json` first. A `design/` that holds anything besides the canvas's own files and design
folders is not renamed and stays in use where it is, and nothing is renamed when the workspace is the canvas folder itself.

For repeatable canvas work across projects, install the [fishbone Design skill](skills/fishbone-design/SKILL.md).

## Security

The plugin runs a Node worker with your user's access (`trusted-worker`) and asks for: `workspace:read`,
`workspace:write`, `agent:read`, `agent:launch`, `terminal:send` (to type the one-line pointer into an agent, and
the Escape that Stop presses), `storage:own`, `settings:own`, `notifications:show`. The worker and the agents'
command-line tool read and write only under each workspace's `fishbone-design/`. Before each read or write they
follow symlinks, and refuse a design folder, a file in one, or `.trash/` that leads outside `fishbone-design/`, and a
`fishbone-design/` that leads outside its workspace. A link swapped in between that check and the write itself is not
caught. Stop ends the turn of a Claude or Codex agent that fishbone Design started: it presses Escape in the agent's
terminal (or uses Orca's own interrupt where this Orca has one), never Ctrl+C, and the agent's session stays.
Artboards run in sandboxed iframes, each a document of the plugin's own whose first element is a content security
policy that blocks network loads; the page's markup follows it. Links and form submits in an artboard cannot take
its frame to another page, and a meta refresh is cancelled. A design's own script can still navigate its frame (and
may make a request); the canvas notices, ignores that page and loads the design again, so open only designs you
trust. A page whose HTML is over 8 MB, whose files add up to over 24 MB (counting each copy), or that refers to files
more than 2000 times is not drawn, and its board says why. Thumbnails and previews are drawn without running the
page's scripts.

## Uninstall

Run `orca plugin uninstall lilykos.fishbone-design`. The plugin goes, and the `fishbone-design/` folders in your
workspaces stay: your designs, `comments.json` and the CLI copy under `.canvas/` are yours, so delete a folder
yourself if you want it gone.

## Develop

Source: [github.com/Lilykos/fishbone-design](https://github.com/Lilykos/fishbone-design).

```bash
npm install && npm run vendor      # installs the dev and test dependencies (happy-dom too); bundles vendor/zod.js and assets/dc.mjs
orca plugin types .                # once in a fresh checkout: writes the .orca/types that tsconfig.json extends
orca plugin test . && npx tsc -p . && orca plugin check .
orca plugin dev load .             # asks for approval
```

Keep test designs **outside** this folder (e.g. `../orca-design-playground/`): files written into a dev
plugin's folder hot-reload it, which interrupts requests in flight.

Third-party licences (zod, Antonio font): see [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md).

Licensed MIT; see [LICENSE](LICENSE) for both copyright lines.
