---
title: "DX-0136 - Explain dot repeat"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/136"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0136 - Explain dot repeat

## Linked Issue

[Jim #136](https://github.com/flyingrobots/jim/issues/136)

## Decision Summary

Show why a dot changed the current reading or left it unchanged.

## Sponsored Human

A writer deleting characters wants to know why deletion stopped.

## Sponsored Agent

A consumer needs the source receipt and the basis of this attempt.

## Hill

Start with ab. Erase a, repeat on b and try again in the empty buffer.

## Current Truth

[DX-0299](0299-semantic-repeat.md) supplies the source receipt and edit
span. The host reports key-obstructed for several different refusals.

## Problem

A refusal alone says nothing about the preceding change or current target.

## Scope

Explain the two admitted edits in the direct-file terminal.

## Non-Goals

No new command language, stored state or change to host replies.

## User Experience / Product Shape

### User Journey

Read the explanation immediately after pressing dot.

### Wide UI Mockup

Proposed line — Repeat erase resolved at bytes [0,1)

### Narrow UI Mockup

Proposed prefix — Repeat erase blocked

### Accessibility Considerations

Use plain words and clip each line to terminal width.

## Runtime / API Contract

Add why to terminal JSON for a plain dot. Preserve the decoded host reply.

## Lower Modes

Keep the obstruction code. Never invent a private Edict diagnostic.

## Data / State Model

Describe the recorded span as erase or toggle for this release.
Take the input basis from the preceding projection and the actual
resolved span from the committed edit.

## Accessibility Posture

No color dependency.

## Localization / Directionality Posture

English labels and byte offsets follow the terminal.

## Agent Inspectability / Explainability Posture

Keep full identifiers in JSON. Distinguish absent source and empty target.

## Linked Invariants

[Ownership](../jim-component-ownership.md) reserves execution for Jim.

## Design Alternatives Considered

### Option A — Replay target selection locally

This duplicates policy and risks a different answer.

### Option B — Present receipts

Only describe observed evidence and the actual refusal.

## Decision

Use option B.

## Implementation Slices

- [x] Compare both outcomes through the CLI and render the explanation.

## Tests To Write First

Exercise two successive dots after erasing the first of two bytes.

## Acceptance Criteria

The same source resolves once and then fails on a new, empty basis.

## Validation Plan

Run the terminal, ownership and process specs plus quality checks.

## Playback / Witness

Compare the two JSON replies and their respective input projections.

## Risks

A future edit with the same span shape will need explicit intent metadata.

## Follow-On Debt

None identified.

## Retrospective

The CLI first omitted why on all three paths. The terminal also omitted
the range. The native-backed witness now shows the same erase source
resolving against b and then stopping on the empty reading. Reopening
retains the toggle source. A fresh buffer reports missing history.
The terminal reports observed conditions because the native refusal
does not disclose which internal predicate failed.
