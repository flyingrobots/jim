---
title: "DX-0400 - Spec line width"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/400"
status: "active"
owners: ["@flyingrobots"]
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0400 - Spec line width

## Linked Issue

[Jim #400](https://github.com/flyingrobots/jim/issues/400)

## Decision Summary

Apply the source width rule to every .mjs file the gate already discovers in spec and tests.

## Sponsored Human

Reviewers need readable assertions without horizontal scrolling through packed lines.

## Sponsored Agent

Agents need the path, measured width and allowed width in JSON to locate regressions.

## Hill

A contributor can run npm run quality to catch a 161-column spec line.

## Current Truth

[The TRAIN spec loop](https://github.com/flyingrobots/jim/blob/e7a35d13d9014ebb8ea7cab3ff5895a1b2168ca3/scripts/quality-gate.mjs#L183)
counts lines alone. Thirteen lines in three files exceed 160 columns.

## Problem

Short files can still contain long assertion sequences.

## Scope

Share the width calculation and reporting. Wrap existing fixtures without changing their values.

## Non-Goals

No new formatter, statement parser or baseline allowances.

## User Experience / Product Shape

Run npm run quality and wrap the reported lines. No graphical surface changes.

## Runtime / API Contract

Report max-line-length-160 once per offending file and exit 1 on regression.

## Lower Modes

Human output and JSON use the same result.

## Data / State Model

Read each spec once. Measure UTF-16 code units excluding CRLF or LF.

## Accessibility Posture

The CLI keeps plain text diagnostics.

## Localization / Directionality Posture

Measurement remains independent of locale.

## Agent Inspectability / Explainability Posture

The JSON regression includes file, rule, actual and allowed.

## Linked Invariants

Preserve the 500-line ratchet and source exemptions.

## Design Alternatives Considered

Checking statement counts could detect shorter packed lines but requires new syntax policy.

## Decision

Reuse the existing 160-column contract requested in #400.

## Implementation Slices

- [x] Exercise the CLI, enforce width and wrap existing lines.

## Tests To Write First

Run nested fixtures at 160 and 161 in both roots with CRLF.

## Acceptance Criteria

Only the over-budget fixtures fail. Repository quality passes.

## Validation Plan

Run the gate specs, changed specs and npm run quality.

## Playback / Witness

Use node --test spec/quality-gate.spec.mjs.

## Risks

Wrapping embedded source could change its bytes. Compare fixture values before and after.

## Follow-On Debt

None planned.

## Retrospective

Both nested 161-column fixtures passed incorrectly before the change. The gate then flagged three repository specs. After wrapping, all 58 focused tests passed and quality reported no regressions.
