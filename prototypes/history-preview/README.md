---
title: History preview
summary: Try previewing a revision in the editor before restoring it.
type: how-to
created: 2026-12-20T12:08:00-08:00
---

# History preview

This second prototype for [Jim #743](https://github.com/flyingrobots/jim/issues/743) shows the selected revision in the editor immediately. It explores the [interaction chosen for History](../../docs/design/0165-history-inspection.md#decision) after the [drawer-only trial](../history-drawer/README.md).

Run `node prototypes/history-preview/history_demo.ts` from the repository root in a terminal with Node.js 24 or later. All changes affect a synthetic greeting in memory. The demo runs independently of Jim and Echo.

Use `j` and `k` to preview revisions. Compare the editor text with the live summary. Press Tab to return to live text or Esc to cancel and close History. Type `:history` and press Enter to reopen it.

Press `1` to reset the example. Press Enter to restore the selected revision as a new change, then `u` in the editor to undo that restoration. Try `2` for redo and `3` for partial history. Case 3 uses placeholder live text, so Enter reports that restoration is unavailable. Press `?` for help and `q` to quit.

Run `node prototypes/history-preview/check.ts` from the repository root to check navigation, rendering at four terminal sizes, restoration, undo and redo. Success is silent. The [reader exercise](../../docs/design/0165-history-reader.md) separately tests whether people can predict those actions.

For DX-0165, the two Node commands replace the
[revised demo and check](https://github.com/flyingrobots/jim/tree/37490878a3f0c2db6c76e8b94ede854587292604/prototypes/history-preview).
At 100 × 24, S02 previews `hello world` while live text remains `hello James`.
The check covers both exercises. Neither command needs a package install.
Keep the study on its pinned revision. Node handles Escape timing and
terminal emphasis differently from curses.
