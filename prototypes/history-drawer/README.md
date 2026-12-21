---
title: History drawer
summary: Try inspecting earlier edits while the editor shows live text.
type: how-to
created: 2026-12-20T12:08:00-08:00
---

# History drawer

This first prototype for [Jim #743](https://github.com/flyingrobots/jim/issues/743) asks whether the drawer alone gives you enough information to predict what restoring an older revision would change. The [first reader exercise](https://github.com/flyingrobots/jim/blob/be8ca04ccd1c14db5dafb80eb990ce3e8e2d59ce/docs/design/0165-history-reader.md) uses this interaction.

Run `python3 -B prototypes/history-drawer/original.py` from the repository root in a terminal with Python 3 and `curses`. The greeting and its history exist only in memory.

Use `j` and `k` to move through changes. Watch the editor as the selection moves. Press Enter to see the placeholder for preview. Press Tab to switch focus, `?` for help and `q` to quit.

Compare the same greeting in the [instant preview prototype](../history-preview/README.md). Which screen makes it easier to predict the resulting text?
