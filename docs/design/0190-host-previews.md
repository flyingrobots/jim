---
title: "WF-0190 - Preview host file operations"
legend: "WF"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/190"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# WF-0190 - Preview host file operations

## Linked Issue

[Jim #190](https://github.com/flyingrobots/jim/issues/190)

## Decision Summary

Expose an ordered preview in the native host library. A caller must confirm
a specific row before a host can receive the request.

## Sponsored Human

An editor user checking whether a copy would replace a file.

## Sponsored Agent

A native caller explaining each refusal and retaining host evidence.

## Hill

Inspect a batch without writing and admit one reviewed operation at a time.

## Current Truth

[Native export](0836-native-export.md) saves a head. It has no batch preview.

## Problem

A filesystem collision needs a row of its own, independent of text history.

## Scope

Rename within a directory, move, delete and copy regular files, and make a directory.

## Non-Goals

No terminal binding, workspace revival, overwrite or built-in destructive executor.

## User Experience / Product Shape

Illustrative journey. Preview a copy from a to b and a delete of c.
If b exists, the first row reports a collision. Decline the second to leave c alone.
The API has no visual layout or width assumptions.

## Runtime / API Contract

Read local metadata for an absolute path. Refuse occupied destinations,
including dangling links. Recheck before submitting a confirmed row to
an injected host that enforces its own authorization and no-clobber policy.

## Lower Modes

Call the Rust library directly. No terminal or Echo session is required.

## Data / State Model

Each row keeps its proposal and transitions once from ready to declined,
obstructed or applied with optional host evidence. Preserve input order.

## Accessibility Posture

Every outcome has a typed label independent of color.

## Localization / Directionality Posture

Preserve native paths. Presentation belongs to the caller.

## Agent Inspectability / Explainability Posture

Inspect each operation, refusal and receipt without parsing display strings.

## Linked Invariants

Follow [adapter ownership](../jim-component-ownership.md). Host receipts
cannot advance a text head.

## Design Alternatives Considered

An editor command would require a new command law. A native preview
can inspect host facts without changing command dispatch.

## Decision

Keep the preview and results together at the host boundary.

## Implementation Slices

- [x] Prove preview, admission and receipts through the native API.

## Tests To Write First

Cover all five proposals, collisions, missing sources, decline, stale rows,
host refusal and optional evidence.

## Acceptance Criteria

A dry run leaves files untouched. Only confirmed eligible rows reach the host.
A failure remains local to its row.

## Validation Plan

Run the native integration test against temporary files.

## Playback / Witness

Inspect a mixed batch before and after confirmation in the integration test.

## Risks

Metadata can change after inspection. The host must enforce safety at effect time.

## Follow-On Debt

None identified.

## Retrospective

Six integration cases passed after the initial missing API failure.
A real directory creation supplied the effect witness. The other operation
kinds were previewed only. Source checks compare size and modification time
plus device and inode on Unix. These observations cannot prove byte identity.
