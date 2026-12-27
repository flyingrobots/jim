---
title: "DX-0244 - Witness narrow rope edits"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/244"
status: "active"
owners: ["@flyingrobots"]
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0244 - Witness narrow rope edits

## Linked Issue
[Jim #244](https://github.com/flyingrobots/jim/issues/244)

## Decision Summary
Inspect the schema-2 replacement model before content addressing can hide a rebuild.

## Sponsored Human
A maintainer changing rope construction.

## Sponsored Agent
A fixture author diagnosing lost sharing.

## Hill
Find which sibling lost its stored identity after a one-byte edit.

## Current Truth
RopeBuilder distinguishes stored nodes from fresh leaves and branches.

## Problem
Rebuilding identical bytes in the same shape can reproduce content IDs.

## Scope
Test-only inspection of the schema-2 construction result.

## Non-Goals
No runtime changes or claims about compiled allocation costs.

## User Experience / Product Shape
### User Journey
Run the builder specs and inspect the failing path.
### Wide UI Mockup
No UI.
### Narrow UI Mockup
No UI.
### Accessibility Considerations
Assertions use text.

## Runtime / API Contract
Observe stored IDs and fresh nodes during replacement.

## Lower Modes
A plain Node test needs no host.

## Data / State Model
An interior leaf has siblings on both sides along its ancestor path.

## Accessibility Posture
No interface change.

## Localization / Directionality Posture
ASCII input makes byte positions unambiguous.

## Agent Inspectability / Explainability Posture
Compare expected and observed subtree identities by position.

## Linked Invariants
[Persistent text](../jim-component-ownership.md) requires untouched subtree reuse.

## Design Alternatives Considered
### Option A: Compare final bytes
Cannot detect a rebuild.
### Option B: Inspect construction
Stored references remain visible before interning.

## Decision
Use option B.

## Implementation Slices
- [x] Exercise reuse and reject a full rebuild.

## Tests To Write First
Replace one interior byte and compare with a same-shape fresh tree.

## Acceptance Criteria
Preserve left and right sibling IDs and reject reconstructed siblings.

## Validation Plan
Run the builder spec with a rebuild mutation and again with normal construction.

## Playback / Witness
Run `node --test tests/replace-range-schema-2-builder.spec.mjs`.

## Risks
Rotations can change valid sibling positions. Choose a height-preserving edit.

## Follow-On Debt
None identified.

## Retrospective
Rebuilding all eight leaves preserved the bytes and failed the identity comparison. Normal construction retained the abcd and gh branches and the e leaf. Both schema-2 suites passed (45 tests).
