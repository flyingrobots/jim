---
title: "WF-0109 - Read-only historical basis preview"
legend: "WF"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/134"
status: "active"
owners: ["@flyingrobots"]
created: "2026-12-26"
updated: "2026-12-26"
---

# WF-0109 - Read-only historical basis preview

## Linked Issue

[Jim #134](https://github.com/flyingrobots/jim/issues/134) implements the
preview part of [History inspection](0165-history-inspection.md).

## Decision Summary

The driver selects an event with a known resulting text basis. Jedit requests
one bounded reading immediately and displays it in a separate read-only
editor projection. The footer names the unchanged live head.

## Sponsored Human

A writer comparing revisions needs to see earlier text without losing an
unsaved draft or moving the live cursor.

## Sponsored Agent

A driver needs separate event, historical head and live head identities so
it can explain which revision a delayed response belongs to.

## Hill

Select an earlier edit, read its text, leave with Tab or Escape and verify
that the same live editor and reversal evidence remain.

## Current Truth

At the merge base, [a History row](https://github.com/flyingrobots/jim/blob/a29771b499e1f51c8c27c00fca6e08cd1a1dde71/src/ports/echo-history.ts#L36)
identifies a submission. The [text session](https://github.com/flyingrobots/jim/blob/a29771b499e1f51c8c27c00fca6e08cd1a1dde71/src/app/workspace/production-text-session.ts#L244)
can observe a requested head. The row alone does not supply its resulting
text head. The native witness can pair the row with the admitted edit result.

## Problem

The writer might select another revision or switch files before the read
returns. Showing stale content under a new label misidentifies the revision.

## Scope

One driver-controlled preview, its loading and refusal states, a source
viewer and a live footer. One native host witness exercises the real read.

## Non-Goals

The production drawer, keyboard registration, restoring text and determining
reversal eligibility remain separate work.

## User Experience / Product Shape

Selection clears the old text immediately. A ready view shows a preview
heading, source text and the live head. Incomplete evidence has its own
label. No view advertises restoration.

### User Journey

```mermaid
flowchart LR
    Select --> Loading --> Preview
    Loading --> Unavailable
    Loading --> Incomplete
    Preview --> Exit
    Incomplete --> Exit
    Unavailable --> Exit
```

### Wide UI Mockup

The 100-column [wide greeting](0165-history-reader.md#a-greeting) supplies
the target example. The driver renders only the editor and live head strip.

### Narrow UI Mockup

The [compact example](0165-history-reader.md#a-smaller-window) guides the
24-column case. Keep the labels before the IDs when clipping text.

### Accessibility Considerations

Use separate text labels for Preview and Live. No animation or color is
needed to distinguish the two.

## Runtime / API Contract

The caller passes the live model and an event scoped to the buffer,
worldline and live head, with the historical text basis when known.
Synchronize after every model change. Each selection supersedes the prior
request, including revisits to the same event. Tab and Escape cancel.
The preview consumes Enter and reversal keys without applying commands.

## Lower Modes

Missing identity, refusal or an unrelated response discloses no preview
text. A truncated window cannot establish a complete historical document.

## Data / State Model

The preview owns a pending request and a disposable view. It has only a
read capability. The workspace retains the live editor, viewport, history
and undo and redo eligibility. No history binding passes to the renderer.

## Accessibility Posture

The driver can inspect status, selected identity and live head as fields.
The production drawer will own screen-reader integration.

## Localization / Directionality Posture

The driver shows English labels and follows the existing source renderer
for text. The production drawer owns localized commands and layout.

## Agent Inspectability / Explainability Posture

Trace the selected event to the driver input and the displayed text to the
returned basis. Never infer a head from a row index, tick or matching text.

## Linked Invariants

[ADR 0001](../adr/0001-history-instant-preview.md) separates preview and
restoration. [DX-0166](0166-history-provider.md) owns event evidence.

## Design Alternatives Considered

### Option A. Temporarily replace the active editor

This would expose preview text to live save and editing paths.

### Option B. Render a separate editor projection

This keeps cancellation local and lets the driver observe live state.

## Decision

Use option B. A missing preview cannot change the document.

## Implementation Slices

- [x] Read and present the selected basis, reject stale replies and prove cancellation.

## Tests To Write First

Select a historical edit while the live text differs. Delay a response
across reselection, focus change, buffer switch and live head change.
Check the exact request, rendered output and preservation of live state.

## Acceptance Criteria

A single action requests the selected basis. A matching response shows a
read-only preview and the live footer. Exit preserves the original editor.
Missing or incomplete evidence never enables a write.

## Validation Plan

Run the focused native preview spec and History provider suite with the
native host, plus the repository quality gate and integration checks.

## Playback / Witness

After building Jim, run `node --test spec/echo-history-preview.spec.mjs`.

## Risks

Matching text is insufficient to prove identity. Revisit the same selection
while an older request is still pending to test this distinction.

## Follow-On Debt

[Drawer rendering](https://github.com/flyingrobots/jim/issues/747),
[workspace integration](https://github.com/flyingrobots/jim/issues/748)
and [restoration](https://github.com/flyingrobots/jim/issues/749) remain
separate.

## Retrospective

The [native witness](https://github.com/flyingrobots/jim/blob/f526cbaa151912d0a4943175a1a4921fff22699e/spec/echo-history-preview.spec.mjs#L68-L116)
showed earlier text while the live buffer held two lines. Both Tab and
Escape preserved the dirty editor, caret, scroll offsets, receipt log and
History page, including the host’s unknown reversal eligibility.

Two failures changed the implementation. The [session adapter](https://github.com/flyingrobots/jim/blob/f526cbaa151912d0a4943175a1a4921fff22699e/src/adapters/workspace-production-text-session.ts#L182-L185)
now rejects replies for a different buffer. A pending edit also invalidates
the selection before the next reading arrives. The [delayed reply cases](https://github.com/flyingrobots/jim/blob/f526cbaa151912d0a4943175a1a4921fff22699e/spec/echo-history-preview.spec.mjs#L129-L179)
exercise both reselection and a departure followed by a return.

All eight preview tests passed ten consecutive runs against a local debug
host. The driver supplies the admitted edit basis and reports every
transition. Production History integration remains outside this witness.
