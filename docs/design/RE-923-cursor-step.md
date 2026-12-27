---
title: "RE-923 - One verified cursor step"
legend: "RE"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/923"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-27"
updated: "2026-12-27"
---

# RE-923 - One verified cursor step

## Linked Issue

[Jim #923](https://github.com/flyingrobots/jim/issues/923)

## Decision Summary

Jim can advance its command sequence once while retaining the genesis text
head. Echo authenticates the resulting Jim state change.

## Sponsored Human

A terminal editor can step from the first letter of `ab` to the second.

## Sponsored Agent

A client can distinguish a committed motion from an edit or refusal on reopen.

## Hill

One physical `l` yields a durable cursor at byte one.

## Current Truth

At the start of this cycle Jim rejected this key and required a home cursor.

## Problem

The text revision alone cannot distinguish the two readings.

## Scope

One unmodified, non-composing right step from genesis on one leaf whose
first two bytes are ASCII.

## Non-Goals

Branch reads (#921), subsequent commands and cross-leaf motion (#920).

## User Experience / Product Shape

### User Journey

Read `ab`, press `l`, reopen and read the same bytes at cursor one.

### Wide UI Mockup

The existing projection carries the cursor. No layout changes.

### Narrow UI Mockup

The same projection applies at every width.

### Accessibility Considerations

Expose the byte offset independently of visual highlighting.

## Runtime / API Contract

Session admits the physical key through Echo. The verified operation checks
the basis and leaf, suppresses text writes and replaces only Jim state.

## Lower Modes

Refuse unsupported shapes before commitment. Never simulate success locally.

## Data / State Model

Reserve cursor one with an idle pending byte, unchanged genesis head and
support, matching prior references and the committed attempt. Decode only
that exact motion shape as command one with no register, repeat or edit.
Retain genesis and edit encodings. Bind the fresh basis to committed state.

## Accessibility Posture

Clients can query position without relying on colour.

## Localization / Directionality Posture

The step follows ASCII byte order. No bidirectional layout policy changes.

## Agent Inspectability / Explainability Posture

Compare terminal receipt, realm position and projected basis across retry.

## Linked Invariants

[Component ownership](../jim-component-ownership.md) assigns intent to Jim
and atomic settlement to Echo. Keep all existing grants.

## Design Alternatives Considered

### Option A: Replace the text with identical bytes

This would invent an edit and change canonical identity.

### Option B: Commit only Jim state

The text graph retains its identity while Echo records the command.

## Decision

Choose B. Reject inconsistent state during recovery. Existing edit receipts
keep their evidence requirements.

## Implementation Slices

- [x] Prove and settle the single step through the verified package and host.
- [x] Verify recovery, retries, stale input and existing edit behaviour.

## Tests To Write First

Exercise Session::key after a window read. Compare cursor, text, head,
sequence, basis and evidence. Repeat after restart and try a stale basis.

## Acceptance Criteria

Only the first delivery advances the realm. Redelivery returns the same
authenticated result, and stale input leaves the projection unchanged.

## Validation Plan

Run the native Jim suites, rebuild pinned packages and run quality checks.

## Playback / Witness

Compare the initial reading of `ab` with sequence one after `l` and reopen.

## Risks

A permissive decoder could accept missing edit evidence. Check every field
that distinguishes the motion from a malformed edit.

## Follow-On Debt

Track branch support in #921 and subsequent operations in #920.

## Retrospective

The window succeeded before the change, but the physical key returned
`key-obstructed`. The [host witness](../../native/jedit-echo-host/tests/jim_motion.rs)
now recovers cursor one with the same text head. The
[realm test](../../native/jedit-echo-host/src/jim/tests.rs) checks terminal
identity and position across restart, redelivery and stale input.

The changed decision, apply and settlement packages retain their key
declarations and authority profile. Their new identities require the
matching host. Reopen old realms with the original release. No migration
runs on open. The command catalog exposes `move-right` with a motion receipt.
The [ownership contract](../jim-component-ownership.md) records the
settlement boundary.
