---
title: "DX-0836 - Recover a witnessed native export"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/836"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0836 - Recover a witnessed native export

## Linked Issue

[Jim #836](https://github.com/flyingrobots/jim/issues/836)

## Decision Summary

Keep the immutable import separate from the file that receives an export.

## Sponsored Human

An editor user who needs the saved version after restart.

## Sponsored Agent

A native caller comparing the saved and current heads.

## Hill

Save one verified head and recover its identity after further edits.

## Current Truth

The direct-file session recovers from Echo given the original seed. Workspace writes use a separate protocol.

## Problem

Reusing the exported file as a seed changes genesis.

## Scope

One native leaf, one trusted directory, one latest saved receipt and create-only export.

## Non-Goals

No direct-file terminal command, overwrite, multi-leaf support or workspace integration.

## User Experience / Product Shape

### User Journey

Open, edit, export to a fresh path, edit again and reopen.

### Wide UI Mockup

Native API only.

### Narrow UI Mockup

Native API only.

### Accessibility Considerations

No interactive controls change.

## Runtime / API Contract

Document checks the basis, evaluates DeclareCheckpoint against the live graph, writes and syncs UTF-8 and then publishes a saved receipt.

## Lower Modes

Refuse stale basis and malformed material. A file may survive failure to publish a receipt. Recovery never retries the effect.

## Data / State Model

Echo owns edits. The host retains original bytes and a checked record of the last witnessed export.

## Accessibility Posture

No presentation change.

## Localization / Directionality Posture

Preserve byte order and spelling exactly.

## Agent Inspectability / Explainability Posture

Expose head, basis, checkpoint identity and byte digest.

## Linked Invariants

See [ownership](../jim-component-ownership.md) for the separation of checkpoint and file effects.

## Design Alternatives Considered

### Option A: Seed from the export

Reject because external changes could alter genesis.

### Option B: Preserve the import

Retain independent original material and the Echo WAL.

## Decision

Use the second option. The directory is trusted local storage.

## Implementation Slices

- [x] Verify export and recovery in the native host.

## Tests To Write First

Stale and failed writes, Unicode bytes, later edits and missing or corrupt material.

## Acceptance Criteria

Only a completed export advances the saved witness. An untouched document starts without one.

## Validation Plan

Run native integration tests, formatting and Clippy.

## Playback / Witness

Compare the receipt on each side of a fresh open and remove the output before recovery.

## Risks

A crash between file publication and receipt publication leaves an unclaimed file.

## Follow-On Debt

Process interruption playback belongs to #251.

## Retrospective

The native suite reproduced a stale request and a failed write. After a later edit, reopening recovered the saved head without recreating the removed export. The admitted proposition left the WAL unchanged.
