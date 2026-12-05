# fishbone Design

Formerly “Design canvas” (plugin id design-canvas).

Where you and your agents design together, in [Orca](https://github.com/stablyai/orca). Your agent draws
designs as HTML artboards in `fishbone-design/`; you look at them side by side on a canvas, point at what should
change, move things, fix text and tune values, and the agent revises. The designs are files in your repo,
so the agent that drew them can build them too.

![The fishbone Design canvas in Orca: four artboards of a tea shop landing page, the floating toolbar, and the Review thread on the right with a comment Claude has resolved and one waiting to be sent.](docs/images/canvas-review-dark.png)

A port of the MIT-licensed Paseo plugin
[paseo-design-canvas](https://github.com/961853266hyt/paseo-plugins/tree/main/plugins/design-canvas)
0.4.1, with fixes for what got in the way in real use (see [CHANGELOG](CHANGELOG.md)). Designs made with
the Paseo plugin open unchanged.

## Use it

1. **Start a design.** Open the **fishbone Design** panel in the right sidebar (the status bar item and **Design: Open panel** do the same; or press `Cmd/Ctrl+Alt+D` for
   **Design: Open canvas**, which creates `fishbone-design/canvas.design.json` the first time). Describe what you want,
   pick the agent, and press **Create** (`Cmd/Ctrl+Enter`). The agent draws it as HTML artboards in `fishbone-design/`,
   and the canvas opens on them. An agent has to be installed; with none running, the panel starts one.
   While it draws, the panel's banner shows the checklist with a thumbnail for each artboard as it finishes,
   and a **Stop** button if fishbone Design started the agent.

   ![The panel's drawing banner at 320 px wide: a checklist of five artboards with thumbnails, Watch on canvas and Stop.](docs/images/drawing-banner-dark.png)

2. **Point at what should change.** Press **Comment** (`C`) and click an element. It picks the nearest named
   element (Alt+click picks the exact one). Write what should change. The popover's ↑ steps to the parent
   element and ↓ back to the child.
3. **Send it.** Comments wait as numbered pins until **Send to the agent**, which shows the exact request first
   and lets you pick the agent, or start Claude when none is running. The agent reads the request and revises
   the design.

   ![The Send these comments sheet: the exact request text, a choice of agent, Cancel and Send.](docs/images/send-sheet-dark.png)

4. **Check the result.** A pin turns green when the agent has resolved its comment; open the pin to read the
   agent's note. Tweak the design with **Tweaks**, which shows the values the agent declared (colors, sliders,
   switches, choices); changes show on every artboard as you drag, and are saved to the design's `tweaks.css`.

More on the canvas:

- **Tools:** **Move** (`V`) drags a named element, and dragging the bottom-right handle of the selected one
  resizes it (Shift keeps the ratio). **Hand** (`H`, or hold Space) pans, and **Preview** (`P`) turns off
  selecting and commenting, so the design works as it would in a browser.
- **Navigate:** scroll to pan, `Cmd/Ctrl`+scroll to zoom, `+` and `-` to zoom, `0` to fit, `1` for 100%, `Shift+G` for the layout grid.
  `Cmd/Ctrl+Z` undoes moves, resizes and text edits.
- **Designs:** **Design: New design…** opens the canvas on its new-design card. The **fishbone Design** panel is an inbox:
  a banner says what the agent is doing, **Needs you** lists designs with comments to send or changes to review,
  **Working** shows what is being drawn, and **All designs** lists the rest with live thumbnails (as a list or a
  grid), with the other workspaces' designs one row away. **+ New** opens the composer, the gear opens the
  settings, and exported zips can be imported. It follows Orca's light and dark themes.

  | Dark | Light |
  | --- | --- |
  | ![The panel in dark: a design under Needs you with one comment not sent yet, and a Send button.](docs/images/panel-needs-you-dark.png) | ![The same panel in the light theme.](docs/images/panel-needs-you-light.png) |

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
node fishbone-design/.canvas/dc.mjs create <slug> '<json>'      # set a design up
node fishbone-design/.canvas/dc.mjs list | read <slug> [--all]  # what's there, open comments, tweak values
node fishbone-design/.canvas/dc.mjs resolve <slug> <comment id> "what changed" ...  # ids as the request names them
node fishbone-design/.canvas/dc.mjs tweaks <slug> '<json list>'
node fishbone-design/.canvas/dc.mjs validate [slug]
```

## Files

Everything lives under `fishbone-design/`: `<slug>/design.json` (artboards, tweaks), one `<artboard>.html` per
artboard, `comments.json`, `tweaks.json`/`tweaks.css`, and `.requests/`; `canvas.design.json` opens the
canvas and remembers which agent session drew each design; `.canvas/` holds the CLI and guide. A
`fishbone-design/README.md` you (or Paseo) wrote is left alone. A canvas from an earlier version, in `orcanvas/` or `design/`, keeps working where it is. It is renamed to
`fishbone-design/` only when you open it (Design: Open canvas, its `canvas.design.json`, or New design); close any tab
showing its old `canvas.design.json` first. A `design/` that holds anything besides the canvas's own files and design
folders is not renamed and stays in use where it is, and nothing is renamed when the workspace is the canvas folder itself.

For repeatable canvas work across projects, install the [fishbone Design skill](skills/fishbone-design/SKILL.md).

## Security

The plugin runs a Node worker with your user's access (`trusted-worker`) and asks for: `workspace:read`,
`workspace:write`, `agent:read`, `agent:launch`, `terminal:send` (only to type the one-line pointer into an
agent), `storage:own`, `settings:own`, `notifications:show`. The worker and the agents' command-line tool read and write only
under each workspace's `fishbone-design/`. Before each read or write they follow symlinks, and refuse a design
folder, a file in one, or `.trash/` that leads outside `fishbone-design/`, and a `fishbone-design/` that leads
outside its workspace. A link swapped in between that check and the write itself is not caught. Artboards run in
sandboxed iframes, each a document of the plugin's own whose first element is a content security policy that blocks
network loads; the page's markup follows it. A page whose HTML is over 8 MB, whose files add up to over 24 MB
(counting each copy), or that refers to files more than 2000 times is not drawn, and its board says why;
a design's own script can still navigate its frame, so open only designs you trust. Thumbnails and previews are
drawn without running the page's scripts.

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

Licensed MIT; see [LICENSE](LICENSE) for both copyright lines.
