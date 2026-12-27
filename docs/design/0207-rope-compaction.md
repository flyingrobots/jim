---
title: "DX-0207 - Graph-backed rope compaction"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/207"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0207 - Graph-backed rope compaction

## Linked Issue

- [Jim #207](https://github.com/flyingrobots/jim/issues/207)

## Decision Summary

Keep every dependency of a promised explanation or recovery point
reachable. Move evidence to cold storage only after verifying retrieval.

## Sponsored Human

An editor asks why a surviving range changed before the latest checkpoint.

## Sponsored Agent

A recovery client needs the evidence for that answer after restart.

## Hill

A cold read explains the same edit at the same historical basis.

## Current Truth

The [native session](../jim-component-ownership.md) retains history.
[DL-0159](0159-edict-rope-representation.md#retained-material) identifies
file obligations. Neither defines when a rope fact may be discarded.

## Problem

Two histories can produce identical text. Restoring the text cannot tell
a user which edit introduced a range.

## Scope

Classify rope evidence and specify cold recovery and explanation duties.

## Non-Goals

No collector, format change, retention duration or permission to delete.

## User Experience / Product Shape

A user can distinguish unavailable evidence from an unchanged range.

## Runtime / API Contract

This design constrains future compaction. It adds no command or API.

## Lower Modes

Keep the last verified copy when cold retrieval fails.

## Data / State Model

Trace references from each live promise through shared historical material.

## Accessibility Posture

No interface changes. Future gap reports must be readable as text.

## Localization / Directionality Posture

Preserve original byte coordinates regardless of display direction.

## Agent Inspectability / Explainability Posture

Report the missing dependency and affected basis on incomplete reads.

## Linked Invariants

[Echo #896](https://github.com/flyingrobots/echo/issues/896) separates
decision audit from replay. A checkpoint cannot replace decision evidence.

## Design Alternatives Considered

Keeping every copy hot preserves access at growing cost. Keeping only the
latest snapshot loses prior decisions even when the bytes match.

## Decision

Use the [component ownership policy](../jim-component-ownership.md#graph-backed-rope-compaction-policy)
to decide which copies can leave hot storage.

## Implementation Slices

- [x] Define the design and the counterexample.
- [x] Record the retention policy and review the cases below.

## Tests To Write First

For a future collector, replace a range, rebalance, checkpoint and restart
with only cold historical bytes. Compare the original and recovered range
explanations. Remove a required blob and require an explicit gap.

## Acceptance Criteria

Classify projections, maintenance, edits, checkpoints and blobs. Preserve
historical explanations and account for each Echo retention family.

## Validation Plan

Walk the cases against the policy and Echo's published minima. The
decision changes no behavior and no test reads this page.

## Playback / Witness

Illustrative case. Replace a byte twice to restore the initial text.
The final explanation must identify the second edit even after a
checkpoint and a tree rotation.

## Risks

A shared blob can outlive the last visible reference to it.

## Follow-On Debt

[Jim #210](https://github.com/flyingrobots/jim/issues/210) depends on
this decision.

## Retrospective

Manual review found that a state-only checkpoint loses the second edit's
identity. The policy keeps both edits and their receipt links. A missing
blob leaves a gap, and a derived braid shell still needs its plural parent.
These are design conclusions. No collector ran.
