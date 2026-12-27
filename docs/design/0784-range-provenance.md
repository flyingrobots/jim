---
title: "DX-0784 - Explain the origin of selected bytes"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/784"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0784 - Explain the origin of selected bytes

## Linked Issue

[Jim #784](https://github.com/flyingrobots/jim/issues/784)

## Decision Summary

Ask the native host for a bounded observation at the requested buffer head.
Trace the latest committed prefix edit. Stop where the observation no longer
proves an origin. Return those bytes with explicit unavailable coverage.

## Sponsored Human

An editor sees two copies of the same word and needs to identify which
one came from the original file.

## Sponsored Agent

A reviewer needs byte intervals, head identities and retained receipts
that can be checked without the command history.

## Hill

Import `aAé`, toggle the first letter and restart. Explain why the two
letters in `AAé` have different origins.

## Current Truth

The [workspace retirement](https://github.com/flyingrobots/jim/pull/826)
removes the old production session. [Jim #828](https://github.com/flyingrobots/jim/issues/828)
adds a case toggle and binds its prefix span to the observation. The direct-file
provider exposes the latest transition and its preceding head.

Echo retains submission envelopes separately from
receipt decisions. An envelope alone cannot prove an edit occurred.

## Problem

Equal text can have different origins. A string search cannot distinguish them.

## Scope

One verified direct-file observer session, an explicit head, UTF-8 boundaries, bounded reads,
and visible uncertainty when a retained link is missing.

## Non-Goals

Browser qualification belongs to #781. Selection UI belongs to #140 and #634.
This observation cannot execute an edit or establish author identity.

## User Experience / Product Shape

### User Journey

Supply a buffer, head and half-open interval through the session. Inspect
the returned fragments and coverage before reporting an origin.

### Wide UI Mockup

No rendered UI changes. The surface is a typed observation.

### Narrow UI Mockup

The same interval semantics apply without a terminal.

### Accessibility Considerations

Use explicit outcome and coverage fields that need no color or layout.

## Runtime / API Contract

Check the active grant and exact head before inspecting a span. Refuse
invalid or split scalar boundaries. Interpret only admitted operations
with retained applied decisions. Keep unrelated buffers out of the reply.
An unsupported host still obstructs the request.

## Lower Modes

The result is independent of color and terminal geometry. Missing evidence
must remain visible to a caller without a renderer.

## Data / State Model

Echo owns committed graph and receipt data. Derive output intervals in
the selected head's byte coordinates. Offsets before an edit remain fixed.
Attribute the inserted interval to the edit. Translate the suffix back by
the byte length delta. Only bytes traced to the verified import are imported.
Never retain an independent origin log in the session.

## Accessibility Posture

Expose machine-readable reasons for unavailable observations.

## Localization / Directionality Posture

Offsets count encoded bytes in logical order regardless of display direction.

## Agent Inspectability / Explainability Posture

See [proof posture](0180-proof-posture.md) for the independent proof field.

Include the observed head, queried bounds, backing identities and coverage
so callers can reject a stale response.

## Linked Invariants

[Component ownership](../jim-component-ownership.md) assigns settlement
and durable evidence to Echo. The application interprets the recorded edits.

## Design Alternatives Considered

### Option A: Replay keyboard commands

A restart discards the history and a rejected key can look like an edit.

### Option B: Trace the committed interval

Applied edits distinguish equal words. Incomplete evidence limits coverage.

## Decision

Use option B through the observer. Do not restore the workspace dispatcher. Keep the obstruction if the provider cannot establish a link.

## Implementation Slices

- [x] Check the active provider and identify the missing replacement capability.
- [x] Bind the query to an active head and recover interval evidence.
- [x] Verify invalid, stale and incomplete observations and document support.

## Tests To Write First

Request both equal words through the real session after reopening. Try
a stale basis, a split UTF-8 scalar, an out-of-bounds end and missing history.

## Acceptance Criteria

Match origins to the import and edit receipts. Reject invalid claims and
never mark incomplete evidence complete.

## Validation Plan

Run focused process and session tests, the native suite and the quality gate.
Record the Jim and Echo revisions with the witness.

## Playback / Witness

Compare the same ranges before and after reopening the file. The receipt
coordinates must agree across processes at the same basis.

## Risks

An unbounded history walk can stall the host. Bound work and disclose gaps.

## Follow-On Debt

Keep browser qualification and UI changes in their existing issues.

## Retrospective

The [first process run](https://github.com/flyingrobots/jim/blob/1620fa767f5436de1c29daa2142ed348c70d042d/native/jedit-echo-host/src/jim_process.rs)
returned `invalid-protocol-request`. The verified native session now
distinguishes the changed and untouched letters in both `aa` → `Aa` and
`aAé` → `AAé` after restart. Deletion translates surviving offsets by one.
A second toggle restores the original text but only the latest replacement
has a retained link. The rest of the interval reports unavailable history.

The [process and client witnesses](https://github.com/flyingrobots/jim/tree/8648f7663fa575fef208cf748009ae9dfe90cdaf/spec)
ran with [Echo 60bc1f2e](https://github.com/flyingrobots/echo/commit/60bc1f2e37bf5db40111622dd5666c53329574e5).
Build the native host and TypeScript with `npm run build`, then run
`JEDIT_DIST_PREBUILT=1 node --test spec/jim-echo-process.spec.mjs spec/jim-range-client.spec.mjs`.
The client serializes transport requests separately from the editor's key sequence.
