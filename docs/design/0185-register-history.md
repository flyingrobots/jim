---
title: "WF-0185 - Inspect the source of a register entry"
legend: "WF"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/185"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# WF-0185 - Inspect the source of a register entry

## Linked Issue

[Jim #185](https://github.com/flyingrobots/jim/issues/185)

## Decision Summary

Give native clients a bounded register witness. Keep the current value
and several earlier entries together with the basis and command that
produced each. The caller retains the ring. A read-only yank carries no
edit receipt.

## Sponsored Human

An editor wants to recover the source of the first of two deletions.

## Sponsored Agent

An agent needs to distinguish the receipt for a repeated deletion from
the earlier command that supplied the repeat recipe.

## Hill

Delete a character, repeat, then inspect the earlier register value and
its original receipt. Cycle back to the newest entry without changing it.

## Current Truth

[Session::project at 3a1aa6e2](https://github.com/flyingrobots/jim/blob/3a1aa6e284ecd6246241c4497d5e0f25bff58171/native/jedit-echo-host/src/jim.rs#L263)
checks the terminal observation and projects one register. The next edit
replaces that value. The [existing process witness](https://github.com/flyingrobots/jim/blob/3a1aa6e284ecd6246241c4497d5e0f25bff58171/spec/jim-echo-process.spec.mjs#L227)
checks both receipts for dot. There is no register history API.

## Problem

A caller can inspect the latest register but loses its provenance on
the next write unless it invents a separate bookkeeping convention.

## Scope

Cover the unnamed register, bounded characterwise entries, source byte
ranges, digest, command identity, receipt posture and cycling. Exercise
real sessions and a current-basis yank.

## Non-Goals

No paste, historical material fetch, terminal command, observer release
change, new log or background collector.

## User Experience / Product Shape

The API returns structured data. Empty history has no current entry.
Rejected inputs add nothing. Callers can retry with the current basis.

### User Journey

Capture a write, describe the head, inspect older entries and wrap to the head.

### Wide UI Mockup

No rendered change.

### Narrow UI Mockup

No rendered change.

### Accessibility Considerations

The witness exposes text and evidence without screen scraping.

## Runtime / API Contract

A native client passes the current session to a register witness. The
witness consumes verified writes and can copy a nonempty current range
at UTF-8 boundaries. The unnamed head stays the newest entry during
inspection. Repeat attempts and refused commands cannot duplicate writes.

## Lower Modes

Run the native integration test without a terminal or network.

## Data / State Model

Retain up to eight entries, newest first. Each entry identifies its
source basis, range, shape, material digest, command and evidence.
Retention ends at eviction or when the caller drops the witness.
The witness cannot change the text or admit edits on its own.

## Accessibility Posture

All fields are available programmatically.

## Localization / Directionality Posture

Use byte offsets into the original UTF-8 sequence in logical order.

## Agent Inspectability / Explainability Posture

Compare each settled receipt to the corresponding session result.
A copy reports the observed basis and explicitly lacks a write receipt.

## Linked Invariants

[Component ownership](../jim-component-ownership.md) assigns register
semantics to Jim and settlement evidence to Echo.

## Design Alternatives Considered

### Option A: A second durable log

It would require a recovery policy for writes racing the realm.

### Option B: Caller-retained evidence

A bounded witness can expose a short history without another commit path.

## Decision

Choose option B. The session remains the source of verified observations.

## Implementation Slices

- [x] Capture committed edits and read-only yanks, inspect and cycle.

## Tests To Write First

Check two distinct receipts, dot, refusal, replay, change, Unicode copy,
wrong basis, wraparound, eviction and realm isolation.

## Acceptance Criteria

Every retained entry explains its source. Inspection preserves each
identity and leaves the newest entry in the unnamed slot.

## Validation Plan

Run the register and anchor session tests, native library tests, formatting
and strict Clippy with the pinned toolchain.

## Playback / Witness

Run `cargo test --locked --manifest-path native/jedit-echo-host/Cargo.toml --test jim_registers`.

## Risks

A read might be mistaken for a settled write. Model these as separate
evidence variants. Never infer prior register contents from current text.

## Follow-On Debt

[#139](https://github.com/flyingrobots/jim/issues/139) owns inspection
before and after paste. [#133](https://github.com/flyingrobots/jim/issues/133)
owns historical yank, including the destination receipt.

## Retrospective

The [session witness](https://github.com/flyingrobots/jim/blob/928d063a543c176d2daa449127851dfd9d415540/native/jedit-echo-host/tests/jim_registers.rs#L9)
initially failed to compile because Jim had no register history API.
With the [implementation](https://github.com/flyingrobots/jim/blob/928d063a543c176d2daa449127851dfd9d415540/native/jedit-echo-host/src/jim/registers.rs#L74),
deleting, repeating after reopen and changing case retain the displaced
letters `a`, `b` and `c` in that order. Cycling visits the newest first.

An isolated mutation that recorded every returned terminal displaced a
newer copy on retry. The retry witness caught the duplicate. Checking
for a fresh committed basis preserves the copy and the previous receipt.
A fresh witness can recover the latest settled entry only. Recovering
earlier entries still requires the caller to keep its history.
