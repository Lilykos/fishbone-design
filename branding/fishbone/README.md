# fishbone Design: brand assets

Part of the fishbone family of Orca plugins. Generated, not hand-edited: the sources are in
`~/orca/projects/fishbone-branding/src` (`detailed.py` for the logos, `panel3.py` for the sidebar icons, `wordmark.py` for the wordmarks).

| File | Use |
|---|---|
| `logo.svg` | Detailed logo on its tile (#d4592f), the master file |
| `icon.png` | 512 px, for `orca-plugin.json` `"icon"` (Orca wants PNG or WebP, square, at least 128 px, under 256 KB) |
| `logo-256.png`, `logo-128.png`, `logo-64.png` | Smaller exports (64 px is the size on Orca's plugin page) |
| `logo-light.svg`, `logo-light.png` | Ink on a transparent background, for README and docs on light pages |
| `sidebar-icon.svg` | The simplified 16 px sidebar icon, single colour (`currentColor`) |
| `sidebar-icon.json` | The same icon as the value for a panel's `"icon"` in `orca-plugin.json` |
| `wordmark.svg` | The lockup's text alone, for the panel header: "fishbone" thin and faded (`var(--fb-wm-faded)`) above "Design" bold (`currentColor`). viewBox units are logo heights x 100, with room below 100 for descenders |
| `wordmark-full.svg`, `wordmark-full-dark.svg` | Logo and lockup together, dark ink for light pages and light ink for dark ones (README, site, catalog) |
| `ANTONIO-OFL.txt` | The license of Antonio (SIL Open Font License 1.1), whose outlines the wordmarks are |

## Using them

- Plugin icon: copy `icon.png` to where the manifest's `"icon"` points (or point `"icon"` here).
- Sidebar icon: set the panel's `"icon"` in `orca-plugin.json` to the object in `sidebar-icon.json`
  (shape: {"path": "<see sidebar-icon.json>", "mode": "fill"}). Path icons need `"engines": {"orca": ">=1.4.274"}` or newer.
- In use: the manifest points `"icon"` here (the plugin and the custom editor) and the panel's `"icon"` holds the sidebar path; `panel/logo.ts` embeds `logo.svg` and `panel/wordmark.ts` embeds `wordmark.svg` for the panel header.
