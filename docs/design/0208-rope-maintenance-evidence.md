---
title: "HT-0208 - Rope maintenance evidence"
legend: HT
lane: design
issue: "https://github.com/flyingrobots/jim/issues/208"
status: accepted
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# HT-0208 - Rope maintenance evidence

## Linked Issue

[Design graph-backed rope rebalancing evidence](https://github.com/flyingrobots/jim/issues/208)

## Decision Summary

Keep the semantic cause of a replacement distinct from its structural
maintenance. Make the latter inspectable on demand through the text capability.

## Current Truth

[HT-0149 §11](https://github.com/flyingrobots/jim/blob/daf07936b4a4ee1047fac0224e20a5bd2d4c0e5e/docs/design/0149-graph-backed-rope-runtime-discovery.md#L768)
in [PR #205](https://github.com/flyingrobots/jim/pull/205) proposed an
8192-byte ceiling. [The current rope law](0159-edict-rope-representation.md#rope-law-and-text-invariants)
caps leaves at 4096 bytes. Neither threshold alone tells an inspector
whether moving an unchanged suffix makes the replacement its author.

[Build.edict at the base](https://github.com/flyingrobots/jim/blob/42bc1bcf16980864269d55274e28db5e6144df10/edict/replace-range/rope/src/Build.edict#L41)
cuts replacement bytes near the midpoint.
[Rope.edict at the base](https://github.com/flyingrobots/jim/blob/42bc1bcf16980864269d55274e28db5e6144df10/edict/replace-range/rope/src/Rope.edict#L134)
rotates during AVL joins. These operations alone establish no inspector contract.

## Sponsored Human

An editor tracing an unchanged line needs its original cause after a nearby insertion.

## Sponsored Agent

A diagnostic agent needs to distinguish two uses of the same shared leaf.

## Hill

A reviewer can decide which facts explain a moved suffix and reject a
plausible rotation that silently exchanges equal-length subtrees.

## Problem

A changed node identity cannot distinguish a rewrite from a change of shape.

## Scope

This decision refines HT-0149 for a single atomic replacement under HT-0159.
The [ownership model](../jim-component-ownership.md) keeps balancing and
validation in jedit.text. Echo settles the proposal and Jim projects its facts.

## Non-Goals

No new runtime, wire format, background compactor or interactive command.

## User Experience / Product Shape

### User Journey

In the [range inspector design](0157-rope-fact-inspector-and-range-why.md),
ordinary `:why` follows semantic provenance through the edit map. An unchanged
suffix keeps its earlier cause. Debug detail separately lists maintenance
steps in order whose result spans intersect the requested range on that head.
A deletion uses the predecessor range for semantic attribution. Its empty
result span matches no maintenance. Inspect the enclosing rewrite for all steps.

### Accessibility Considerations

Use labelled, ordered text with explicit offsets. No layout or mockup changes.

## Runtime / API Contract

Start with a valid basis. Reject invalid boundaries before planning. Equal
replacement bytes yield NoOp with no writes or facts. Otherwise form the
logical result from prefix, insertion and suffix. Express all maintenance
against this result, even when construction fuses the operations.

1. For a zero-width insertion at an existing seam, select the leaf on the
   left, or the first leaf at the start of a nonempty rope. If the selected
   leaf cannot absorb the insertion, use a separate insertion run. Never
   switch to the right neighbor for a path copy. For an empty rope start
   with the insertion run alone. Path-copy a single affected leaf if its
   new length is 1–4096 bytes. Otherwise cut at interior edit boundaries, discard
   removed pieces and split oversized replacement runs recursively at the
   midpoint rounded down to a UTF-8 scalar boundary. Record the parent
   split first, then exhaust its left subtree before its right subtree.
   Visit separate runs in result order. Omit empty pieces.
   The empty rope has no leaf. A nonempty leaf holds 1–4096 bytes, targeting
   4096 for capacity. This supersedes HT-0149's 1024-byte interior floor.
2. Treat changed adjacency (including a new leaf beside an old one) as a new seam.
   At each new seam in left-to-right order, merge its two surviving adjacent
   leaves if their combined length fits. Recheck the merged leaf against
   the next new seam. Leave unrelated seams alone. This local packing rule
   is the target for [#245](https://github.com/flyingrobots/jim/issues/245).
3. Join surviving runs left to right, retaining untouched subtrees. Descend the taller inner spine until heights
   differ by at most one. Rebuild upward. At a difference of two rotate
   toward the shorter side, first rotating the heavy child the other way
   if its inner subtree is taller than its outer one. Record both primitive
   rotations in order. Reject a larger difference. Check every rebuilt branch.
4. Emit a split for each surviving run partition, a merge for each coalescence
   and a rotation for each pivot. A cut that only removes bytes belongs to
   the semantic splice. Ordinary path copies and balanced branch construction
   need no maintenance fact. Never produce a second edit, head or Tick.

## Lower Modes

The same ordered records support plain text and structured inspection. If
historical evidence is missing, report unavailable separately from a verified
empty list. Never infer maintenance from a head change.

## Data / State Model

A rewrite binds basis head, result head, replaced byte interval, insertion
reference and ordered maintenance records. Identify each record by its
parent rewrite reference and zero-based ordinal. Bind the parent at settlement
to avoid a circular hash. Each record carries

- kind (split, merge, rotateLeft or rotateRight) and half-open result byte span
- ordered input and output forests, each entry naming an occurrence by path
  within the step and a content reference with byte length, LF count and height
- the split offset relative to the run, merge seam or rotation pivot path.

Transient pieces use slices of authenticated basis or insertion bytes.
Transient branches refer to their ordered children. Resolve these locally
during replay without requiring a persisted node for every intermediate.
Persist evidence atomically with the rewrite. Replay starts at the same basis
and discards the entire candidate on failure.

### Validation

Reconstruct the splice from the bound basis and replay the deterministic
steps. Require contiguous ordinals, exact expected occurrences, kind, span,
parameters and outputs. Reject extra or missing steps. Split maps one run to
two nonempty ordered slices. Merge is its inverse. Left rotation maps
`(A,(B,C))` to `((A,B),C)` and right rotation reverses it. Require identical
ordered bytes before and after each step, including repeated occurrences.
Reuse authenticated references for unchanged subtrees. Compare changed slices
byte for byte. Aggregate equality alone is insufficient.

Recompute content references and checked byte and LF sums. Leaves have height
one. Branch height is one plus the larger child height. Verify final AVL
balance, leaf bounds, exact splice bytes and result root against the proposed
head. Missing required inputs, overflow, exhausted budget or a mismatch
reject the whole proposal before publication. Historical unavailability
during inspection cannot retroactively invalidate a settled edit.

## Accessibility Posture

No color, focus or pointer dependency. Expose references without raw text.

## Localization / Directionality Posture

No new strings. Offsets follow logical UTF-8 order in either writing direction.

## Agent Inspectability / Explainability Posture

Group by rewrite and ordinal. Two occurrences of one content reference remain
distinct by span and path. Maintenance never enters the semantic cause list.

## Linked Invariants

Preserve atomic ReplaceRange, path sharing outside touched seams, and the
single semantic rewrite for a changed buffer.

## Design Alternatives Considered

Recording only root changes loses the pivot and seam. Treating each pivot as
an edit invents authorship and changes undo granularity.

## Decision

Use ordered child evidence with replay validation. This retains a
single undo unit and lets a reviewer verify each change of shape.

## Implementation Slices

- [x] Identify the historical and current constraints.
- [x] Specify maintenance triggers, fact validation and range explanations.

## Tests To Write First

For #245, exercise the authored replacement surface with the examples below.
Mutate one field at a time and require atomic refusal. This decision adds
no executable behavior or documentation tests.

## Acceptance Criteria

A reviewer can predict each trigger, reconstruct the record sequence,
distinguish debug detail from authorship and trace the historical policy.

## Validation Plan

Walk the following cases against the contract and check the staged diff.

## Playback / Witness

These manual cases use decimal byte lengths. The 16,384-byte insertion
illustrates split ordering in the model only. The [authored replacement
surface](../../edict/replace-range/rope/src/Build.edict) accepts at most
4,201 replacement bytes, so it cannot execute that case as one insertion.

| Input | Expected result |
| --- | --- |
| Insert one ASCII byte between two 4095-byte leaves | Path-copy the left leaf. Final lengths are 4096 and 4095. No maintenance facts. |
| Model only — insert 16384 ASCII bytes into empty text | Split ordinal 0 covers [0,16384) at 8192. Ordinal 1 covers [0,8192) at relative offset 4096. Ordinal 2 covers [8192,16384) at relative offset 4096. Four full leaves remain. Reject a replay with the latter ordinals exchanged. |
| Insert 4097 ASCII bytes into empty text | Split at 2048. The 2049-byte remainder cannot merge back. |
| Delete a whole middle leaf between two 2048-byte leaves | Merge at 2048. Both surviving halves retain their old causes. |
| Left pivot over A, B, C with B and C equal length but different bytes | Accept ordered A, B, C. Reject A, C, B even with equal LF counts. |
| Split inside the two bytes of é | Reject the invalid boundary. |
| Replay a valid merge twice | Reject the unexpected second ordinal. |
| Replace a range by itself | No semantic or structural record. |

## Risks

Recording transient steps costs budget. Refuse an oversized proposal intact.

## Follow-On Debt

[#245](https://github.com/flyingrobots/jim/issues/245) owns enforcement.

## Retrospective

[Draft #839](https://github.com/flyingrobots/jim/pull/839) resolves the
threshold conflict. The examples exercise the decision on
paper only. The 4096-byte cap, left insertion affinity and parent-first,
left-to-right split order were approved on 2026-12-26. Runtime proof remains
open in #245.
