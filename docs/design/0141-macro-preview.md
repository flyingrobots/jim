---
title: "WF-0114 - Preview a recorded macro"
legend: "WF"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/141"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-27"
updated: "2026-12-27"
---

# WF-0114 - Preview a recorded macro

## Linked Issue

[Jim #141](https://github.com/flyingrobots/jim/issues/141)

## Decision Summary

Preview register a at a supplied reading. Report the first refusal and
the length of the successful hypothetical prefix before admission.

## Sponsored Human

A writer wants to know whether replay will stop halfway through a pair.

## Sponsored Agent

An agent needs a stable step number and reason to explain a blocked script.

## Hill

After recording delete and toggle on `ab1`, preview twice on `B1`.
Both reports identify entry two and leave `B1` intact.

## Current Truth

[Session::key_with at the TRAIN parent](https://github.com/flyingrobots/jim/blob/c403d744c8dd5d91116d1249e7557442c6598ec4/native/jedit-echo-host/src/jim/scripts.rs#L106)
settles the first step before attempting the second.

## Problem

Calling playback to discover a refusal can delete a character.

## Scope

Use the [production pair](0187-semantic-macros.md) and its ordered policies.

## Non-Goals

No new recording format, playback key or admission authority.

## User Experience / Product Shape

Request a preview for the current basis. Inspect the prefix and refusal
before independently deciding whether to play.

## Runtime / API Contract

Reject stale readings and incomplete recordings. Keep prediction separate
from the committed playback report and its receipts.

## Lower Modes

The native caller can inspect the result without a terminal.

## Data / State Model

Bind the proposal to the reading and recording. Discard intermediate text.

## Accessibility Posture

Expose the position and reason without relying on colour.

## Localization / Directionality Posture

Keep machine reasons stable and use recording order in every locale.

## Agent Inspectability / Explainability Posture

A one-based entry identifies the first failed action.

## Linked Invariants

[Jim owns command semantics](../jim-component-ownership.md). Echo owns admission.

## Design Alternatives Considered

Undo after playback would leave receipts and consume ordering positions.

## Decision

Keep the live session read-only during preview.

## Implementation Slices

- [x] Define the witness and boundary.
- [x] Prove repeated previews and unchanged state on the production pair.
- [x] Verify regressions and record the release entry.

## Tests To Write First

Compare two blocked proposals, the original reading and the reopened
reading. Play normally afterwards and compare the actual refusal.
Cover a successful pair and a refusal at entry one.

## Acceptance Criteria

Both previews agree on the obstruction. Neither admits a change.

## Validation Plan

Run native production macro tests and the applicable local CI and quality gates.

## Playback / Witness

The hill exercises a refusal that only appears after the predicted deletion.

## Risks

Duplicating command semantics in the host would let prediction drift from Jim.

## Follow-On Debt

None identified at kickoff.

## Retrospective

The [production tests](../../native/jedit-echo-host/tests/jim_preview.rs)
record deletion and toggle on `ab1`. Two previews at `B1` both predict
one successful entry and `not-ascii-letter` at entry two. Reopening
returns the original projection. Playback then confirms the refusal.

[Preview.edict](../../edict/jim/src/Preview.edict) needs only the first
two bytes. Deletion exposes the second byte. A successful toggle keeps
the first byte a letter. A resumed pair checks entry two against the
current first byte. The prediction covers script obstructions only.
Storage and settlement can still fail during playback.

The pinned compiler reproduced the package and digest. Keep the
playback comparison when changing either policy.
