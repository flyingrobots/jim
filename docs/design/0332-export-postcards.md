---
title: "DX-0332 - Inspect an exported snapshot"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/332"
status: "active"
owners: ["@flyingrobots"]
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0332 - Inspect an exported snapshot

## Linked Issue

[Jim #332](https://github.com/flyingrobots/jim/issues/332)

## Decision Summary

Extend [native export](0836-native-export.md) with an optional companion and
a private occurrence record. Keep ordinary export independent.

## Sponsored Human

A writer checking which revision went to print.

## Sponsored Agent

A caller comparing a published file with an explicit live revision.

## Hill

Export A, edit to B, restart and read A while editing B.

## Current Truth

Document retains only the latest receipt. Session already keeps frozen bytes.

## Problem

Identical bytes cannot distinguish two publications.

## Scope

One native UTF-8 leaf in its trusted realm.

## Non-Goals

No uploads, signatures, imports or checkpoint creation during inspection.

## User Experience / Product Shape

### User Journey

Choose both destinations. Later supply companion and artifact bytes to the
open document and choose a current basis.

### Wide UI Mockup

Native API only.

### Narrow UI Mockup

Same contract.

### Accessibility Considerations

Callers receive distinct errors without relying on colour.

## Runtime / API Contract

Freeze the export before edits can resume. Publish the file and saved receipt
before the private occurrence and companion. Report companion failure separately.

## Lower Modes

Ordinary export remains available. Missing history refuses inspection.

## Data / State Model

Bound JSON to 4096 bytes. Bind schema, producer, format, realm, saved evidence,
material address and occurrence. Keep a matching private witness per export.
A crash may leave an unused witness. Recovery never retries publication.

## Accessibility Posture

Expose both revisions as text.

## Localization / Directionality Posture

Preserve byte order and Unicode without normalization.

## Agent Inspectability / Explainability Posture

Compare complete leaves and identify the first different byte. SHA-256 checks
bytes and makes no authorship claim.

## Linked Invariants

Reuse Session material recovery and the [native receipt](0836-native-export.md).

## Design Alternatives Considered

### Option A: Latest receipt

Loses earlier occurrences.

### Option B: Private witness

Costs one small record per opted-in export.

## Decision

Choose B to preserve earlier exports across restart.

## Implementation Slices

- [x] Publish and inspect a witnessed postcard.

## Tests To Write First

Interleave edits, reopen, tamper, repeat publication and obstruct each destination.

## Acceptance Criteria

Show both bases without moving the head. Distinguish bad input, unavailable
history, foreign workspace and changed bytes.

## Validation Plan

Run native integration tests with an isolated guarded target.

## Playback / Witness

Compare the exported file with the historical text after reopening.

## Risks

The private directory must remain trusted. Companion files disclose identifiers.

## Follow-On Debt

No separate work planned.

## Retrospective

The native host now captures a PendingPostcard at A and publishes it after
edits resume. Inspection checks the exact companion against the private
witness and recovers the original material even after another export.
The guarded native tests cover restart, changed bytes, missing material,
altered evidence, separate occurrences and occupied destinations. They do
not simulate power loss or prove authorship.
