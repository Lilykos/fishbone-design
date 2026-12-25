# Changelog

## 1.1.0

**New on the canvas**

- **Comment on an area:** in Comment mode, drag a box on an artboard to comment on that part of the page, empty
  space included. A click still picks an element. The pin sits at the box's corner, and the agent is told the box in
  px and the element under its middle.
- **Images on comments:** paste, drop or attach up to three images (PNG, JPEG, WebP or GIF, 5 MB each) in the comment
  box. They show as thumbnails in the box and under Review, and the agent's request names each file so it can look
  at it. They travel with the design's zip.
- **Reopen with a reply:** a resolved comment has a Reopen button and a one-line reply field. The comment goes back
  to not sent with its number and pin, and the next request carries what the agent said it did and what you answered.
- **Checks tab:** a third tab beside Review and Tweaks lists text with too little contrast, images without a
  description, pages that scroll sideways at their artboard's width and text cut off by its box. Each finding shows
  its element on the artboard and can be added as a comment, one at a time or all at once. A page that could not be
  checked says so and is never counted as fine.
- **Variants:** **Ask for variants…** in an artboard's menu asks the agent for 2 or 3 complete alternatives of that
  artboard, with an optional line on what to explore. They sit beside the original, each marked "1 of 3". **Keep
  this one** removes the rest of the group and their comments, into the design's `.trash/`, and can be undone
  right after.
- **Build it:** **Build this design…** and **Build this artboard…** hand the design to the agent to build in your
  project's own code. The request names the pages, the tweak values in effect and what was decided in review, and
  tells the agent to follow the project's framework and components and leave `fishbone-design/` alone.
- **Artboard width:** drag an artboard's right edge, or click its size, to see the page at another width. Mobile,
  Tablet and Desktop are one click away, the keyboard works on the handle, and Undo brings the old width back.
- **See before and Restore:** the pages are kept just before each request that changes a design. History shows
  **See before** on each round, a read-only look at the pages as they were with the ones that differ marked, and
  **Restore**, which first keeps the pages as they are now so it can be undone. The stylesheets, scripts and
  images the pages use from the design's own folder are kept and restored with them, and the look says which
  artboards were added since. The newest 20 rounds are kept, in the design's `.snapshots/` folder.
- **Export:** **Export PNG** in an artboard's menu (its size label, or a right-click) saves a 2x picture of the whole
  artboard. **Export as HTML** in the design's menu saves the design as one file that opens in any browser and
  prints one artboard per page, which is how to get a PDF.

**New designs**

- **Start from a template, a screenshot or a URL:** a row under the brief, in the panel and on the canvas. A template
  fills the brief with a few sentences to edit. A screenshot (PNG, JPEG or WebP, up to 8 MB) is saved in
  `fishbone-design/.briefs/` and the agent is told to look at it first. A web address is passed to the agent to open
  itself; the plugin never fetches it.

**Fixed**

- **Canvas folder:** the panel and the drawing banner keep up when the designs move between `fishbone-design/` and
  an older canvas folder, without restarting (#74).
- **Checklist previews:** while an agent draws, only the artboard whose page or stylesheet changed loads its small
  preview again (#91).
- **Zip import:** an archive with two files or folders whose names differ only by capital letters or accent encoding
  is refused before anything is written, with a message that names them (#92).
- **Linked workspace paths:** in a workspace whose path goes through a link (anything under `/tmp` on macOS, a
  linked projects folder), pages are shown with their stylesheets and images again, and a zip export carries the
  shared files its pages use.
- **Large workspaces:** a workspace with hundreds of designs lists in about a tenth of a second, where it took about
  a second.
- **Small buttons with a word:** the Cancel and Delete buttons of the delete question in the design menu no longer
  draw on top of each other, Try again on the load-error banner no longer runs under its close button, and Show more
  on a long comment is as wide as its words.
- **A page that can't be shown:** the reason on its artboard keeps its size on screen at any zoom, so it can be read
  at Fit. A board too small on screen for words shows only the mark on its label.
- **Send sheet:** the agent picker is drawn like the other fields, with its own chevron, instead of the system's
  select.
- **Tweaks:** the hint under the buttons lines up with them on the left.

## 1.0.0

**Renamed to fishbone Design**, part of the fishbone family of Orca plugins. The plugin id is now
`fishbone-design` (it was `orcanvas`, and before that `design-canvas`), the commands are
`fishbone-design.openCanvas`, `fishbone-design.openPanel` and `fishbone-design.newDesign`, the skill is
`skills/fishbone-design`, and the repository is `Lilykos/fishbone-design`. Load it as a new plugin: saved
settings and panel preferences reset. It requires Orca 1.4.274 or newer (for the path icon).

**Upgrading from Orcanvas or Design canvas.**

- Designs now live in `fishbone-design/`. A canvas in `orcanvas/` or `design/` is renamed to it the first time you
  open it (Design: Open canvas, its `canvas.design.json`, or New design). Close any tab that shows its old
  `canvas.design.json` first.
- An older folder is renamed only when it holds nothing but canvas files and nothing uses it: no agent mid-turn, no
  request waiting, no other workspace open there. A `design/` that also holds other project files stays where it
  is and keeps working, and nothing is renamed when the workspace is the canvas folder itself. The panel says why
  designs stay where they are, and how many are still in the older folder when both folders hold designs.
- An older canvas whose `comments.json` can't be read stays where it is, since a request may still be waiting on it.
- A `fishbone-design/README.md` you wrote is left alone.
- The shortcut for Design: Open canvas is now `Cmd/Ctrl+Alt+G`. It was `Cmd/Ctrl+Alt+D`, which macOS uses to show or
  hide the Dock.

**Canvas.**

- **Large designs stay smooth:** only artboards on screen, or within one screen of it, run their page. The others
  show an empty sheet with their label and come alive as you pan or zoom towards them. When the whole design is on
  screen its pages start four at a time, nearest the centre first. A page you are working in is never dropped and
  starts at once.
- **Artboard heights follow the page:** an artboard with no height follows its page's height. It no longer grows
  without end when the page is sized with `vh`, a page shorter than the frame no longer shows at the frame's
  height, and a page keeps its body padding in the height it reports. A page that grows again long after a resize
  is followed too. A `vh` footer can settle one step taller than its content; the agent guide says to avoid `vh` on
  an artboard without a height.
- **Links and forms stay on the design:** an artboard cannot take its frame to another page. Links to other sites
  or paths and form submits are cancelled inside the artboard (same-page links and sibling pages still work), and a
  meta refresh is cancelled. A frame that still leaves on its own, through a design's script, is loaded again from
  the design. A page that leaves again within 10 seconds of that is left alone: its board says "Not responding" and
  keeps its Reload button, so a page that refreshes itself cannot loop.
- **Preview** (`P`) cancels the same links and form submits, so the board stays on its design.
- **Shortcuts and Space:** keyboard shortcuts keep working after you send or resolve a comment. Holding Space over an
  artboard pans the canvas instead of moving the element, and Space is let go when the window loses focus or the
  artboard's page reloads.
- **Typing is not lost:** typing in an artboard is no longer lost when the design changes elsewhere. The new version
  loads when you finish typing, with your text in it.
- **Undo:** Undo right after a drag undoes that drag. Undo and Redo are kept per design, and an undo of text the
  agent has since changed reloads the artboard instead of leaving stale text on screen.
- **Work stays with its design:** a move, text edit, artboard drag, tweak change, Undo, send or comment made just
  before you open another design is written to the design it was made in.
- **Keys while the New design dialog is open** stay in it: Undo, Redo, tool and zoom keys, Delete and the arrows
  change nothing behind it, and the Escape that closes it doesn't also leave the tool you were in.
- **A canvas opened on a new design** shows nothing as Changed: its boards carry no Changed tags and there is no
  "changed N artboards" pill. The panel still says "Claude drew <name>" until you open the finished design.
- **Pages that change while loading** are never shown or saved half old, half new: each load reads one snapshot,
  and a page that keeps changing says it couldn't load.
- **Pages with broken markup** (many unclosed tags) load quickly, and a file whose name has a `%` in it (such as
  `100%.png`) loads.
- **Limits:** a page over 8 MB is refused before it is read. A page whose files add up to over 24 MB (counting each
  copy), or that refers to files more than 2000 times, is not drawn, and its board says which limit it passed. The
  canvas keeps only a bounded amount between loads.
- **Scripts and dialogs:** thumbnails and previews are drawn without running the page's scripts, and artboards cannot
  open alert or confirm dialogs over the editor.
- **Artboards are the plugin's own documents:** each one starts with its doctype, its head and then the security
  policy, which blocks network loads, before any of the page's markup. No doctype, comment or quoted text at the top
  of a page can move the policy.
- **Comment rounds:** a design's comments are grouped by the request that carried them.
- **Comments and tweaks that can't be read** are shown as such, never as no comments or the default tweaks. The
  canvas names the file, offers Try again and keeps what it last read; the Tweaks tab saves nothing until the file
  reads; the panel lists the design under Needs you. The error belongs to that design: the design list and every other
  design still load. Declaring tweaks over an unreadable `tweaks.json` is refused.
- **Export** takes every file its pages use, also when a page is too big to draw, and refuses (naming the page) when
  a page is too big to read, rather than leaving files out.
- **Typing with an input method:** the Enter that confirms a Japanese or Chinese candidate no longer ends a text
  edit, renames a design or starts one, on the canvas and in the panel.
- **Keys:** Ctrl+Y redoes, Cmd/Ctrl+Enter sends from the send sheet, the tool keys (V, H, C, P) work on Greek and
  Cyrillic layouts, a key pressed with Option or AltGr types its character and picks no tool, and one Ctrl+wheel
  notch zooms by about 13 percent.
- **Screen readers:** the design picker names the design it shows, the comment box is a labelled dialog, and
  previews have titles.
- **Closing the tab:** a move or tweak made just before the tab closes or is hidden is written at once.

**Panel.**

- **An inbox:** the logo and workspace picker, a banner that says what the agent is doing (neutral, info blue while
  it draws, amber when something needs you), and the sections Needs you, Working and All designs. A focused "+ New" composer, a first-run screen, and a settings menu under the gear.
  The designs list defaults to rows, and exported zips can be imported. The zip picker is emptied after each import,
  so the same zip can be imported again.
- **Drawing:** a design made for a brief reads "drawing" until the run ends and "drew" after it, whichever way the
  request arrived, also when the brief went to an agent that was already running and every board landed at once. A
  design the agent makes from nothing reads "drawing" and "drew", not "revising" and "revised"; designs that were
  there before the request still read "revising" and "revised".
- **Drawing banner:** the checklist shows a thumbnail for each artboard as it finishes; the artboards still to come
  show an empty box. The thumbnails hide in a panel 240 px wide or narrower and don't fade in with reduced motion.
  The banner also has Watch on canvas, and Stop when fishbone Design started the agent (see below).
- **The banner names the right design:** after an agent finishes it names the design it just worked on (drew,
  revised, resolved comments), not the newest one in Needs you. A design left half drawn after Stop shows in Needs
  you as "Not finished", and the banner says the agent was stopped while drawing it.
- **Needs you:** a Later hides a row only until the banner changes, so the same review shows again when it is made
  again. An agent's question takes the place of the Sent to card, and the card does not come back once it is
  answered. The Sent to card clears when the agent's turn ends or a design changes after the request, and says "It
  shows up here and on the canvas as soon as something is drawn", which is true for a new design and for a revision.
- **Headline and status:** the headline shows again after a workspace with no designs. The status bar item follows
  the focused workspace and the agent's status in every workspace, goes back to plain "Design" when that workspace
  doesn't use the canvas, and stops counting a workspace that was removed. A removed project's designs no longer count under "designs in other
  workspaces". It also listens for workspaces being
  created and removed.
- **Workspaces:** a workspace whose folder can't be read shows its own error and no longer fails the list for the
  others. All designs and search include every design, so an older workspace's designs are not cut off by the newest
  24 elsewhere. Listing 300 designs no longer scans the canvas folder for each one. A workspace on another machine
  is listed and marked in the picker as not supported yet, and a zip dropped on it says so.
- **Staying current:** the panel catches up after the worker restarts, when the panel is shown again, and when the
  window is focused again. The workspace picker follows Orca's list, so a project added in Orca is listed without
  restarting the plugin. The New design screen asks for the running agents again when agents or terminals change, and
  if the chosen agent is gone it falls back to a new agent, which can be changed.
- **Keyboard:** the panel keeps keyboard focus through a status update, so a focused brief box or Stop button stays
  focused. The settings menu takes focus however it was opened, and arrows, Home, End, Enter and Escape work from
  anywhere in the panel.
- **Narrow panels:** at about 220 px the row's Send button shrinks to its icon so the title has room.
- **Settings:** nine settings under Settings › Plugins › fishbone Design (new capability `settings:own`): the default
  agent, how new designs start (wireframe or high fidelity), whether the canvas opens on create, the designs list
  (grid or list), other workspaces, the pin colour for unsent comments, showing the request before sending, and
  desktop notifications when the agent finishes or needs an answer.

**Sending to agents.**

- **How the agent hears you:** the canvas writes each request to `fishbone-design/<slug>/.requests/<time>-<kind>.md`
  and types one line into the agent's terminal: `Read fishbone-design/<slug>/.requests/… and do what it asks.` The
  request goes to the agent that drew the design (resumed if it was closed), else the only agent in the workspace,
  else the one you pick. A send resumes only the agent and session the design recorded, and only when that record is
  well formed. A session that is already running elsewhere in Orca fails the send at once and says so.
- **Sent means accepted:** a request counts as sent only when Orca accepts the line typed into the agent's terminal.
  When it is refused, the comments stay unsent, the request file stays, and the message says how to hand it over by
  hand. Two requests sent in the same second get their own files, and two sent at once to one agent reach it as two
  lines.
- **Comments are not lost:** a comment added while the agent resolves another can no longer drop either change. A
  request resolves exactly the comments it carried, by id, and pin numbers only go up, so a deleted pin's number is
  never used again. An old request can't resolve a newer comment that got the same pin number.
- **Text stays on one line:** the design text and the tweak values in a request stay on one line.
- **Send goes where you pointed it:** a send goes to the design and the agent you pressed Send on, also when you open
  another design while the agent list is still loading. Send brings the agent's workspace to the front first when it
  isn't the one in front, as Stop does. When Orca won't switch, nothing is typed, the request stays saved, and the
  message says to open that workspace and send again. Send ▾ checks the agent that drew the design.
- **Agents are named by kind:** "Claude" or "Codex" instead of the terminal's long title, in the Send button, the
  working note, the resolved-by line and the Send menu (which adds a short terminal id).
- **Stop:** when fishbone Design started a Claude or Codex agent, the drawing banner has a Stop button that ends the
  agent's turn: it presses Escape in the agent's terminal (or uses Orca's own interrupt where this Orca has one), and
  never Ctrl+C. The agent's session stays, so you can tell it to carry on. Stop is hidden for agents you started
  yourself and for other agents. The agents fishbone Design started are remembered in the plugin's own storage, so
  Stop is still there after the plugin restarts. Stop works from another workspace: Orca switches there first, and if
  it won't, the banner says "Couldn't stop the agent. Open <workspace> and try again".
- **Stop is for the right agent:** Stop is shown only for the agent working on the design. A design's recorded author
  gets Stop only when it is the one agent working; with another agent working too, nobody can tell whose turn it is,
  so Stop isn't shown. A new design is recorded as an agent's only when that is certain, and otherwise its author is
  unknown and Stop isn't offered for it. When several agents work in one workspace, each new design is recorded as
  made by the agent whose request created it.
- **One click, one request:** Send tweaks, Ask for tweaks and Ask the agent to fix each send once per click.
- **The agent by name:** the send sheet and the canvas name the agent in use ("Starting Codex…", "Codex is busy"),
  and the third way to start a design reads "Agent decides" where it read "Other".

**The agent CLI** (`fishbone-design/.canvas/dc.mjs`, guide `fishbone-design/.canvas/GUIDE.md`).

- **JSON from a file or stdin:** `create` and `tweaks` take their JSON as text, from `@file`, or from stdin with `-`,
  so quoting is not needed. A JSON file or note with a byte-order mark is read, and a note that starts with `@` but
  names no file is the note itself.
- **`create` keeps its tweaks** when it sets a design up.
- **`read`** fails, naming `tweaks.json`, when the saved tweak values can't be read, instead of showing the defaults as
  saved.
- **`validate` is stricter:** it reports the pages the canvas cannot show (where it used to say "ok"), checks a
  page's size before reading it, sees web addresses in `srcset`, and no longer flags `tweaks.css` before the canvas
  writes it.
- **`resolve`** marks the comments you name by id, one note each.
- **File names that differ only by case** (`a.html` and `A.html`) are refused when a design is created and
  reported by `validate`; a design already on disk still opens.

**Files and safety.**

- **Only inside the canvas folder:** the worker and the agents' CLI read and write only under each workspace's
  `fishbone-design/`. Before each read or write they follow symlinks, and refuse a design folder, a file in one, or
  `.trash/` that leads outside `fishbone-design/`, and a `fishbone-design/` that leads outside its workspace. Nothing
  is made outside the canvas folder, not even an empty folder through a link. A link swapped in between that check
  and the write itself is not caught.
- **The CLI comes from the plugin:** the agents' CLI is installed by the plugin only, never from a file in the
  workspace.
- **A new canvas folder:** a workspace with no `fishbone-design/` folder gets its canvas folder made when you open
  the canvas or start a new design there.
- **Watches follow the folder:** the file watch follows the canvas folder when it is renamed, and a removed
  workspace's watch is stopped. A burst of file changes refreshes the status a few times, and the last change of a
  burst is always looked at.
- **Zip import:** a zip brings in only the shared files its pages use, never writes into a design folder, and leaves
  out shared files under the imported design's own name, whatever the letter case.
- **Writes don't clash:** a change in progress is never cut off by another. The shared lock is renewed while its
  holder works and is taken over only when that process is gone or stopped past 30 seconds, and a holder that lost it
  can't write its old copy.
- **Pages are bounded:** the status check while an agent works reads no more than a placeholder's size, and only
  inside the design folder. Opening a design reads its pages one at a time into the bounded cache. The panel's covers
  and previews have a total size limit.

**The look: the fishbone family.** The plugin follows the fishbone family's UI guide, like fishbone Progress and API
Usage.

- **Logo and header:** the manifest and editor icons are the fishbone Design icon, the panel's sidebar icon is the
  fishbone path icon (it was the `layers` icon), and the panel header shows the logo and the "fishbone Design"
  wordmark, with the workspace as the context line. The brand files are in `branding/fishbone/`.
- **Colours:** the panel loads the shared fishbone tokens (`panel/fishbone-tokens.css`). Working is info blue instead
  of violet, needs you is warning amber, done is success green, and small status text uses the tokens' ink so it
  passes contrast. The canvas's working pills, pulsing dot and status colours match. The hovered menu row's notes turn
  to the full text colour, which keeps them readable.
- **Banner and states:** the banner is a callout in the family's state recipe, with no coloured strip. A failed read
  before anything loaded is an error with Try again; a failed refresh later is a warning that says when the shown
  designs were read, and keeps them. The list ends with "Updated 3m ago". Times read `5m ago` and `2h ago`, Retry is
  Try again, and focus rings use the system highlight.
- **Panel header and headline:** the lockup and gear, the workspace as a quiet context line, then one headline pill
  that says what is going on ("1 design waiting for your review, 3 comments to send", "Claude is drawing, 3 of 5",
  "3 designs, Claude finished 12m ago", "3 designs, not refreshed for 12m"). At 220 px the pill truncates and the
  facts wrap below it. A stale list under a minute says "not refreshed for under a minute", and while it is stale the
  footer says when the list was read.
- **Panel cards:** Needs you is a warning callout whose rows carry the sentence and the actions (Review changes, Later,
  Send, Open). Working is a card only while the agent draws: the sentence, stat tiles, a segmented bar and the
  checklist, with Watch on canvas and Stop. Designs is a raised card with + New as its one control; each row has a
  state column, a state pill and its facts. Other workspaces, Show all and the filter (from 8 designs) are rows inside
  it. A design that is drawing shows "Drawing 3 of 5" on its row. At 220 px the thumbnails, ages and stat tiles give
  way to the words.
- **New design, first run and settings:** New design is a card with Cancel, option cards for how finished, "Drawn by"
  and Import a .zip. The first run is the explanation with three steps, then that card. The settings menu has
  fact-label headings and is opaque whatever the theme's surface colour is; Pin colour is a row that opens the four
  colours.
- **States and motion:** sections enter with a short rise (reduced motion keeps only a fade), and with reduced motion
  on nothing on the canvas spins or scales when pressed, and overlays fade in 120 ms. A failed read is a notice with
  Try again, and the footer says when the designs last changed.
- **The canvas header and dock:** the header has the accent wash and a family state pill with the artboard facts as
  plain text. The dock is an opaque radius-12 toolbar whose zoom readout opens a zoom menu (Zoom in, Zoom out, Zoom to
  100%, Fit, with their keys). In a narrow editor the dock drops - and + first, then guides, then Hand and Preview.
  The Send button on the canvas stays on one line, and the Review button in the comments header is no longer cut off.
- **Review and Tweaks:** Review and Tweaks are underlined tabs with counts. The Review thread is cards by round with
  Sent, Resolved and Agent fact labels. "Not sent yet" is a warning callout, the round Claude is working on is an
  info callout, and Claude's note sits under each resolved comment. "Changed" is a neutral chip.
- **Menus and the send sheet:** menus are opaque and radius 8, with fact-label headings. The Send menu shows each
  agent's own mark, and More also offers the design's Rename, Export and Delete. The send sheet is a radius-12 dialog
  over a 45% backdrop with a Comments, Design and Artboard row, and Escape on it puts focus back on the Send button.
  The new-comment popover leads with one label, "Artboard › Element", with the up and down steps at its end. Toasts
  have no coloured strip.
- **Design picker:** it heads with the workspace and lists designs newest first, each with a thumbnail and its "1 to
  send" or "To review" tag, or else how long ago it changed. A board with a Changed tag keeps its name, cut with an
  ellipsis, before it falls back to its number. The first fit of a design waits for the stage's final size, so
  opening a design gives the same view as pressing Fit.
- **Command and status bar:** the new command "Design: Open panel" (`fishbone-design.openPanel`) opens the panel. The
  status bar item reads "Design" or "Design · 2 to review", opens the panel, and is tinted only when something needs
  you.

**Repository.**

- **Third-party licences:** the notices for the zod and Antonio code and fonts the plugin ships are in
  `THIRD-PARTY-LICENSES.md`.
- **Docs and policies:** the docs describe the current version. The repository has a security policy (`SECURITY.md`),
  issue templates, and a CI check that bundles the agent CLI and runs the plugin's checks.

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
