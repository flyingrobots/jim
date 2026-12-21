---
title: "DX-0168 - Compare portable text decisions"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/763"
status: "complete"
owners: ["@flyingrobots"]
created: "2026-12-20"
updated: "2026-12-20"
---

# DX-0168 - Compare portable text decisions

## Linked Issue

[Jim #763](https://github.com/flyingrobots/jim/issues/763) supplies comparison evidence for [#760](https://github.com/flyingrobots/jim/issues/760).

## Decision Summary

Freeze a synthetic corpus and independent answers before invoking either target. Compare visible facts, identity relationships and locally charged costs on each trace.

## Sponsored Human

An editor reviewer needs to distinguish the wrong refusal from a correct result with unchanged text.

## Sponsored Agent

A runtime author needs the shortest failing prefix to reproduce a defect without access to hidden application history.

## Hill

Catch two adapters returning the same wrong answer.

## Current Truth

The Echo rope fixtures exercise one target. They cannot establish portable semantics or delegate authority.

## Problem

After the writer replaces world with Jim, an old range ends beyond the new buffer. A range-only implementation can accidentally look correct.

## Scope

Compare explicit invocations, receipts, coverage and cold-replay results. Keep raw evidence in the local trial directory. Report support and omissions separately.

## Non-Goals

No deployment, live data, change to grants or inferred proof of a compiler lowering.

## User Experience / Product Shape

### User Journey

Run checks on a captured trace, inspect the first disagreement and supply the shortest input prefix to the target again.

### Wide UI Mockup

The command emits machine-readable output.

### Narrow UI Mockup

The same records can be filtered by case.

### Accessibility Considerations

Plain text labels preserve the result without color.

## Runtime / API Contract

Test drivers exchange one bounded JSON request and response on standard IO. Keep expected answers outside target input. Reject unexpected public fields.

## Lower Modes

A missing capability remains open. Never substitute another provider.

## Data / State Model

Each scenario starts in a fresh scope. Map opaque identities per kind and origin within that scenario. Evidence positions and text revisions advance independently.

## Accessibility Posture

Expose mismatch paths as text.

## Localization / Directionality Posture

Compare bytes without normalization. Include UTF-8 and decomposed input.

## Agent Inspectability / Explainability Posture

Retain the fixture and lock identities, per-target evidence, budgets and omitted cases.

## Linked Invariants

[RFC 0002 §11](https://github.com/flyingrobots/jim/pull/762) defines the trial. Treat the answer sheet as an independent oracle.

## Design Alternatives Considered

### Option A: Compare text alone

Both providers can omit the revision guard and agree on the wrong refusal.

### Option B: Compare each step with an independent answer

Mapping IDs at the originating step preserves distinctions without requiring equal physical IDs.

## Decision

Choose B and fail closed on missing evidence.

## Implementation Slices

- [x] Freeze synthetic schedules and expected answers.
- [x] Exercise negative controls before implementing comparison.
- [x] Compare and report real target results.

## Tests To Write First

Collapse two revisions, leak a cursor, duplicate an effect and substitute the same wrong refusal in both traces.

## Acceptance Criteria

Each control fails at its first divergence. A partial target cannot earn a complete verdict.

## Validation Plan

Run Node tests and repeat the bounded corpus against available real drivers. Keep every unexercised probe explicit.

## Playback / Witness

Report the shortest failing prefix with a command that reproduces the comparison.

## Risks

The targets can share a broken lawpack. A hand-authored answer sheet must predate target output.

## Follow-On Debt

[Jim #764](https://github.com/flyingrobots/jim/issues/764) and [Jim #765](https://github.com/flyingrobots/jim/issues/765) supply the Echo and compiler evidence.

## Retrospective

[The trial report](../../contracts/jedit/portability-trial/README.md) records the two fixture corrections, the pinned run and the offline replay. The original 18 harness tests passed on Node 22 and 26. All 21 tests passed on Node 26 after adding the diagnostic and lock checks. The journal matched 292 steps. Echo declined 41 required schedules at selection. The portability claim remains open.
