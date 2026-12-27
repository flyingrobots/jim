---
title: "WF-0189 - Inspect a debug trace"
legend: "WF"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/189"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-27"
updated: "2026-12-27"
---

# WF-0189 - Inspect a debug trace

## Linked Issue

[Jim #189](https://github.com/flyingrobots/jim/issues/189)

## Decision Summary

Capture one Jim projection alongside each host check. Expose inspection only.

## Sponsored Human

An editor revisiting a failed check after changing the source.

## Sponsored Agent

A client distinguishing the last Jim edit from host execution.

## Hill

Inspect the original stdin and jump to a surviving diagnostic.

## Current Truth

[Host diagnostics](0188-diagnostics.md) retain hashes and anchors but discard stdin.

## Problem

A process transcript cannot establish deterministic execution.

## Scope

Caller-owned native trace history for explicit host checks.

## Non-Goals

No persistence, new process runner or replay engine.

## User Experience / Product Shape

### User Journey

Capture a check, inspect its input and exit, then select a report.

### Wide UI Mockup

Native API only. Clients can place input beside the transcript.

### Narrow UI Mockup

Clients can inspect one entry at a time.

### Accessibility Considerations

Expose typed facts and ordered reports independently of color.

## Runtime / API Contract

TraceBuffer captures a HostCheck against one Session projection. Entries expose
the input, transcript and replay level. Each diagnostic retains its jump method.

## Lower Modes

Inspection shows recorded facts. Deterministic rerun requires reproducible
execution. Adapter replay requires recorded interactions. Runtime time travel
requires restorable execution states. No host result grants those capabilities.

## Data / State Model

Keep entries in capture order. The basis identifies the source. Optional Echo
evidence describes the preceding Jim transition, including its prior reading.

## Accessibility Posture

Clients can enumerate every entry.

## Localization / Directionality Posture

Keep exact bytes and logical source intervals.

## Agent Inspectability / Explainability Posture

An obstruction preserves requested input without claiming delivery.

## Linked Invariants

Follow [component ownership](../jim-component-ownership.md) and #188 anchor refusals.

## Design Alternatives Considered

### Option A: Reconstruct input later

Later edits can change the bytes.

### Option B: Retain the projection

The caller controls the lifetime of the original source.

## Decision

Reuse the host adapter with the exact projection retained by the trace.

## Implementation Slices

- [x] Capture, inspect and navigate host checks.

## Tests To Write First

Check failed exit, post-edit jumps, genesis, obstruction and Echo provenance.

## Acceptance Criteria

Inspect command, cwd, environment digest, input, streams, hashes, outcome,
anchors and replay level. Verify source citations never promote host replay.

## Validation Plan

Run native trace and diagnostic tests, formatting and Clippy.

## Playback / Witness

From `native/jedit-echo-host`, run `cargo test --locked --test jim_trace`.

## Risks

Entries retain potentially private source and output. Drop the buffer after use.

## Follow-On Debt

None identified.

## Retrospective

The witness retained exit 7 and the original UTF-8 input. After one edit,
the first report returned Swallowed and the second moved to byte zero.
After two edits the original anchor returned MissingHistory. A committed
source receipt changed neither the successful nor obstructed host replay level.
