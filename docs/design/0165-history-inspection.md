---
title: "DX-0165 - Inspecting History"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/743"
status: "accepted"
owners: ["@flyingrobots"]
created: "2026-12-13"
updated: "2026-12-20"
---

# DX-0165 - Inspecting History

## Linked Issue

[History interaction decision](https://github.com/flyingrobots/jim/issues/743). Give participants only the [reader exercise](0165-history-reader.md) before discussing this design.

## Decision Summary

Instant preview is the accepted interaction for History. [RFC 0001](../rfc/0001-history-instant-preview.md) walks through the writer’s choices. [ADR 0001](../adr/0001-history-instant-preview.md) records why selection stays read-only and restoration requires confirmation. [Reader validation](https://github.com/flyingrobots/jim/issues/755) follows this decision and remains outstanding before the drawer ships.

[Walkthrough](#user-journey) · [Keys](#keyboard-and-focus) · [Evidence](#data--state-model) · [Reader protocol](#validation-plan) · [Results](#playback--witness)

## Sponsored Human

A writer sees “hello” twice in a list of changes. They need to know which change removed a word and whether undo would affect the text they are reading.

## Sponsored Agent

An agent explaining the view needs independent evidence for the current state, selection and both reversal targets. It must never recover these facts from row position, color or text equality.

## Hill

A writer can inspect an older edit, predict the effect of pressing `u` in each pane and leave the live document untouched.

## Current Truth

Jim has no active History drawer or local undo stack. See [README.md#112:a7fd181312dcc65b2664e9d983f731212f0d9a7f](https://github.com/flyingrobots/jim/blob/a7fd181312dcc65b2664e9d983f731212f0d9a7f/README.md#L112). The [session receipt log](https://github.com/flyingrobots/jim/blob/a7fd181312dcc65b2664e9d983f731212f0d9a7f/src/ports/echo-receipt-log.ts#L1-L29) cannot establish retained history. Everything shown below is proposed. The mockups assume illustrative evidence.

## Problem

A highlight can mean “I am looking here” or “I am working here.” An undo target can be somewhere else entirely. A single badge cannot communicate all three answers, much less the independent redo target.

## Scope

The decision owns History’s interaction, responsive layout, focus, evidence language and reader validation. It refines the [timeline idea](https://github.com/flyingrobots/jim/issues/79).

## Non-Goals

No runtime change, history tree, document projection, new undo mechanism or selective reversal ships here. The native demonstration belongs to [the provider](https://github.com/flyingrobots/jim/issues/744). [Receipt recovery](https://github.com/flyingrobots/jim/issues/644) remains independent.

## User Experience / Product Shape

Keep Live, Undo and Redo above the scrolling list at all widths. A selection marker points to the inspected event. Keep details in a fixed region below the list. Wrap or scroll details inside that region. Update the editor preview in place while keeping list rows steady. Preserve the live viewport separately.

### User Journey

Start with the [wide greeting](0165-history-reader.md#a-greeting). The writer typed “hello”, appended “ world” and undid that append. Compare two possible continuations.

| State | Event | Action | Result | Reverses |
| --- | --- | --- | --- | --- |
| S01 | E1 | Insert | `hello` | — |
| S02 | E2 | Append | `hello world` | — |
| S03 | E3 | Undo | `hello` | E2 |
| S04 in run A | E4 | Append | `hello James` | — |
| S04 in run B | E4 | Redo | `hello world` | E3 |

_Table 1. S03 has the same contents as S01. Undo created a new state. Redo in run B reverses the admitted undo._

In run A, select E2. Its details explain what changed and identify E3 as the reversal. The editor previews “hello world” under a PREVIEW S02 label. The live document still reads “hello James”. Show the difference between the live document and the preview separately from the original edit. Restoring S02 replaces “ James” with “ world”, whereas E2 originally appended “ world” to “hello”. In run B, users can follow E4 to E3 and then to E2. Grouping may shorten the list only if those links remain inspectable.

### Wide UI Mockup

The [wide frame](0165-history-reader.md#a-greeting) assumes a monochrome 100 × 24 terminal. Keep editor and list side by side. The editor shows the proposed result and the live-to-preview difference. The drawer describes the original event. Show receipt and tick on demand when available.

### Narrow UI Mockup

The [narrow frame](0165-history-reader.md#two-identical-greetings) assumes 48 × 18. Keep a compact preview strip above the summary when the drawer covers the editor. At [24 × 12](0165-history-reader.md#a-smaller-window), shorten summaries first and reduce visible rows next. Keep the three summary lines, inspection label and exit hint. “Outside” means outside the loaded window. A scroll or refresh never substitutes the nearest visible row.

### Keyboard and focus

Both canonical entry paths work with no function keys.

| Input | Effect |
| --- | --- |
| `:history` or Settings → History | Open or focus the list. Save the prior focus and editor viewport. |
| j / Down, k / Up | Preview the result of the older or newer loaded entry in provider order. |
| gg, G | Preview the newest or oldest loaded entry. Stop at the loaded boundary. |
| ? | Open local help. Include context about off-page, unknown or blocked targets. |
| Tab, Shift+Tab | Cycle visible panes forward or backward. Leaving History restores live text before focus moves. Returning to History refreshes the selected preview against the current basis. |
| Esc | Dismiss help first. From the list, cancel preview and close History in one step. Return focus to the opener if it still exists, otherwise to the editor. |
| Enter | Restore the exact preview as a new change. Show the shortcut only when the action is available. |
| u, Ctrl+R | Consume in History and preview. Explain how to return to the editor. In the live editor reserve the standard meanings when supported. |

_Table 2. Moving focus changes command routing. It never changes which event is eligible for reversal._

Leave Ctrl+H unbound to protect Backspace. Leave F4 unbound pending terminal and browser checks for delivery, conflicts and focus. No Leader sequence is required. Opening or closing a transient surface does not replay the triggering key in another pane.

### Accessibility Considerations

Use text labels, a selection glyph and theme tokens. Announce “Inspecting E2, reversed by E3” on movement. Announce changed live or target facts separately. Keep unavailable commands out of action hints.

## Runtime / API Contract

### Preview and confirmation

Each selection replaces the preceding preview request. Bind the response to the buffer, live basis, selected historical state and latest request. Clear the old preview immediately. Show loading or unavailable when the result cannot yet be shown. Ignore late replies after another selection, cancellation or focus change. An entry that cannot identify a resulting state remains inspectable without a restore action.

Enter means “make the live buffer look like this preview”. It restores the whole buffer, including changes outside the viewport. Require a complete, applicable target even when the viewport shows only a window. Never apply a displayed excerpt as the whole document. If the text already matches, keep the distinct identities and create no edit.

Recheck the live basis at submission. Send one forward edit and prevent repeats during admission. On success, return focus to the live editor and show the newly admitted state. On refusal, preserve live text and explain why. On stale evidence, require a fresh preview and a new confirmation. Never replay Enter after refresh. A supported undo of the restore creates another state containing the prior text.

### History evidence

A request identifies the buffer, worldline, basis, direction and bounded page. The [pinned reader](https://github.com/flyingrobots/echo/blob/d1701c135ee8eec577303408483317de3867d9c0/crates/warp-core/src/causal_receipt_history.rs#L106-L148) supplies receipt and submission references. The native demonstration must establish the uniqueness domain before Jim chooses an entry key. A cursor belongs to its original scope. Discard late replies after a buffer or basis change.

One interaction has a fixed total call budget even across empty pages. At the limit, preserve the cursor and offer explicit continuation. Preserve earlier gaps and uncertainty across resumes. A final established page cannot upgrade earlier evidence. Keep traversal exhaustion, enumeration completeness, verified commit binding and current applicability separate. Until Jim pins and tests the [binding fix](https://github.com/flyingrobots/echo/issues/1613), show binding as unverified or unknown even for `Established`.

## Lower Modes

A text-only rendering names the live basis, inspected entry and each target separately. Unsupported hosts report “History unavailable”. A reader with retained admitted edits alone can say “Retained edits only”. Do not claim that other events never occurred.

## Data / State Model

A basis identifies a historical state. An entry identifies one witnessed submission or other supported event. Labels such as S12 and E8 are compact references scoped to the current view. Preserve selection by authoritative identity across refresh. If that identity disappears, report lost selection and leave details empty until the next selection.

The following example assumes a provider that can identify the outcomes and a separate refusal. It illustrates several events at one tick.

```text
Live S12      Undo unknown      Redo blocked
S12   E8    Edit admitted
      E9    Submission declined
      E10   Edit admitted
Outside the tick
      E11   Request refused later   No state change
```

_Figure 1. The live summary names S12. No one submission owns the live marker. E11 carries no implied membership in the tick._

A checkpoint needs affirmative checkpoint evidence. Use “Unclassified submission” for a witnessed event of unknown kind. Show a refusal only with an authoritative source. Chronology alone establishes neither ancestry nor permission to reverse an event.

Apply these rules independently to both directions.

| Evidence | Example | What the user can conclude |
| --- | --- | --- |
| Known target | Undo E7 · outside | The target exists beyond this page. |
| Confirmed absence | Nothing to undo | The provider established absence. |
| Obstruction | Undo blocked | Show the supplied reason if available. |
| Insufficient evidence | Undo unknown | No conclusion about availability follows. |
| Basis changed | History stale | Suppress outdated targets and offer refresh. |

_Table 3. An unknown target allows inspection. An unavailable command has no action hint._

Show “Loading history” while waiting. Use “No retained edits” only for a complete, exhausted, applicable edit query with no rows. Otherwise show “No edits on this page”, “Earlier history missing” or the specific uncertainty. Disclose unsupported kinds separately.

## Accessibility Posture

Retain visible focus, the summary and a stable exit path without color or motion. If a view cannot fit a row, retain the summary and exit control and explain the space constraint. Never hide active keyboard focus behind the overlay.

## Localization / Directionality Posture

Localize actions, statuses and keyboard hints separately. Mirror pane placement in right-to-left layouts. Isolate identifiers and literal snippets so digits retain their order. Preserve reading order and the meaning of older and newer.

## Agent Inspectability / Explainability Posture

An explanation must trace each visible claim to its source or to a declared lack of evidence. The selection comes from the user, the live basis from the active buffer and reversal targets from independent provider answers.

## Linked Invariants

[Jim’s forward-action rule](../jim-component-ownership.md#undo-repeat-and-results-are-forward-semantic-actions) governs reversals. Browsing changes the visible projection alone. It preserves live text, cursor, viewport, dirty state, basis and both eligibility answers. Editing after focus returns invalidates stale readings.

## Design Alternatives Considered

### Preview the result in the editor

The main editor shows the effect of confirmation at reading size. Keeping the result solely in drawer details made the change harder to judge in the prototype. [VS Code’s Timeline](https://code.visualstudio.com/updates/v1_66#_local-history) separates comparison and restoration. [IntelliJ Local History](https://www.jetbrains.com/help/idea/local-history.html) makes the scope of recovery visible.

### Apply on movement

Reject automatic mutation. Moving past several rows must never submit a sequence of edits. [Vim’s Undotree](https://github.com/mbbill/undotree) makes superseded changes discoverable, but its tree would imply relationships Jim cannot infer.

## Decision

On 2026-12-20 James confirmed instant preview with explicit restoration after trying both prototypes. [ADR 0001](../adr/0001-history-instant-preview.md) supersedes drawer-only inspection. The remaining reader exercise tests whether the cues communicate that choice. A future selective reversal proposes a change for separate review.

## Implementation Slices

The parked rendering slice uses fixtures and disabled production entry points. The parked integration slice follows it and exercises the real reader. Both wait for this decision and the provider. Both remain read-only. The preview path needs a historical reader and confirmation requires separately authorized mutation work. No production changes are authorized here.

## Tests To Write First

For rendering, use equal-text states, mixed submissions at a single tick, partial empty pages, unsupported event kinds and off-page targets. For integration, exercise delayed replies, refresh and resize, bounded continuations, both focus directions and zero mutations during navigation. Test rapid selection, missing or incomplete targets and stale confirmations. For later restoration work, test a single admission on repeated Enter, identical text, refusal and undo. Verify the live editor receives neither reversal key while History owns focus.

## Acceptance Criteria

A reader can identify all four facts and predict the result of the same key under different focus. They can explain why equal text does not imply the same state and leave the view without a change.

## Validation Plan

Give an unaided reader only the [exercise](0165-history-reader.md). Record first answers verbatim with consent. Do not explain the labels first. After the first pass, ask which cues informed the answers. Revise ambiguous cues and repeat failed steps in [the follow-up study](https://github.com/flyingrobots/jim/issues/755).

Use this facilitator key only after recording answers.

1. The preview reads “hello world”. Run A is live at S04 with “hello James”. The reader inspects E2. Undo targets E4. Redo has confirmed absence.
2. History consumes `u`. The preview stays “hello world” and the live text stays “hello James”. Tab reveals “hello James”. A supported live undo then reverses E4 and produces “hello” in a new state.
3. Esc cancels and reveals “hello James”. Enter instead restores “hello world” as a new S05. A supported undo of that restoration creates S06 containing “hello James”. Neither action rewinds the head to S02.
4. E3 produced S03 even though the text matches S01.
5. E4 reversed E3. Unknown undo eligibility establishes no target or absence.
6. S09 is live, E3 is selected and E7 is the undo target. Redo is unknown.
7. Help is available. Record confusing labels without prompting a preferred answer.

## Playback / Witness

Run the [drawer-only prototype](../../prototypes/history-drawer/README.md) and the [instant preview prototype](../../prototypes/history-preview/README.md) to compare the same greeting under both interactions. Keep the walkthrough instructions separate from the unaided reader exercise.

On 2026-12-13 James reported positive feedback from an unfamiliar reader on the [original drawer-only exercise](https://github.com/flyingrobots/jim/blob/be8ca04ccd1c14db5dafb80eb990ce3e8e2d59ce/docs/design/0165-history-reader.md). Individual answers and display size were not recorded. James then tried an in-memory prototype and preferred seeing the result in the editor immediately. The revised exercise still needs an unaided reader. F4 stays unbound.

## Risks

One badge on a shared tick would give a single event undue authority. A stale badge could invite the wrong action. Review mixed ticks, offscreen targets and focus transitions together.

## Follow-On Debt

[Historical preview](https://github.com/flyingrobots/jim/issues/134) follows inspection. Rich target integration needs [causal undo and redo](https://github.com/flyingrobots/jim/issues/273). [Selective reversal](https://github.com/flyingrobots/jim/issues/270) also needs preview and its existing prerequisites.

## Retrospective

The first design let people inspect an event without seeing what restoration would change in their document. The revised design puts the proposed result in the editor while preserving the live summary. Check whether a new reader can predict Enter, Esc and undo in each focus position before shipping the drawer.

## Appendices

### Colophon

James Ross supplied the interaction ruling. Codex (GPT-6) prepared this draft on 2026-12-13 using Jim’s design template and the documentation and Markdown standards. Initial reader feedback is recorded. James accepted instant preview on 2026-12-20 and deferred the revised reader exercise to #755.
