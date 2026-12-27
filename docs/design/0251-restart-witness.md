---
title: "DX-0251 - Prove recovery across a process boundary"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/251"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0251 - Prove recovery across a process boundary

## Linked Issue

[Jim #251](https://github.com/flyingrobots/jim/issues/251)

## Decision Summary

Run a native writer in a child process. Recover through the public document
boundary in another process. Compare acknowledged projections and retained
edit evidence, with and without export.

## Sponsored Human

A writer needs a committed change to survive an involuntary exit even
when the document has never had a file.

## Sponsored Agent

A client needs to distinguish the latest acknowledged edit from the last
export and explain the change after restart.

## Hill

Save a change to a fresh path. Edit again. Kill the writer after the
second reply. Reopen to the latest head with the earlier checkpoint and
the original exported bytes.

## Current Truth

[The observer](0301-jim-active-observer.md) returns a projection after Echo
settles the event. [Range provenance](0784-range-provenance.md) explains
the latest edit at an authenticated basis. The [native document](0836-native-export.md) keeps the import separate
from a checked export of the saved head.

## Problem

A successful Save alone cannot show that work survives without Save.
Reusing an exported file as the seed could conceal lost edits.

## Scope

One short UTF-8 input. One fresh export target. A never-exported buffer.
Normal exit, forced process death after a reply and interrupted delivery
before a reply.

## Non-Goals

No recovery UI, terminal syntax, delivery retry, injected storage fault,
power-loss guarantee or legacy workspace.

## User Experience / Product Shape

### User Journey

Open, toggle the first letter, export, stop and reopen. Explain byte zero.
Repeat without a new export and with a buffer that never had a host file.

### Wide UI Mockup

No UI changes. The witness compares structured values.

### Narrow UI Mockup

The same assertions run without terminal rendering.

### Accessibility Considerations

A mismatch identifies the failed observation without requiring color.

## Runtime / API Contract

The durable acknowledgment is a successful projection with terminal
evidence returned by the document key call after Echo settles and
publishes the realm record. A prepared action alone gives no such
guarantee. The writer flushes the acknowledged projection to a pipe and
waits. The parent can then terminate it before normal shutdown.

Before acknowledgment, the caller cannot assume success. An interrupted
attempt must reopen at an intact prior or committed state with corresponding
evidence. The witness does not infer when storage became permanent from
the order of process messages.

## Lower Modes

Read back the saved checkpoint only through the document API. A buffer
without an export has no saved checkpoint. Recovery receives no snapshot
fixture, source text, exported bytes or expected receipt as input.

## Data / State Model

The test owns temporary directories and comparison values. Echo owns
settlement and replay. Jim owns the interpretation of admitted rope state.
An exported file materializes one head and may lag later edits.

## Accessibility Posture

The test emits a normal named test failure on a mismatch.

## Localization / Directionality Posture

Preserve an untouched multibyte suffix byte for byte.

## Agent Inspectability / Explainability Posture

Use the native equivalent of `:why` through
`Session::explain_range`. Check exact edit coverage, both heads,
the current basis and the recorded evidence including its receipt.

## Linked Invariants

The [component ownership rules](../jim-component-ownership.md) assign
replay to Echo. This test refines the observer evidence without changing
execution or file authority. It depends on #836 and supersedes no rule.

## Design Alternatives Considered

### Option A — Drop and reopen a session

Fast, but destructor cleanup can hide a missing persistence boundary.

### Option B — Use a bounded process protocol

Explicit acknowledgment and process termination make the interruption
observable. A deadline and child cleanup contain stalled writers.

## Decision

Use the process protocol and real stores for both normal and forced exits.

## Implementation Slices

- [x] Verify restart and authenticated explanations for exported, later
      unexported and never-file-backed work, including interrupted delivery.

## Tests To Write First

- [x] Recover the same projection and checkpoint after normal process exit.
- [x] Kill a writer after an acknowledgment with and without an earlier export.
- [x] Interrupt before a reply and accept only coherent recovery.

## Acceptance Criteria

The same head, content, receipt and saved checkpoint survive acknowledged
restart. Later edits leave exported bytes intact. Never-exported work
recovers from retained storage. No test seeds recovery with a fixture.

## Validation Plan

Run the bounded native integration test with a private target and scratch
space. Check formatting, the affected native test target and doc links.
Existing native CI discovers integration tests via Cargo.

## Playback / Witness

`cargo test --locked --manifest-path native/jedit-echo-host/Cargo.toml --test jim_restart`

## Risks

A reply can be lost after publication. A pre-reply interruption therefore
permits either whole state. Process termination never simulates a loss
of hardware power.

## Follow-On Debt

[Recovery UI](https://github.com/flyingrobots/jim/issues/161) and
[delivery idempotence](https://github.com/flyingrobots/jim/issues/86)
remain separate issues.

## Retrospective

[PR #834](https://github.com/flyingrobots/jim/pull/834) implements the
[restart cases](../../native/jedit-echo-host/tests/jim_restart.rs).
The child reuses the integration test executable with a private working
directory. A pipe transfers comparisons and controls when the parent can
stop the writer. No alternate production executable is needed.

The second toggle deliberately restores the original UTF-8 text. Its
sequence, head, register, edit receipt and authenticated explanation
distinguish replay from reimport. The exported bytes still match the
first edit's SHA-256 digest and saved checkpoint. A never-exported
buffer survives termination with no checkpoint. The interrupted request
case checks only for a complete state and never infers acknowledgment.

The scope remains one committed edit for range explanations. These
process tests do not establish a hardware power-loss guarantee. No new
implementation work remains for this witness.
