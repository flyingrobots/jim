---
title: "DX-0086 - Redeliver a key after writer termination"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/86"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0086 - Redeliver a key after writer termination

## Linked Issue

[Jim #86](https://github.com/flyingrobots/jim/issues/86)

## Decision Summary

Extend the [restart witness](0251-restart-witness.md) through redelivery
at the native document boundary. Keep the existing Echo admission policy.

## Sponsored Human

A writer who loses the reply to a case toggle can retry without undoing it.

## Sponsored Agent

A client can compare the returned receipt with the recovered edit.

## Hill

Toggle, export, toggle again and lose the writer. Retry the second request.
The first export remains saved and the second edit remains dirty.

## Current Truth

[Session tests](../../native/jedit-echo-host/tests/jim_observer.rs) retry
after orderly close. The restart witness checks the recovered projection.

## Problem

Neither check retries after abrupt termination at a saved boundary.

## Scope

Use one supported editing command per batch and the original request basis.

## Non-Goals

No macro batching, recovery UI, new log or change to admission.

## User Experience / Product Shape

### User Journey

Restart with the document directory and resend the outstanding request.

### Wide UI Mockup

No rendered surface changes.

### Narrow UI Mockup

The same native call applies at either width.

### Accessibility Considerations

The test observes structured state independently of presentation.

## Runtime / API Contract

An exact latest retry returns the recorded projection. An older attempt
or changed key at the same sequence fails with a stale basis.

## Lower Modes

Run against the native host and its pinned Echo dependency.

## Data / State Model

Compare sequence, head, receipt, text and checkpoint after a second reopen.

## Accessibility Posture

Existing keyboard behavior stays unchanged.

## Localization / Directionality Posture

Retain the multibyte suffix in the existing fixture.

## Agent Inspectability / Explainability Posture

Check range provenance against the recovered edit.

## Linked Invariants

[Attempt identity and terminal admission](../jim-component-ownership.md)
bind the key to its original basis and sequence.

## Design Alternatives Considered

### Option A — Replay on a fresh basis

This creates a new toggle and can reverse a committed edit.

### Option B — Retry the original attempt

Echo evidence distinguishes the duplicate from further input.

## Decision

Use option B and keep the child process pipe solely as a test oracle.

## Implementation Slices

- [x] Define the retry witness.
- [x] Exercise duplicate and stale deliveries across restarts.

## Tests To Write First

Calibrate the restart assertion by temporarily disabling latest-attempt
recognition. Run the same assertion against the unchanged runtime.

## Acceptance Criteria

A killed writer leaves two edits and one checkpoint. Redelivery preserves
the exact second receipt and the earlier exported bytes across reopen.

## Validation Plan

Run the native restart and observer suites and check Rust formatting.

## Playback / Witness

Run `cargo test --locked --manifest-path native/jedit-echo-host/Cargo.toml --test jim_restart`.

## Risks

The parent knows settlement occurred. This does not simulate power loss.

## Follow-On Debt

[Recovery UI](https://github.com/flyingrobots/jim/issues/161) remains separate.

## Retrospective

Disabling latest-attempt recognition made the exact retry fail with
`stale-basis`. With production code unchanged, the four restart cases
and ten observer tests passed. The second reopen preserved the projection,
range explanation, checkpoint and exported bytes. The implementation
changes only the [restart test](../../native/jedit-echo-host/tests/jim_restart.rs).
