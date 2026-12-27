---
title: "DL-0406 - ReplaceRange edit evidence"
legend: "DL"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/406"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DL-0406 - ReplaceRange edit evidence

## Linked Issue

https://github.com/flyingrobots/jim/issues/406

## Decision Summary

Restore Rewrite and Diff as logical expectations on the six retained commits.
Validate them independently of the rope builder.

## Sponsored Human

A reviewer can check which bytes an edit replaced even when two edits yield identical text.

## Sponsored Agent

An agent can reject a wrong transition by row ID and fact.

## Hill

The fixture spec detects a changed span with all text and graph evidence preserved.

## Current Truth

[rows-committed.mts#11:3abd92872c86a1727043dbc8fcb136b59b0149c9](https://github.com/flyingrobots/jim/blob/3abd92872c86a1727043dbc8fcb136b59b0149c9/tests/support/replace-range-schema-2/rows-committed.mts#L11)
moves both facts out of the acceptance contract.

## Problem

Text alone loses edit position and head provenance.

## Scope

The six carried commits in DL-0163 and their independent validator.

## Non-Goals

Running #296, changing wire types, storing UTF-16 metrics or adding graph writes.

## User Experience / Product Shape

Review the fact pair beside each expected head in the JSON artifact.

## Runtime / API Contract

These are fixture projections. A Rewrite binds the buffer, basis and next heads,
half-open byte range and inserted byte count. Diff references that row's Rewrite
and records both heads, the range and inserted and deleted byte counts.

## Lower Modes

Obstructions have no committed transition.

## Data / State Model

Use schema-2 hex IDs and decimal byte counts. A row-local reference identifies
the unique Rewrite without introducing a persisted identity scheme.

## Accessibility Posture

Text diagnostics identify the row without color.

## Localization / Directionality Posture

Count UTF-8 bytes regardless of display direction.

## Agent Inspectability / Explainability Posture

Compare explicit examples against the invocation and validated head transition.

## Linked Invariants

Refines DL-0159 and DL-0163 for edit evidence only. Preserve graph effects.

## Design Alternatives Considered

Copying schema-1 IDs would bind the wrong graph.

## Decision

Pin concrete values separately from the model and verify both facts structurally.

## Implementation Slices

- [x] Restore and validate six fact pairs.

## Tests To Write First

Remove or corrupt either fact while retaining text and effects.

## Acceptance Criteria

All six rows name both facts. Missing or inconsistent evidence fails validation.

## Validation Plan

Run the schema-2 fixture and builder specs, regeneration check and quality gate.

## Playback / Witness

Inspect the Unicode replacement for four deleted and three inserted bytes.

## Risks

A common generator and validator could agree on a wrong span. Use independent inputs.

## Follow-On Debt

Execution remains with #296.

## Retrospective

[The fixture spec](https://github.com/flyingrobots/jim/blob/9c5c42d36d42d1f4d023a9549e09adf7a3476331/tests/replace-range-schema-2-fixtures.spec.mjs#L439)
failed all 24 new cases before implementation. All 69 builder and fixture tests
then passed. The validator reads byte spans from the frozen invocation and
checks schema-2 head IDs separately. Execution evidence remains outside this cycle.
