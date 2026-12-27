---
title: "DX-0359 - Keep positions through a committed edit"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/359"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0359 - Keep positions through a committed edit

## Linked Issue

[Jim #359](https://github.com/flyingrobots/jim/issues/359)

## Decision Summary

Compile one Edict law for biased points and half-open intervals. Apply it
to a retained Jim edit with Echo's pure evaluator. Keep a stable identity
across rebinding to a new head. Refuse to infer missing transitions.

## Sponsored Human

An author needs a comment to follow its passage when earlier text disappears.

## Sponsored Agent

A diagnostic or an agent edit must stop when its target disappears.

## Hill

Anchor the final two bytes of `abc`. Delete the first byte and reopen.
The same anchor now covers [0, 2) of the new head.

## Current Truth

[The point helper](https://github.com/flyingrobots/jim/blob/8c975f0ec21dadded5f53abf1529c750da11c6e2/src/domain/anchor-transform-contract.ts)
computes byte shifts in TypeScript. The [observer](0784-range-provenance.md)
already recovers the most recent edit span, two heads and a receipt.

## Problem

Byte offsets alone can silently select another passage after a replacement.
Equal bytes cannot identify the original range.

## Scope

Author point and interval rules and expose a persistent anchor record for
selections, comments, diagnostics and agent targets at the session boundary.
Check the entire transform with compiled examples and the available terminal
edits through real recovery.

## Non-Goals

No new editing commands, UI, independent history or change to Jim's release.

## User Experience / Product Shape

### User Journey

Capture a point or interval at an observed head. Retain its canonical bytes.
Resolve it after one committed edit or inspect the obstruction.

### Wide UI Mockup

A session consumer receives the new bounds and identity. No panel changes.

### Narrow UI Mockup

The same result is available without rendering.

### Accessibility Considerations

Machine-readable outcomes identify the failure without color.

## Runtime / API Contract

Use byte offsets. Insertion bias orders a point at an insertion. Intervals
exclude insertions at either edge and include insertions inside. Trim a
partially replaced edge. Obstruct a swallowed interval. Bind every answer
to the buffer and the relevant head. A different buffer or missing link
cannot move an anchor.

## Lower Modes

Run the same compiled law without terminal input.

## Data / State Model

A portable record retains the anchor identity, consumer, head and bounds.
Echo's graph supplies the authenticated transition. The caller persists
the record and can replay it against a recovered session.

## Accessibility Posture

Return inspectable positions or an explicit obstruction.

## Localization / Directionality Posture

Logical byte offsets must lie on UTF-8 scalar boundaries.

## Agent Inspectability / Explainability Posture

Expose the predecessor, successor and receipt for the move. A missing
transition stops the operation.

## Linked Invariants

[Component ownership](../jim-component-ownership.md) assigns semantic
choices to authored programs and settlement to Echo.

## Design Alternatives Considered

### Option A: Extend the TypeScript helper

This duplicates application semantics outside the verified program.

### Option B: Evaluate a compiled law against a checked projection

This shares one rule across consumers and keeps existing WALs readable.

## Decision

Choose option B. Remove the unused TypeScript implementation after porting
its contract cases.

## Implementation Slices

- [x] Verify the compiled point and interval rules and session binding.

## Tests To Write First

Cover both insertion biases, shifts, collapse, boundary insertions, internal
edits, both overlapping edges, swallowed spans and stale identities.
Exercise capture and recovery through a real Echo-backed session.

## Acceptance Criteria

Edits before, within and across a range yield the expected offsets or
obstruction. Retained anchor identity survives a restart.

## Validation Plan

Compare fresh verified compiler output to the installed package. Run the
native law and session tests and the affected repository gates.

## Playback / Witness

Reopen the original import in a fresh session after deletion. Resolve the
retained range and compare its receipt with the committed projection.

## Risks

The active session exposes only the latest transition. Clients must
refresh between edits or accept an unavailable result.

## Follow-On Debt

[Diagnostics](https://github.com/flyingrobots/jim/issues/188) owns diagnostic presentation.

## Retrospective

A verified package that returned the input unchanged failed all seven
[transform cases](../../native/jedit-echo-host/src/jim/anchors/tests.rs).
At an insertion of six bytes at offset five, the right-biased point
stayed at five. The authored transform moved it to eleven. The tests
also cover interior edits, both edges and complete replacement.

The pinned compiler produced identical bytes on a second build. The
[session witness](../../native/jedit-echo-host/tests/jim_anchors.rs)
reopened the WAL and resolved the four consumer placements to the same
committed receipt. Each placement kept its own Echo content address.
The session refuses a skipped transition, so retainers must capture
again at the successor head. See the [record contract](../data-model.md#editor-anchors).

Terminal editing still supports prefix deletion and case changes only.
The other interval cases execute directly against the compiled pure law.
