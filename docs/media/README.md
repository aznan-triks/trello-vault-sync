# Media Assets & Demo GIF Guidelines

This directory contains visual documentation assets for **Trello Vault Sync**.

## Assets

| File | Type | Description |
|---|---|---|
| `card-view-preview.svg` | Vector diagram | Dark-theme illustration showing Obsidian note side-by-side with the Card View side panel. |
| `card-view-demo.gif` | Animated GIF (~157 KB) | Live recording showing the Card View following the active note and editing a field in Obsidian. |
| `step-4-first-sync.gif` | Animated GIF (~101 KB) | Live recording showing the sidebar and a note sync run with live feedback. |

Both GIFs are recorded against a real Obsidian `test-vault` window and verified for active frame transitions (budget ≤ 1 MB each).
`scripts/capture-side-panel-gif.py` drives the first scenario and refuses to write a file whose
frames do not move, so a frozen capture cannot ship as a demo.

### Capture pitfall (cost a full session)

Obsidian 1.14 stops painting while its window is not the foreground window. CDP
`Page.captureScreenshot` and Windows `PrintWindow` then return the **same frozen image** on every
call — a GIF made from those frames is a still image with a 1 MB budget. The window therefore has
to be visible on screen (bring it to the front by hand; `SetForegroundWindow` is refused by Windows
from a background process, and `--disable-backgrounding-occluded-windows` does not help). The script
measures the RMS difference between consecutive frames and aborts below 1.0.


## Recording Specifications for Demo GIFs

To keep the repository fast to clone and ensure crisp rendering in the Obsidian community plugin browser and GitHub README:

1. **Size Budget**: Strict maximum of **1 MB** per GIF (target: 600–900 KB).
2. **Resolution**: 800 × 500 px or 720 × 450 px (maintain high DPI text legibility without oversized dimensions).
3. **Framerate**: 12 to 15 fps (smooth enough for UI transitions, compact file size).
4. **Theme**: Obsidian Default Dark Theme or Minimal Dark.
5. **Tool recommendation**: [ScreenToGif](https://www.screentogif.com/) (Windows) or [LICEcap](https://www.cockos.com/licecap/).

### Scenario 1: `card-view-demo.gif` (Duration: ~5–7 seconds)
- **Start**: Obsidian open with an active markdown note linked to a Trello card. The Card View panel is open in the right sidebar.
- **Action 1**: Switch to another note. Show the Card View panel instantly updating its cover banner, title, due date, and checklists to reflect the new note.
- **Action 2**: Click a checkbox in the Card View checklist. The item marks complete and immediately syncs to Trello.
- **End**: Clean pause on the updated card view.

### Scenario 2: `note-sync-demo.gif` (Duration: ~4–6 seconds)
- **Start**: A note open in Obsidian.
- **Action 1**: Open command palette (`Ctrl+P`), trigger **"Sync this note with its card"**.
- **Action 2**: The subtle progress notice appears, showing successful bidirectional sync.
- **End**: Frontmatter timestamp / status updated.
