---
title: "DL-0640 - Text authority across restart"
legend: DL
lane: design
issue: "https://github.com/flyingrobots/jim/issues/640"
status: active
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DL-0640 - Text authority across restart

## Linked Issue

https://github.com/flyingrobots/jim/issues/640

## Decision Summary

Prove recovery with an edit-sensitive graph digest. Guard persistent product
state and exercise refusal at the terminal.

## Sponsored Human

An editor user needs the same bytes after restarting Jim.

## Sponsored Agent

A maintainer needs a failing check for a second document store.

## Hill

Reopen from the WAL alone and read the selected UTF-8 bytes at the edited head.

## Current Truth

[product_tick.rs](https://github.com/flyingrobots/jim/blob/b021bd1bf4be53980fc584769f22e589060397bb/native/jedit-echo-host/tests/product_tick.rs#L64)
checks text after reopening. The [stale retry test](https://github.com/flyingrobots/jim/blob/b021bd1bf4be53980fc584769f22e589060397bb/native/jedit-echo-host/src/host/tests.rs#L92)
checks graph identity within one host lifetime.

## Problem

Matching visible bytes can hide different graph facts.

## Scope

Native host and terminal workspace state.

## Non-Goals

Browser stand-in, new persistence and protocol changes.

## User Experience / Product Shape

A refused change preserves Normal mode and the admitted projection.

## Runtime / API Contract

Use Open, Replace and bounded Observe. Keep the full graph hash in tests.

## Lower Modes

Refusal cannot advance the projection.

## Data / State Model

The WAL recovers Echo graph facts. Terminal projections derive from observations.

## Accessibility Posture

No new controls.

## Localization / Directionality Posture

Exercise byte offsets around multibyte text.

## Agent Inspectability / Explainability Posture

Diagnose a divergent digest separately from a divergent byte range.

## Linked Invariants

[Component ownership](../jim-component-ownership.md) assigns text authority to Echo.

## Design Alternatives Considered

The reachable root misses detached rope facts.

## Decision

Compare canonical graph hashes across restart and require a positive edit control.

## Implementation Slices

- [ ] W4 bounded recovery witness
- [ ] W9 product state gate

## Tests To Write First

Substitute an earlier graph for the edited one. Add independent mutable state
to each protected surface and require rejection.

## Acceptance Criteria

Match reference bytes and graph digest. Pass the intrinsic scan, Vim refusal
spec and state gate.

## Validation Plan

Run native host tests and workspace specs including mutation controls.

## Playback / Witness

Replace a UTF-8 range, drop the host and observe again using the edited head.

## Risks

Structural gates cover the declared surfaces. Behavioral witnesses cover the
exercised routes.

## Follow-On Debt

None identified.

## Retrospective

Pending verification.
