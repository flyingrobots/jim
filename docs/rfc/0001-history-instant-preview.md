---
title: RFC 0001 — Instant preview in History
summary: Show the result of restoring a revision while the writer browses History.
type: decision
created: 2026-12-20T12:12:00-08:00
status: accepted
related: ["flyingrobots/jim#743", "../adr/0001-history-instant-preview.md"]
---

# RFC 0001 — Instant preview in History

**Accepted for [#743](https://github.com/flyingrobots/jim/issues/743) on 2026-12-20.** When a writer selects a revision, show its text in the main editor and keep the live document intact. Enter restores the whole revision as a new edit. Esc cancels. [ADR 0001](../adr/0001-history-instant-preview.md) records the decision. Jim has no active History drawer yet.

## What would I get if I pressed Enter?

Suppose you typed `hello`, appended ` world`, undid the append and typed ` James`. You select the earlier append in History. The drawer can tell you what you did then. To decide whether to restore it, you need to know what you would lose now.

| Question | What the screen shows |
| --- | --- |
| What happened then? | The selected edit E2 appended ` world` to `hello`. E3 later reversed E2. |
| What am I looking at? | The editor shows `hello world` under **Preview S02**. |
| What is live? | The pinned summary shows **Live S04** with `hello James`. Undo targets E4. Nothing can be redone in this example. |
| What would change now? | The comparison shows ` James` removed and ` world` added. |

_Table 1. The original append and the proposed replacement answer different questions._

Replaying the append against today's text would produce `hello James world`. That result would break the promise made by the preview. Confirming must produce exactly `hello world`, including the removal the writer saw in the comparison.

## Try each exit from the same selection

Start each row with History focused on E2. The example assumes the host supports restoration and undo. A read-only host omits the Restore action.

| Input | Visible result | Effect on live history |
| --- | --- | --- |
| `j` or `k` | Preview another revision immediately, or show loading while it arrives. | None |
| `Esc` from the list | Close History and reveal `hello James` at the saved cursor and viewport. | None |
| `u` in History | Keep the preview and explain how to return to the editor. | None |
| `Tab` to the editor, then `u` | Return to live text and undo the append of ` James`. | A new state contains `hello`. |
| `Enter` | Restore the full preview and focus the editor. | A new state S05 contains `hello world`. |
| `Enter`, then `u` in the editor | Undo the restoration. | A new state S06 contains `hello James`. |

_Table 2. Focus determines where the keystroke goes. Selection never chooses the live undo target._

The [keyboard contract](../design/0165-history-inspection.md#keyboard-and-focus) covers help, pane traversal and reopening. At narrow widths, preserve the preview label and the live summary even when the drawer covers the editor.

## When the answer changes

If the writer moves from E2 to E1 before E2 loads, clear E2 immediately. A late E2 reply cannot fill the E1 preview. If the live document changes before confirmation, discard the outdated comparison and require a fresh preview and another Enter. A loading message, a missing revision and a partial document never authorize replacement.

Keep the scope visible. Even when only a few lines fit, Restore affects the whole buffer. If the complete revision already matches the live text, retain both identities and create no edit. [DX-0165](../design/0165-history-inspection.md#preview-and-confirmation) specifies the request checks and refusal behavior.

## How to validate the choice

Give a new reader only the [exercise](../design/0165-history-reader.md). Record their predictions before showing the controls. Can they explain what disappears on Enter, what survives Esc and which edit each use of `u` would reverse? If they mistake the highlighted row for the undo target, revise the focus cues and repeat that step.

The [drawer](../../prototypes/history-drawer/README.md) and [instant preview](../../prototypes/history-preview/README.md) demos let reviewers compare the same greeting. The [recorded feedback](../design/0165-history-inspection.md#playback--witness) establishes a preference. [Follow-up #755](https://github.com/flyingrobots/jim/issues/755) tracks the unaided exercise before the drawer ships.
