# Changelog

## 1.0.0

**Renamed to fishbone Design**, part of the fishbone family of Orca plugins. The plugin id is now
`fishbone-design` (it was `orcanvas`), the commands are `fishbone-design.openCanvas` and
`fishbone-design.newDesign`, the skill is `skills/fishbone-design`, and the repository is
`Lilykos/fishbone-design`. Designs now live in `fishbone-design/`; a canvas in `orcanvas/` or `design/` is
renamed to it the first time it is opened. Load it as a new plugin; saved settings and panel preferences reset.

- **New designs stay "drawing", whichever way the request arrived:** a design made for a brief is "drawing" until the run ends and "drew" after it, also when the brief went to an agent that was already running and every board landed at once. It is decided by the request, not by counting boards.
- **A canvas opened on a new design shows nothing as Changed:** when the canvas opens by itself while a new design is drawn, its boards carry no Changed tags and no "changed N artboards" pill. The panel still says "Claude drew <name>" until you open the finished design.
- **The workspace picker follows Orca's list:** a project added in Orca (and its workspace opened) is listed and followed without restarting the plugin, and the designs of a removed project no longer count under "designs in other workspaces". The worker listens to workspace.created, workspace.changed and workspace.removed.
- **The "Sent to" card clears:** it goes when the agent's turn ends or a design changes after the request, and says "It shows up here and on the canvas as soon as something is drawn", which is true for a new design and for a revision.
- **Stop works from another workspace:** when the agent is in a workspace you are not looking at, Stop switches to that workspace first and then presses Escape. If Orca won't switch, the banner says "Couldn't stop the agent. Open <workspace> and try again".
- **The panel catches up after a restart:** when the plugin's worker restarts, or the panel is shown or the window focused again, the panel loads again instead of keeping old numbers.
- **The status bar item stays current:** it follows the focused workspace and the agent's status in every workspace, goes back to plain "Design" when that workspace doesn't use the canvas, and stops counting a workspace that was removed. It now also listens for workspaces being created and removed.
- **"Drawing" for a new design:** a design the agent makes from nothing reads "drawing" until the run ends and "drew" after it, not "revising" and "revised". Designs that were there before the request still read "revising" and "revised".
- **Stop stays available:** the agents fishbone Design started are remembered in the plugin's own storage, so Stop is still there after the plugin restarts and when a later request goes to the same agent. Agents you started yourself still get no Stop.
- **The banner names the right design:** after an agent finishes it names the design it just worked on (drew, revised, resolved comments), not the newest one in Needs you. A design left half drawn after Stop shows in Needs you as "Not finished", and the banner says the agent was stopped while drawing it.
- **Settings menu keys and focus ring:** the gear menu takes focus however it was opened, arrows, Home, End, Enter and Escape work from anywhere in the panel, and the focused row has a clear ring.
- **Running agent stays current:** the New design screen asks for the running agents again when agents or terminals change and when it opens; if the chosen agent is gone, it falls back to a new agent and the choice can be changed.
- **Agents are named by kind:** "Claude" or "Codex" instead of the terminal's long title, in the Send button, the working note, the resolved-by line and the Send menu (which adds a short terminal id).
- **Narrow panels:** at about 220 px the row's Send button shrinks to its icon so the title has room; the Send button on the canvas stays on one line and the Review button in the comments header is no longer cut off.
- **Stop in the drawing banner:** when fishbone Design started a Claude or Codex agent, the banner has a Stop button that ends the agent's turn (it presses Escape in the agent's terminal); the agent's session stays, so you can tell it to carry on. Hidden for agents you started yourself and for other agents.
- **Large designs stay smooth:** only artboards on screen, or within one screen of it, run their page; the others show an
  empty sheet with their label and come alive as you pan or zoom towards them. When the whole design is on screen its pages start four at a time,
  nearest the centre first. A page you are working in is never dropped and starts at once.
- **Settings:** nine settings under Settings › Plugins › fishbone Design (new capability `settings:own`).
- **Agent status and the banner sentence:** each workspace's agent state, the design being drawn (artboard by
  artboard), which designs need you, and one sentence for the panel banner, the status bar and notifications.
  The worker now also subscribes to `agent.status.changed`.
- **Comment rounds:** a design's comments grouped by the request that carried them.
- **Panel rebuilt as an inbox:** the logo and workspace picker, a banner (neutral, violet while the agent draws,
  amber when something needs you), the sections Needs you / Working / All designs, a focused "+ New" composer,
  a first-run screen, and a settings menu under the gear. The designs list defaults to rows. The panel no longer
  keeps its own grid/list or other-workspaces choices: the grid/list choice is the "Designs list" setting.
- **Previews on the drawing checklist:** while an agent draws, each finished artboard on the banner's checklist shows a
  small preview of its page, in a 48 × 32 box at the page's proportions; the artboards still to come show an empty box.
  The previews draw the page without running its scripts or loading anything. They hide in a panel 240 px wide or
  narrower, and don't fade in when reduced motion is on.

**The fishbone look.** The plugin now follows the fishbone family's UI guide, like fishbone Progress.

- **Logo and header:** the manifest and editor icons are the fishbone Design icon, the panel's sidebar icon is the
  fishbone path icon (it was the `layers` icon), and the panel header shows the logo and the "fishbone Design" wordmark,
  with the workspace as the context line. The brand files are in `branding/fishbone/`.
- **Colours:** the panel loads the shared fishbone tokens (`panel/fishbone-tokens.css`). Working is info blue instead
  of violet, needs you is warning amber, done is success green, and small status text uses the tokens' ink so it
  passes contrast. The canvas's working pills, pulsing dot and status colours match.
- **Banner:** the 3px inline-start strip is gone. The banner is a callout in the family's state recipe.
- **States:** a failed read before anything loaded is an error with Try again; a failed refresh later is a warning
  that says when the shown designs were read, and keeps them. The list ends with "Updated 3m ago".
- **Copy and polish:** times read `5m ago` and `2h ago`; Retry is Try again; focus rings use the system highlight;
  radii, type sizes and spacing follow the guide's scales.
- **Command and status bar:** new command "Design: Open panel" (`fishbone-design.openPanel`); the status bar item
  reads "Design" or "Design · 2 to review", opens the panel, and is tinted only when something needs you.
- **Requires Orca 1.4.274 or newer** (`engines.orca`), for the path icon.

**The panel in the family look** (shared with fishbone Progress and API Usage).

- **Header and headline:** the lockup and gear, the workspace as a quiet context line, then one headline pill that says what is going on ("1 design waiting for your review, 3 comments to send", "Claude is drawing, 3 of 5", "3 designs, Claude finished 12m ago", "3 designs, not refreshed for 12m"). At 220 px the pill truncates and the facts wrap below it.
- **Cards:** Needs you is a warning callout whose rows carry the sentence and the actions (Review changes, Later, Send, Open). Working is a card only while the agent draws: the sentence, stat tiles, a segmented bar and the checklist, with Watch on canvas and Stop. Designs is a raised card with + New as its one control; each row has a state column, a state pill and its facts. Other workspaces, Show all and the filter (from 8 designs) are rows inside it. The old Working list is gone: a design that is drawing shows "Drawing 3 of 5" on its row.
- **New design, first run and settings:** New design is a card with Cancel, option cards for how finished, "Drawn by" and Import a .zip. The first run is the explanation with three steps, then that card. The settings menu has fact-label headings; Pin colour is a row that opens the four colours.
- **States and motion:** a failed read is a notice with Try again (warning when the old list stays, danger before anything loaded), the footer says when the designs last changed, and sections enter with a short rise (reduced motion keeps only a fade). At 220 px the thumbnails, ages and stat tiles give way to the words.

**The canvas in the family look.**

- **The canvas in the fishbone family look:** the header has the accent wash and a family state pill (an icon, the state colours) with the artboard facts as plain text. The dock is an opaque radius-12 toolbar whose zoom readout opens a zoom menu (Zoom in, Zoom out, Zoom to 100%, Fit, with their keys); in a narrow editor the dock drops - and + first, then guides, then Hand and Preview. Review and Tweaks are underlined tabs with counts. The Review thread is cards by round with Sent, Resolved and Agent fact labels, "Not sent yet" is a warning callout, the round Claude is working on is an info callout, and Claude's note sits under each resolved comment. "Changed" is a neutral chip. Menus are opaque and radius 8, with fact-label headings; the Send menu shows each agent's own mark; More also offers the design's Rename, Export and Delete. The send sheet is a radius-12 dialog over a 45% backdrop with a Comments, Design and Artboard row. Toasts have no coloured strip: the icon and the ink carry the state.
- **Colour fix found by the new canvas contrast test:** the hovered menu row's notes turn to the full text colour (the muted grey fell below 4.5:1 on it).

**Fixes from three independent reviews and the live checks.**

- **Fixes from the second re-review (canvas and worker):**
  - Keys pressed while the New design dialog is open stay in it: Undo, Redo, tool and zoom keys, Delete and the arrows change nothing in the design behind it, and the Escape that closes it doesn't also leave the tool you were in.
  - A design's recorded author gets Stop only when it is the one agent working. With another agent working too, nobody can tell whose turn this is, so Stop isn't shown.
  - Send brings the agent's workspace to the front first when it isn't the one in front (as Stop does). When Orca won't switch, nothing is typed, the request stays saved, and the message says to open that workspace and send again.
- **Fixes from the independent review (worker and storage):**
  - A request counts as sent only when Orca accepts the line typed into the agent's terminal. When it is refused, the comments stay unsent, the request file stays, and the message says how to hand it over by hand.
  - The worker and the agents' CLI read and write only inside the workspace's canvas folder, also when a design folder, a design.json, a comments.json, .trash or the canvas folder itself is a link that leads out.
  - A canvas still in orcanvas/ or design/ is renamed to fishbone-design/ only when you open it (Open canvas, its canvas.design.json, New design), never while lists or other workspaces are read. A design/ that also holds other project files stays where it is and keeps working, and nothing is renamed when the workspace is the canvas folder itself. When both folders hold designs, the panel says how many are still in the older one.
  - Two requests sent in the same second get their own files. A comment added in the canvas while the agent resolves another can no longer drop either change. An old request can't resolve a newer comment that got the same pin number.
  - Stop is for the agent working on the design, not whichever agent of the workspace needs you most; when that agent isn't known, Stop isn't shown.
- **Fixes from the re-review (storage and worker):**
  - A change in progress is never cut off by another: the shared lock is renewed while its holder works and is taken over only when that process is gone or stopped past 30 seconds, and a holder that lost it can't write its old copy.
  - Nothing is made outside the canvas folder, not even an empty folder through a link.
  - A request resolves exactly the comments it carried: its resolve command names them by id. Pin numbers only go up, so a deleted pin's number is never used again.
  - When several agents work in one workspace, each new design is recorded as made by the agent whose request created it.
  - An older canvas folder is renamed on open only when it holds nothing but canvas files and nothing uses it: no agent mid-turn, no request waiting, no other workspace opened there. Otherwise the panel says why the designs stay where they are.
  - Two requests sent at once to one agent reach it as two lines.
- **Fixes from the second re-review (storage and worker):**
  - A comments.json or tweaks.json that can't be read in one design shows that design's own error; the home list and every other design still load. An older canvas folder whose comments.json can't be read stays where it is, since a request may still be waiting on it.
  - The page limits hold everywhere pages are read: the status check while an agent works reads no more than a placeholder's size and only inside the design folder, opening a design reads its pages one at a time into the bounded cache, the panel's covers and previews have a total size limit, and the agents' `validate` checks a page's size before reading it.
  - The agents' `read` fails, naming tweaks.json, when the saved tweak values can't be read, instead of showing the defaults as saved.
  - A new design is recorded as an agent's only when that is certain: not when the request never reached the agent, and not when more than one unmarked design appeared. Otherwise its author is unknown and Stop isn't offered for it.
- **Fixes from the independent review (canvas and panel):**
  - Work started on a design stays with that design: a move, text edit, artboard drag, tweak change, Undo, send or comment made just before you open another design is written to the design it was made in, never to the new one. Undo and Redo are kept per design.
  - Thumbnails in the panel and the canvas design picker are drawn without running the design's scripts. Artboards can no longer open alert or confirm dialogs over the editor.
  - An artboard's security policy and the canvas runtime now come before any of the page's own markup, so a script before `<head>`, or a `<head>` inside a comment, can't load or run before the policy.
  - Every artboard and preview is now a document of the plugin's own: its doctype, its head, the security policy first, then the page. No doctype, comment or quoted text at the top of a page can move the policy.
  - A send goes to the design, and the agent, you pressed Send on, also when you open another design while the agent list is still loading.
  - A page, thumbnail or export that changes while it loads is never shown or saved half old, half new: each load reads one snapshot, and a page that keeps changing says it couldn't load.
  - One page can't make the canvas build an unbounded document: its HTML, the files it uses (each copy counted) and how often it refers to them have limits, and a page over one says which on its board. What the worker and the canvas keep between loads is bounded too.
  - A comments.json or tweaks.json that is there but can't be read is shown as such, never as no comments or the default tweaks: the canvas says which file and what to do (with Try again) and keeps what it last read, the Tweaks tab saves nothing until the file reads, and the panel lists the design in Needs you.
  - Declaring tweaks over a tweaks.json that can't be read is refused, naming the file, instead of replacing the saved values with the defaults. A page over 8 MB is refused from its size before it is read. An export takes every file its pages use, also when a page is too big to draw, and refuses (naming the page) when a page is too big to read, rather than leaving files out.
  - All designs and search include every design; an older workspace's designs are no longer cut off by the newest 24 elsewhere.
  - With reduced motion on, nothing on the canvas spins or scales when pressed, and overlays fade in 120 ms.
- **Fixes from the live check of the family look:**
  - Panel: the settings menu is opaque whatever the theme's surface colour is. A stale list under a minute says "not refreshed for under a minute", and while it is stale the footer says when the list was read, so the footer and the headline agree. At 220 px the comma after the headline pill is hidden when the facts wrap below it.
  - Canvas: the design picker heads with the workspace and lists designs newest first, each with a thumbnail and its "1 to send" or "To review" tag, or else how long ago it changed. A board with a Changed tag keeps its name, cut with an ellipsis, before it falls back to its number. The first fit of a design waits for the stage's final size, so opening a design gives the same view as pressing Fit. Send ▾ checks the agent that drew the design. The new-comment popover leads with one label, "Artboard › Element", with the up and down steps at its end. Escape on the send sheet puts focus back on the Send button.

## 0.2.0

**Renamed to Orcanvas.** The plugin id is now `orcanvas` (it was `design-canvas`), and the commands are
`orcanvas.openCanvas` and `orcanvas.newDesign`, titled "Orcanvas: Open canvas" and "Orcanvas: New design…".
If you have the old dev plugin loaded, unload it and load this one. Saved panel preferences reset.

**New logo:** the Orca Progress orca with its white belly marking drawn as a single brush stroke (#47).

UX pass since 0.1.1:

- **Panel:** recent designs can be shown as a list or a grid (#36).
- **Feedback:** a feedback loop after Send (#37).
- **Pins:** pins and the in-page overlay (#38).
- **Send sheet:** busy state, error placement, dialog semantics and copy (#39).
- **Start flow:** the home panel and the canvas's new-design card (#40).
- **Errors and copy:** one error mapper, plural and limit-aware strings, and a first-run README (#41).
- **Popover, menus and comment list:** a pass on each (#42).
- **Toolbar, tweaks and toasts:** a pass on each (#43).
- **Artboards at the extremes:** error and stalled boards, label focus, safe truncation (#44).
- **Motion:** reduced-motion guard, overlay entrances, camera glide, panel and toast motion (#45).

## 0.1.1

- **Icon:** the plugin icon is now the Orca Progress orca (black, white keyline, no tile) with a paint brush lying along its belly where Progress has its check.

## 0.1.0

First Orca release, ported from paseo-design-canvas 0.4.1 (canvas, comments, moves, text editing,
tweaks, export/import, trash), with:

- **Orca integration:** the canvas is a custom editor on `design/canvas.design.json`; a Node worker does
  all file work and pushes changes as they happen; commands, a shortcut, a status bar item and a
  **Design** home panel replace Paseo's Command Center entry, `/canvas`, pill and home screen.
- **Agent bridge:** requests are written to `.requests/` and the agent gets one line pointing at them;
  sessions are recorded per design and resumed; a bundled CLI replaces Paseo's agent tools.
- **Labels** never paint wider than their artboard; rows keep screen-sized room for them at any zoom.
- **Layout** wraps groups into rows shaped like the viewport (a 19-artboard design is a grid, not a strip).
- **Opening the side panel** keeps the zoom and centre instead of re-fitting.
- **Opening a design** from the home panel always lands on its canvas.
- **Pins** sit outside their element's corner at a fixed 20 px, so they never cover what they point at.
- **Picking** shows a breadcrumb and steps to the parent element and back.
- **Anchor text** separates an element's text pieces with " · ".
- **Send preview:** every send shows the exact request and the agent it goes to.
- Workspaces Orca opened at `design/` itself work; pages over 1 MiB load in chunks.
- **Resize** named elements from the selection's corner handle (Shift keeps the ratio), with undo.
- **Home panel** preselects the focused workspace and never defaults to an unrelated one; thumbnails no
  longer blow up narrow artboards.
- **Safer files:** exports and imports leave out `.requests/`; `design/.canvas/` and `.requests/` get a
  `.gitignore`; writes refuse folders symlinked outside `design/`; an imported copy is titled "(2)".
- **Sturdier transfers:** smaller, surrogate-safe chunks; longer timeouts for starting agents; a write
  that races an agent's edit is refused; pages render once per load and unchanged ones aren't refetched.
- Plugin icon; the design menu is sorted by title; small layout fixes in the menu and side panel.
