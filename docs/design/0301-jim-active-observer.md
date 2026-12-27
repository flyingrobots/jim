---
title: "DX-0301 - One key through Jim"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/301"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0301 - One key through Jim

## Linked Issue

- https://github.com/flyingrobots/jim/issues/301

## Decision Summary

Direct file editing enters an active Jim observer. Deliver one physical
terminal key per event. Only the compiled application interprets it. Use
Echo's fenced realm for exclusive ownership, settlement and replay.

## Sponsored Human

A keyboard user wants to see exactly the committed edit after reopening a file.

## Sponsored Agent

A reviewer needs the release, reading, attempt, Tick and result correlated
without reconstructing screen contents.

## Hill

Open a short file, press x twice and reopen. The editor recovers two deletes
with the last removed byte in its register. Replaying an event cannot delete
a third byte.

## Current Truth

The [startup path](https://github.com/flyingrobots/jim/blob/f1d5f794ad052cee3775b478e822f73543f3ae26/src/main.ts#L6)
enters a workspace. The [host](https://github.com/flyingrobots/jim/blob/f1d5f794ad052cee3775b478e822f73543f3ae26/native/jedit-echo-host/src/authored.rs#L1)
admits individual authored edits. #820 qualified a runtime capable of
executing a sequence under one admission policy.

## Problem

Interpreting a command before admission leaves no single durable decision
covering the physical event, the reading and the new editor state.

## Scope

Direct file launch, one bounded leaf, normal mode and deletion of an ASCII
byte at the initial cursor. Repeat the key to exercise state continuity.

## Non-Goals

The workspace has a [separate launch path](DX-934.md). No file export,
multi-leaf editing, arbitrary motion, live upgrade or multi-writer service.

## User Experience / Product Shape

### User Journey

Run `npm run jim -- FILE` with a short file. Relative paths and recovery
storage use the package root. The source is an import. Inspect
the committed projection after each key. Reopen with the same source.

### Wide UI Mockup

![After x, the text reads muse and the register holds a.](0301-wide.svg)

At 80 columns by 4 rows, the default dark terminal shows the full status
after deleting the first letter of `amuse`. Jim inherits terminal colors.

### Narrow UI Mockup

![The status line ends after the first two letters of pending.](0301-narrow.svg)

At 32 columns by 4 rows with the same theme, Jim clips each line to the
terminal width before writing it. The quit hint falls outside the visible
status line. Ctrl-C still exits. The terminal keeps focus. There are no
panels to collapse or fixed footer. Clipping never changes committed text.

### Accessibility Considerations

Show obstructions in text. Never rely on color to indicate a failed edit.

## Runtime / API Contract

Keep application commands out of the terminal and native request. Use a
bounded canonical event with source, sequence, physical key, modifier and
composition information. Bind admission to the selected release, explicit
budget, state, buffer and support. Reject caller operations and patches.

Jim requests a TextWindow. Jim consumes its authenticated reading, decides
the range and supplies the child schedule. ReplaceRange checks and applies
the change. The continuation writes state and returns a projection. Every
component is pinned compiler output. No dynamic host callback chooses a child.

## Lower Modes

Reject unsupported inputs, stale bases, missing releases and failed recovery.
Keep the last committed projection. Resolve a serialized conflict in a
separate terminal resolver Tick. Never retry through the workspace.

## Data / State Model

One trusted directory per imported file binds immutable genesis to a fenced
realm. Replay retained events against the exact release. The state atom binds
mode, cursor, buffer, pending action, register and evidence. The receipt
authenticates the observation. A rejected proposal publishes no edit.

## Accessibility Posture

Use keyboard input and plain status text.

## Localization / Directionality Posture

Preserve imported bytes within the supported envelope. Obstruct unsupported
edits before splitting a character.

## Agent Inspectability / Explainability Posture

Correlate event identity, reading basis, commit order, observed state and
recovered state at the process boundary.

## Linked Invariants

[Observer and authority protocol](../jim-component-ownership.md)

## Design Alternatives Considered

### Option A - Frontend operations

A terminal-side range choice would bypass Jim's state and reading.

### Option B - Compiled continuation

A fixed sequence allows one private evaluation and one publication point.

## Decision

Use the sequence under one fenced writer. Keep the direct file path isolated
from the workspace's existing worldlines.

## Implementation Slices

- [x] Bind the draft to the qualified runtime.
- [x] Compile the application, reading, child and resolver.
- [x] Settle and recover through a fenced realm.
- [x] Deliver physical terminal events and render committed projections.
- [x] Exercise the real process, negative gates and replay.

## Tests To Write First

Fail on missing compiled programs, missing canonical input and missing
process support. Verify independent compiler output, reject forged payloads
and compare terminal output before and after recovery.

## Acceptance Criteria

Prove repeated deletion under one release, no optimistic editing, replay
without duplication, conflict resolution and typed failure without fallback.

## Validation Plan

Exercise the compiler and package verifier, native runtime and process,
terminal adapter, full repository tests, quality and hosted checks.

## Playback / Witness

Use a temporary imported file and an isolated WAL. Compare recovered state,
receipt and text with the original committed outcome.

## Risks

The log is bounded and recovery needs retained evidence and the same release.
The source file can change outside this process. Reject incompatible genesis.

## Follow-On Debt

[DX-0298](0298-observer-cutover.md) defines the direct-file protocol boundary.

## Retrospective

The [integrated implementation](https://github.com/flyingrobots/jim/tree/e9beb3579e7eef7dea2de1c9219210c4833662ca/edict/jim)
uses a compiled resolver in addition to the five-stage sequence. The old
host refused the opening frame. After integration, the process tests proved
abc to bc to c across restart, including a duplicate key, stale basis and
external source change. The terminal initially stayed open after Ctrl-C.
Releasing its input stream fixed all six CLI and frame tests. The authority
guard checks the six package hashes and detects attempted planner imports.
The Jim verification runner independently rebuilds the compiler outputs.
The command covers one ASCII byte at the start of one leaf. It does not
establish arbitrary editing, export, workspace cutover or live migration.
