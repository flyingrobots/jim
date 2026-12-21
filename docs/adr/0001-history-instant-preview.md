---
title: ADR 0001 — Separate History preview from restoration
summary: Keep selection local to the view and submit a new edit only on explicit confirmation.
type: decision
created: 2026-12-20T12:12:00-08:00
status: accepted
related: ["flyingrobots/jim#743", "../rfc/0001-history-instant-preview.md"]
---

# ADR 0001 — Separate History preview from restoration

**Accepted on 2026-12-20 for [#743](https://github.com/flyingrobots/jim/issues/743).** Instant preview supersedes drawer-only inspection. This decision sets the target interaction. Production support is separate work.

## Context

The first prototype kept the live document visible while the drawer described an older edit. That made the writer reconstruct the effect of restoring it. An append in the past can remove words today, as the [worked example](../rfc/0001-history-instant-preview.md#what-would-i-get-if-i-pressed-enter) shows. After trying both prototypes, James chose to see the result directly in the editor.

## Decision

Jedit owns selection, focus and a disposable read-only preview. It preserves the live projection while browsing. Jim owns the decision to propose a whole-buffer replacement when the writer confirms a complete, applicable preview. Echo admission establishes the new state. This applies the [forward-action rule](../jim-component-ownership.md#undo-repeat-and-results-are-forward-semantic-actions) to restoration.

Selecting an event confers no permission to reverse it. Several events can share a basis, and equal text can occur at different bases. Keep the selected event, preview basis, live basis and evidence for each reversal direction distinct.

## Alternatives

Drawer-only inspection keeps live text in view but hides the proposed result at reading size. Requiring a separate preview command adds a keystroke for every comparison. Applying on movement turns browsing into a series of edits and makes cancellation depend on successful reversal. Instant preview pays for an extra read while keeping cancellation local.

## Consequences

Fast navigation can leave several reads in flight. Bind each response to the current selection and live basis, discard stale results and require renewed confirmation after a basis change. A refusal leaves live text intact. Undoing an admitted restore is itself a forward action. [DX-0165](../design/0165-history-inspection.md#preview-and-confirmation) owns the detailed interaction contract.

The [event provider](https://github.com/flyingrobots/jim/issues/744) and [historical text reader](https://github.com/flyingrobots/jim/issues/134) supply different evidence. [Rendering](https://github.com/flyingrobots/jim/issues/747) and [workspace integration](https://github.com/flyingrobots/jim/issues/748) can remain read-only. Only [restoration](https://github.com/flyingrobots/jim/issues/749) introduces a write. Fragment recovery and selective reversal require their own decisions.
