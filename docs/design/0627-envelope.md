---
title: "DX-0627 - Measure ReplaceRange on recorded source changes"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/627"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0627 - Measure ReplaceRange on recorded source changes

## Linked Issue

[Jim #627](https://github.com/flyingrobots/jim/issues/627)

## Decision Summary

Replay zero-context Git hunks on two source files at pinned revisions through
the schema-2 model and measure each encoded invocation.

## Sponsored Human

A maintainer evaluating the refusal boundary.

## Sponsored Agent

A worker reproducing the sample from repository history.

## Hill

Identify the smallest leaf and the least headroom observed across edits.

## Current Truth

The #440 sample uses generated shapes.

## Problem

Generated leaves cannot show the fragmentation created by successive real changes.

## Scope

Measure the host adapter and quality script histories.

## Non-Goals

No admission changes, keystroke inference or worst-case proof.

## User Experience / Product Shape

### User Journey

Run the measurement from a full checkout and compare its rows with the README.

### Wide UI Mockup

No UI changes.

### Narrow UI Mockup

Same terminal output.

### Accessibility Considerations

Report numeric counts in plain text.

## Runtime / API Contract

Use the existing schedule and wire encoder without truncation.

## Lower Modes

Stop on missing history or mismatched bytes. Identify refusals explicitly.

## Data / State Model

Start from the imported rope. Carry its edited shape across hunks.
Compare each completed revision with its Git blob.

## Accessibility Posture

No interactive controls.

## Localization / Directionality Posture

Measure raw UTF-8 bytes.

## Agent Inspectability / Explainability Posture

Pin history and record the command and results.

## Linked Invariants

Respect 65,536 bytes and 256 nodes, 256 edges and 128 occurrences.

## Design Alternatives Considered

### Option A - Reimport each revision

This discards fragmentation.

### Option B - Preserve the model tree

This retains the effects of earlier edits.

## Decision

Use option B.

## Implementation Slices

- [x] Replay, verify and publish measurements.

## Tests To Write First

Check that successive edits retain split leaves and measure complete requests.

## Acceptance Criteria

Report counts, bytes, fragmentation, margins and refusals for both histories.

## Validation Plan

Exercise the replay on a small known sequence and run the pinned histories.

## Playback / Witness

Record output in the ReplaceRange README.

## Risks

Hunk order affects shape. Git history cannot establish interactive timing.

## Follow-On Debt

Reassess if a supported request fails admission.

## Retrospective

The two complete sequences retained leaves of at least 147 bytes. An earlier
4,558-byte insertion failed the replacement limit. Replay resumed from the
next recorded snapshot to avoid applying edits to a refused state.
