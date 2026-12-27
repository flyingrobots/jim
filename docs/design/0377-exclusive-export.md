---
title: "DX-0377 - Exclusive native export"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/377"
status: "active"
owners: ["@flyingrobots"]
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0377 - Exclusive native export

## Linked Issue

[Jim #377](https://github.com/flyingrobots/jim/issues/377)

## Decision Summary

Make exclusive creation the only native Save As profile. Refuse replacement.

## Sponsored Human

An editor saving a copy while another program writes the same path.

## Sponsored Agent

A caller that must preserve external changes.

## Hill

Keep the other writer's bytes and the previous checkpoint on conflict.

## Current Truth

[Native export](0836-native-export.md) stages bytes and uses persist_noclobber.
It reports a generic failure on collision and lacks destination read-back.

## Problem

A successful read after unconditional replacement cannot reveal a lost update.

## Scope

The native Document export boundary in trusted local directories.

## Non-Goals

No overwrite protocol, terminal command or historical receipt migration.

## User Experience / Product Shape

### User Journey

Choose a new name if the destination is occupied.

### Wide UI Mockup

Native API only.

### Narrow UI Mockup

The same call applies.

### Accessibility Considerations

Callers receive a stable diagnostic.

## Runtime / API Contract

Document::export requires exclusive publication. The adapter can compare
against absence only. It stages and syncs the bytes before publishing without
replacement, syncs the directory and verifies the destination before saving.

## Lower Modes

Return ExportGuaranteeUnavailable on collision or unsupported publication.
Other I/O failures and mismatched observations fail the export. Never retry
with an unconditional write.

## Data / State Model

Keep the saved record format. Only new successful calls imply this contract.
An older receipt alone cannot attest to read-back.

## Accessibility Posture

No display changes.

## Localization / Directionality Posture

Compare exact bytes.

## Agent Inspectability / Explainability Posture

Distinguish refusal from a stale editor basis.

## Linked Invariants

Refines [DL-0159](0159-edict-rope-representation.md) for absent targets.

## Design Alternatives Considered

### Option A: Replace after comparing bytes

Another writer can change the destination after comparison.

### Option B: Conditional creation

The filesystem decides whether the name is free at publication.

## Decision

Use conditional creation. Existing destinations require a capability the
native adapter lacks, even when their observed contents match.

## Implementation Slices

- [x] Verify exclusive publication and failure evidence.

## Tests To Write First

Interleave B, X and L. Also race a new name and model an unsupported operation.

## Acceptance Criteria

X survives and the last checkpoint stays intact. A fresh path receives L.

## Validation Plan

Run native export tests, formatting and Clippy.

## Playback / Witness

Show separately that unconditional replacement reads L despite destroying X.

## Risks

A later writer can change the file after observation. A failed observation
can leave a published file without a checkpoint.

## Follow-On Debt

Replacement remains outside the create-only API.

## Retrospective

The competing write survived both observed B and an initially absent name.
The prior checkpoint survived refusal. The unsupported operation and changed
read-back tests failed before the adapter checks and passed afterward.
The unconditional replacement control read L after destroying X.
