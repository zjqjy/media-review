# Studio canvas (dsh-deepboard)

A persistent infinite-canvas workbench for one-video production: transcripts become shot cards, humans annotate, AI processes, artifacts land and wire themselves — no window switching.

## Quick start

1. Click **Workbench** on the session header (switch back to **Chat** anytime)
2. Toolbar **Import transcript** → pick a voiceover md → shot cards lay out automatically
3. Right-click any card to instruct; **+ AI processor** and drag wires to process

## Highlights

- **Shot cards**: one per shot (voiceover + design + annotation badges); right-click for line-by-line annotation
- **AI processing**: wire assets/artifacts/AI cards together; "process" assembles context along the wires into the current session
- **Hang-back iteration**: right-click an artifact → hang back to the original AI (clone) or a new AI; pending annotations become wire requirements automatically
- **Clipboard paste**: screenshot/file Ctrl+V → archived under `01_素材/剪贴板/` as an asset card; URL → live web-preview card; plain text → sticky note
- **Live web/HTML rendering**: web link cards and HTML artifacts render inline (some sites forbid framing — use the in-card browser button)
- **Image cards are height-capped**; click for the full-size overlay
- **Update notices**: the canvas checks the official npm registry for newer versions and shows a banner (updates are confirmed in the Plugins panel)
- **Right-click menu**: lock / tint / collapse / promote / organize / diff with previous version / rollback

## Keys

| Action | Keys |
|---|---|
| Box-select | left-drag on empty canvas |
| Pan | hold Space + left-drag, or middle-drag |
| Zoom | wheel |
| Delete selection | Delete / Backspace (Ctrl+Z undo) |
| Reconnect an edge | grab the endpoint ring and drop on another card |
| Paste | Ctrl+V (screenshot / file / URL / text) |
| Keymap | `?` |

## FAQ

- **Web card blank / "forbidden to embed"** → that site disallows framing (e.g. Zhihu, GitHub); use the in-card browser button
- **No sound / broken seeking on video** → play inside the canvas (the plugin file endpoint supports HTTP Range)
- **Empty "process with skill" list** → skills come from the host session; everything else works without them
- **Does uninstall/update lose data** → no. Project data lives in `<project>/.studio/`, separate from the plugin

## Changelog

### v0.4.0 (2026-12-02)

**Renamed and moved to the official npm registry** (the install no longer needs a custom registry):

- **Package renamed `dsh-studio` → `dsh-deepboard`**: the public `dsh-studio` name belongs to an unrelated third-party placeholder; this project now owns `dsh-deepboard` and publishes under it from v0.4.0
- **Install from the default registry**: type `dsh-deepboard` in the Plugins panel; npmmirror mirrors it automatically for users in China. Update checks now query the official npm packument instead of a private registry
- **Internal identifiers stay compatible**: data still lives in `.studio/`, HTTP routes stay `/studio/api`, tool names stay `studio_*`, and the UI label is still "Workbench" — upgrading migrates no data and changes no habits
- **Local UI state resets once**: the localStorage prefix follows the package name (`dsh-deepboard.*`) for clipboard, recents, sidebar collapse, and switch position. Canvas and transcript data are untouched

### v0.3.0 (2026-11-29)

- **Clipboard paste on canvas**: screenshot/file Ctrl+V archived to `01_素材/剪贴板/` as asset cards; URLs become live web-preview cards; plain text becomes sticky notes; toolbar "+ 网页" button
- **Update banner**: canvas auto-checks the private registry (1h cache) and reminds about new versions
- Private registry now proxies npmmirror so plugin installs resolve the whole dependency tree (fixed 404s)

### v0.2.1 (2026-11-29)

- **Live HTML artifact rendering**: HTML artifacts render inline via iframe instead of screenshots
- **Image cards capped at 420px** with a full-size preview overlay

### v0.2.0 (2026-11-29)

- Release-ready: declares engines.dsh compatibility
- 15 interaction fixes: edge-endpoint reconnect (bigger grab area + hover ring), box-select Delete for artifacts and containers (container delete dissolves, members survive), media artifacts hang-back, shot card deletion, shot-card section-name de-noise, delete undo, and more
