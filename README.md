# ReviewDesk

**Mark it, note it, and Claude changes it.**

ReviewDesk is a review page for images and videos, for Claude Code. Claude builds the page and publishes it on claude.ai as a private artifact. You and your team draw on the frames and write notes. Claude reads the notes, sees each one drawn on its frame, makes the changes, and replies on the same page.

By Tarun.

## What's on the page

- **Tabs and rounds:** one tab per image or video. Every new round of a piece goes in its tab, with a Version menu for the older ones. The newest round opens first, and a round Claude adds while the page is open appears by itself.
- **Marks:** pins, arrows, boxes, freehand drawing and text, in red, blue, green and ink.
- **Notes:** each note carries its marks, its words, and **photo or video references** (+ Photo / + Video, paste, or drop a file). Each file also has a box for notes on the whole image or video.
- **Video:** frame-by-frame stepping, a **playback speed** button beside play (0.25× to 2×), a timecode, notes pinned to a moment or a range, and a beats lane.
- **Claude's replies:** they appear on each note, and the note is marked done.
- **Send to Claude:** one click sends the open notes to the Claude session watching the page.
- **Your place is kept:** reloads keep your file, zoom, video moment, speed and any unsaved note.

## Install

You need [Claude Code](https://claude.com/claude-code), plus Node and ffmpeg on your computer. Pillow is needed to draw notes (`python3 -m pip install pillow`).

```bash
claude plugin marketplace add taruntt02-gif/reviewdesk
```

```bash
claude plugin install reviewdesk@tarun
```

Then ask Claude: *"Make a ReviewDesk for these files"*, naming the images or videos.

To update later:

```bash
claude plugin marketplace update tarun
```

## How a round goes

1. Claude builds the desk and publishes it, then gives you a link.
2. You and your team mark the frames and write notes. Notes save as you type.
3. Tell Claude you're done, or press **Send to Claude**.
4. Claude reads every note, makes the changes, and replies on each one. A new version arrives in the same tab.

## Settings

- **Credit line:** the "by …" name in the page header comes from `plugins/reviewdesk/skills/reviewdesk/config.json`.
- **Logo:** `plugins/reviewdesk/skills/reviewdesk/assets/logo-symbol.svg`.

## What's in this repository

| Path | What it is |
|---|---|
| `plugins/reviewdesk/skills/reviewdesk/SKILL.md` | What Claude follows to build, publish, read and answer a desk |
| `plugins/reviewdesk/skills/reviewdesk/assets/desk.html` | The page |
| `plugins/reviewdesk/skills/reviewdesk/scripts/build_desk.mjs` | Prepares images and videos and writes the desk |
| `plugins/reviewdesk/skills/reviewdesk/scripts/render_notes.py` | Draws the notes on their frames for Claude |
| `dev/` | The author's test kit (not installed with the plugin) |

## Licence

Free to use, for personal or commercial work, and free to share as a complete, unchanged copy with the credit kept. Changes, new versions and other editions are the author's alone. You may fix what stops it working on your own computer. The full terms are in [LICENSE](LICENSE).

Copyright © 2026 Tarun.
