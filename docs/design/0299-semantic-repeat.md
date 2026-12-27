---
title: "DX-0299 - Repeat an admitted change"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/299"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0299 - Repeat an admitted change

## Linked Issue

[Jim #299](https://github.com/flyingrobots/jim/issues/299)

## Decision Summary

Retain the last successful operator in the committed observer state.
A dot asks Jim to resolve that operator against a fresh reading at cursor zero.

## Sponsored Human

A writer wants to delete the next character without retyping the command.

## Sponsored Agent

A reviewer needs the source attempt and the outcome of the new change.

## Hill

Delete the first byte of `abc`, reopen the session and press dot. The
register holds `b`, the projection reads `c` and the source receipt survives.

## Current Truth

[Jim.edict](https://github.com/flyingrobots/jim/blob/8c975f0ec21dadded5f53abf1529c750da11c6e2/edict/jim/src/Jim.edict#L119)
chooses deletion and case toggle. Dot receives a key obstruction.
[Settlement](https://github.com/flyingrobots/jim/blob/8c975f0ec21dadded5f53abf1529c750da11c6e2/edict/jim/src/Jim.edict#L163)
already writes the register, span and attempt together.

## Problem

Reusing the last replacement byte would toggle a letter to the same case.
Replaying a stored keystroke would bind behavior to later keyboard mappings.

## Scope

The two admitted changes operate on one ASCII character under the cursor,
with count one, character shape and the unnamed register. Deletion inserts
nothing. Toggle derives one byte from the current letter.

## Non-Goals

No new motions, text objects, arbitrary insertion, macro playback or counts.

## User Experience / Product Shape

### User Journey

Press `x` or `~`, then `.` as often as the current target permits.

### Wide UI Mockup

The existing projection shows the resulting text and displaced byte.

### Narrow UI Mockup

The same projection fits the existing narrow terminal.

### Accessibility Considerations

Failure is a typed obstruction. No color or animation conveys success.

## Runtime / API Contract

The process delivers one physical event. Jim checks the canonical head
and retained intent before the child operation. Only settlement records
a new source. Duplicate delivery returns the existing receipt.

## Lower Modes

The line protocol and terminal send the same events.

## Data / State Model

A closed tag encodes each complete operator policy. Source head and
attempt identify the original admission. Keep the physical key and
modifiers for inspection. Only the tag chooses repeat behavior.
The immutable state bytes travel through the host boundary as opaque data.
Jim checks any copied bytes against its state fact. A repeat preserves
the original record across consecutive dots.

## Accessibility Posture

The receipt and obstruction remain machine readable.

## Localization / Directionality Posture

The current resolver addresses logical bytes independently of layout.

## Agent Inspectability / Explainability Posture

Each repeated outcome exposes the original attempt, source head and
receipt alongside its own reading and terminal identity.

## Linked Invariants

[Direct-file settlement](../jim-component-ownership.md#direct-file-settlement)
keeps command choice in Jim and publication in Echo.

## Design Alternatives Considered

### Option A: Cache the last change in the client

Restart loses the program and an obstructed key could replace it.

### Option B: Commit a repeat intent

The observer can preserve the original source while deriving a fresh edit.

## Decision

Use option B. Refuse unavailable intent and targets outside the admitted shape.

## Implementation Slices

- [x] Exercise repeat, refusal and recovery on the existing host.
- [x] Commit the closed intent and verify compiled packages.
- [x] Verify source links and document the release boundary.

## Tests To Write First

Send dot before any change, after a failed key and after a restart.
Check ASCII case reversal, deletion through the last byte and stale delivery.

## Acceptance Criteria

Each new receipt identifies the original intent. Reopening restores the
same repeatability. An invalid target publishes no new evidence.

## Validation Plan

Run the production process and terminal, verify the compiler fixtures,
check ownership, and run the native and Node suites.

## Playback / Witness

Compare the original attempt and receipt with successive projections.

## Risks

Changing the admitted programs changes release identity. Old logs require
their original release.

## Follow-On Debt

[Explanation](https://github.com/flyingrobots/jim/issues/136) and
[macro sequencing](https://github.com/flyingrobots/jim/issues/187) remain separate.

## Retrospective

Both deletion and toggle returned `key-obstructed` on dot before the change.
The [process witness](https://github.com/flyingrobots/jim/blob/7c75b7f9eabf597f1304b442081c9f7fe094436f/spec/jim-echo-process.spec.mjs)
now resolves a fresh target, rejects a stale basis, preserves the source
across duplicate delivery and refuses to split a non-ASCII character.
The [terminal test](https://github.com/flyingrobots/jim/blob/7c75b7f9eabf597f1304b442081c9f7fe094436f/spec/jim-echo-terminal.spec.mjs)
restores a toggle after restart and verifies a later deletion establishes
a new source. The unchanged file is still the import.

All six pinned programs reproduced byte for byte. The wire decoder
refuses conflicting source identities. A two-binary check with the
case-toggle release confirmed refusal and byte-preserving recovery.
The retained program represents only the two admitted policies.
Introducing a motion, a count or another register requires a new policy.
