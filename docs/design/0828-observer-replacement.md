---
title: "DX-0828 - Replace the first ASCII letter through the observer"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/828"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0828 - Replace the first ASCII letter through the observer

## Linked Issue

[Jim #828](https://github.com/flyingrobots/jim/issues/828) supplies a
replacement for [range attribution](https://github.com/flyingrobots/jim/issues/784).

## Decision Summary

The normal-mode tilde key toggles the case of the first ASCII letter at
cursor zero. Jim decides the replacement from a bounded reading. Its
settlement records the edit span with the old and new heads so recovery
can explain which byte changed even when identical bytes survive.

## Sponsored Human

A terminal user wants to change a letter without losing the original byte
or writing the source file.

## Sponsored Agent

A caller needs committed edit coordinates and receipt identity to
distinguish an inserted byte from an equal pre-existing byte.

## Hill

Open `aA`, press `~` and see `AA`. Reopen the unchanged source to recover
the two bytes, the old letter in the register and the same receipt.

## Current Truth

[The decision](https://github.com/flyingrobots/jim/blob/a6644634c4cde741c91d28705c32a9ca76cb53ba/edict/jim/src/Jim.edict#L114)
accepts only unmodified `x`.
[The projection](https://github.com/flyingrobots/jim/blob/a6644634c4cde741c91d28705c32a9ca76cb53ba/native/jedit-echo-host/src/jim.rs#L202)
checks the terminal observation before returning a receipt.

## Problem

Deletion leaves no inserted byte. Searching for equal text after an edit
cannot recover its origin.

## Scope

One physical event, one replacement, one checked projection and cold replay.
Keep the existing deletion and conflict resolver.

## Non-Goals

No cursor motion, general replacement input, range query, new UI, save,
workspace, migration or second path to command execution.

## User Experience / Product Shape

### User Journey

Use a fresh local realm. Open a short UTF-8 file with the direct-file
launcher. Press `~`, wait for the projection and exit with Ctrl-C.

### Wide UI Mockup

Illustrative first line and status after replacing the first byte of `aA`.

```text
AA
normal  cursor 0  register a  pending   ^C quit
```

### Narrow UI Mockup

Illustrative view clipped to 16 columns.

```text
AA
normal  cursor 0
```

### Accessibility Considerations

Text and the register identify the change without relying on color.

## Runtime / API Contract

The event contains physical key, modifiers and composition state. Accept
the literal tilde and the corresponding shifted key representation. Keep
command choice, byte bounds and output inside Jim.edict. For a replacement,
bind the prior head, start, exclusive old and new ends, and resulting head
to the verified observation returned with the Echo receipt.

## Lower Modes

Obstruct a stale basis, empty reading, non-letter or multibyte first
character, composition or unsupported modifiers. Preserve the last committed
projection. Refuse a realm created under an incompatible release.

## Data / State Model

Retain the old byte in the register. Store one-byte coordinates in the
settled state alongside the prior reading, resulting head and attempt.
Decode them only after checking the state against the graph. Genesis has
no edit. Existing WALs require the matching earlier release.

## Accessibility Posture

The existing plain terminal and machine-readable reply remain available.

## Localization / Directionality Posture

Only ASCII letter case changes. Preserve all suffix bytes including UTF-8.

## Agent Inspectability / Explainability Posture

Compare replayed projections and receipt identities. Different text
positions remain distinct even if their bytes compare equal.

## Linked Invariants

[Direct file settlement](../jim-component-ownership.md#direct-file-settlement)
and [direct-file protocol isolation](0298-observer-cutover.md) govern the change.

## Design Alternatives Considered

### Option A: Accept a range from the caller

This lets a transport choose an edit and breaks command ownership.

### Option B: Choose the span from the verified reading

This preserves a physical input boundary and keeps the witness small.

## Decision

Use option B. The case toggle preserves byte length.

## Implementation Slices

- [x] Prove the event and recovery with the real process, then update the
  verified programs, projection boundary, release pins and user guidance.

## Tests To Write First

Drive the process with `aA` and `~`, then replay, duplicate, stale and
invalid boundary events. Require the same committed evidence on refusal.

## Acceptance Criteria

The two equal letters survive restart with distinct edit coordinates.
No stale event or partial UTF-8 edit changes the committed evidence.

## Validation Plan

Check the compiled packages against the pinned verifier, run native and
process tests, validate the terminal decoder and check the release pins.

## Playback / Witness

Compare the real process's first successful reply to a fresh open on the
same unchanged source and realm. Compare the receipt and observation too.

## Risks

Changing the observer changes the release identity. Warn users before
opening an older realm. Keep the original realm intact on failure.

## Follow-On Debt

[Jim #784](https://github.com/flyingrobots/jim/issues/784) owns the query.

## Retrospective

[Jim.edict](https://github.com/flyingrobots/jim/blob/82b47b3550f4881168982313329aacef0b86b074/edict/jim/src/Jim.edict)
now decides both the literal tilde and Shift with the grave key. It retains
separate exclusive ends so deletion and replacement have different spans.
The static projection bound grew by one byte because a slice keeps its
input bound. The checked result still fits one 4096-byte leaf. All six
programs matched a fresh build with the pinned compiler.

The [process test](https://github.com/flyingrobots/jim/blob/82b47b3550f4881168982313329aacef0b86b074/spec/jim-echo-process.spec.mjs)
first received a key obstruction. It now recovers two equal substrings
after restart, including the span, register and original receipt. Duplicate,
stale and partial UTF-8 events leave committed evidence unchanged.
The [terminal test](https://github.com/flyingrobots/jim/blob/82b47b3550f4881168982313329aacef0b86b074/spec/jim-echo-terminal.spec.mjs)
also confirmed the original file stays unchanged.

The [two-binary check](https://github.com/flyingrobots/jim/blob/82b47b3550f4881168982313329aacef0b86b074/edict/jim/check-upgrade.mts)
confirmed that the new release refuses the previous log without changing
its bytes. The earlier host then recovered the same receipt. There is no
migration. [Jim #784](https://github.com/flyingrobots/jim/issues/784) still
needs to trace these spans across receipts to answer a range query.
