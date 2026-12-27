---
title: "DX-0187 - Replay a semantic macro"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/187"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-27"
---

# DX-0187 - Replay a semantic macro

## Linked Issue

[Jim #187](https://github.com/flyingrobots/jim/issues/187)

## Decision Summary

Record admitted changes in Jim. Replay each entry against a fresh reading
and report exactly where the first refusal stopped the script.

## Sponsored Human

A writer wants to remove a prefix and toggle the next letter repeatedly.

## Sponsored Agent

A reviewer needs to distinguish completed changes from a refused entry
after a restart.

## Hill

Illustrative case with a two-entry recording. Delete the first byte of
`ab1`, then toggle the new first letter. The text reads `B1`. Reopen and
replay. Deleting `B` succeeds. Toggling `1` fails. The report identifies
one committed deletion and a refusal at the second entry.

## Current Truth

[Jim's decision](../../edict/jim/src/Jim.edict) chooses deletion, case
toggle or [dot-repeat](0299-semantic-repeat.md). Its settled state
retains a repeat policy and two semantic entries in register a. The [package verifier](../../edict/jim/build.mts)
checks the compiled bytes of each observer stage.

## Problem

The last change alone loses the preceding deletion. Storing replacement
bytes would also change the next letter to the recorded letter.

## Scope

Use the admitted single-character policies at cursor zero. A recorded dot
contributes its resolved operation. Neither policy needs raw input.

## Non-Goals

Insertion, arbitrary key fallback, nested playback and multi-site preview
are outside the direct-file command set.

## User Experience / Product Shape

### User Journey

Record two changes in a named register. Invoke the script from that
register and inspect the resulting text and progress.

### Wide UI Mockup

The existing terminal shows the resulting buffer. No new pane is planned.

### Narrow UI Mockup

At 40 columns the terminal shows the counts on one line and the stop on
a separate line, for example `stopped at entry 2 not-ascii-letter`.

### Accessibility Considerations

Keyboard commands and structured outcomes convey the whole operation.

## Runtime / API Contract

Jim selects each policy from committed script state. For each entry,
request a current TextWindow and submit the Jim-owned change through
the existing lawpack. Only a settled change advances the replay cursor.
The first typed obstruction ends playback. Preserve the committed prefix.

## Lower Modes

The line protocol carries the same canonical events. TypeScript transports
events and displays results without choosing operations or advancing Jim.

## Data / State Model

Bind register, format version, source context and ordered entries to a
recording identity. Each entry names its admitted policy and source
attempt. Reconstruct progress from checked state and Echo terminals.
Reject a transported record that disagrees with its retained evidence.
Duplicate delivery must leave the applied count unchanged.

## Accessibility Posture

The report exposes progress and refusal independently of terminal styling.

## Localization / Directionality Posture

The terminal shows applied count, blocked entry and refusal code in settlement order.

## Agent Inspectability / Explainability Posture

Expose the script identity, applied count, ordered state transitions,
receipt IDs, final reading ID and posture, and any obstructed entry
with its typed reason.

## Linked Invariants

Preserve [direct file settlement](../jim-component-ownership.md#direct-file-settlement).
Echo authenticates outcomes. Jim alone decides what a step means.

## Design Alternatives Considered

### Option A — Store keys

A compact recording would depend on later keyboard mappings.

### Option B — Store settled policies

Policies retain the writer's action across changing text. Each step costs
a fresh reading and needs its own evidence.

## Decision

Use settled policies so that the next toggle operates on the current letter.

## Implementation Slices

- [x] Test whether Jim can retain an obstruction across restart on pinned Echo.
- [x] Record admitted policies and recover the script after restart.
- [x] Replay against current readings and expose the first obstruction.

## Tests To Write First

- [x] Record deletion and toggle, reopen and replay on different letters.
- [x] Exercise the hill through the native protocol and verify the receipt chain.
- [x] Reject mismatched evidence and verify duplicate replay delivery.

## Acceptance Criteria

- [x] Jim records, authenticates and executes the script across restart.
- [x] The report matches each settled step and the first refused entry.
- [x] The terminal and protocol preserve Jim's authority.
- [x] Regenerated packages, ownership documentation and changelog agree.

## Validation Plan

From the Jim root, set `EDICT_REPO` and `ECHO_REPO` to the absolute paths of
the compiler and Echo checkouts pinned in `edict/replace-range/edict.toolchain-lock.json`.
Install Rust 1.96.0 with rustup. Put the rustup Cargo proxy first on `PATH`
and check that `cargo +1.96.0 --version` succeeds.

```bash
export EDICT_REPO=/path/to/compiler
export ECHO_REPO=/path/to/echo
export RUST_TOOLCHAIN=1.96.0
node --experimental-strip-types edict/jim/verify.mts
npm run check
```

## Playback / Witness

Compare the hill with `abc`. Recording yields `Bc`. Replay should leave
`C` with two distinct successful receipts. Reopen and compare the report.

## Risks

A process may stop between entries. Bind each transition to the script
and position so reopening can distinguish an admitted prefix from an
unstarted replay.

## Follow-On Debt

No separate work proposed.

## Retrospective

The production toggle on `1` returns `key-obstructed` before settlement.
The [test release](../../native/jedit-echo-host/src/jim/release/obstruction.rs)
uses the production request and TextWindow with three
[Jim proof stages](../../edict/jim/src/Obstruction.edict). Jim returns a
successful observation containing the attempt, head, support and reason.
Echo retains the digest. Reopening verifies the same terminal against the
expected report and leaves the projection unchanged.

The production sequence now admits both results. Edict checks the
current basis and window, then guards the ReplaceRange writes. A
refusal returns the attempted sequence and a reason bound to the
attempt. Echo retains its observation without changing the state or
text. The host verifies one of two closed observations on recovery,
`no-ascii-byte` or `not-ascii-letter`.

The first two recorded changes form a pair. Ctrl-D records deletion,
Ctrl-T records toggle and Ctrl-R records the resolved repeat. The next
recording starts a new pair. The @ event runs the pair at byte zero.
The first receipt survives interruption. Redelivering the initiating
event then completes only the remaining entry. A complete or blocked
pair returns the same receipts on redelivery.

The [native tests](../../native/jedit-echo-host/src/jim/release/obstruction.rs)
exercise successful replay, interruption, resolved repeat and empty text.
The [line protocol](../../spec/jim-echo-process.spec.mjs) exercises the
blocked second entry. The [terminal](../../spec/jim-echo-terminal.spec.mjs)
reopens the source and plays the pair without exporting it. These checks
cover a single two-entry register. No raw event fallback is needed.
