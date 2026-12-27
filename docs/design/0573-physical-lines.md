---
title: "DX-0573 - Count physical lines in the quality gate"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/573"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0573 - Count physical lines in the quality gate

## Linked Issue

[Jim #573](https://github.com/flyingrobots/jim/issues/573)

## Decision Summary

Count each LF or CRLF once and include a final unterminated line.

## Sponsored Human

A contributor whose editor adds a terminal newline.

## Sponsored Agent

A caller reading max-lines diagnostics from the JSON report.

## Hill

Save a 500-line file with either newline convention and pass the size check.

## Current Truth

Both file loops count split segments. A terminal LF adds an empty segment.

## Problem

The gate can report 501 lines for a file with 500 lines.

## Scope

Apply one count to source, spec and test files.

## Non-Goals

Keep thresholds, reviewed exceptions and syntax checks unchanged.

## User Experience / Product Shape

### User Journey

Run the gate after saving. A genuine extra blank line still counts.

### Wide UI Mockup

No screen changes.

### Narrow UI Mockup

The CLI uses the same output at every width.

### Accessibility Considerations

Keep text diagnostics available.

## Runtime / API Contract

Empty input has zero lines. A second consecutive terminator counts a blank line.

## Lower Modes

Text and JSON report the same measured count.

## Data / State Model

Read existing baseline entries by path.

## Accessibility Posture

No interaction changes.

## Localization / Directionality Posture

Counting depends only on separators and the presence of a final segment.

## Agent Inspectability / Explainability Posture

Compare actual and allowed in the JSON output.

## Linked Invariants

The [file limit](../../AGENTS.md) applies to tests too.

## Design Alternatives Considered

### Option A: Trim whitespace

Trimming discards real blank lines.

### Option B: Count physical lines

Exclude only the empty segment after the final LF.

## Decision

Use option B in both loops.

## Implementation Slices

- [x] Exercise the CLI and correct both counts.

## Tests To Write First

Generate LF and CRLF files at 500 and 501 lines and exercise a path exception.

## Acceptance Criteria

Both forms of 500 pass. Report 501 for an extra line. Honor the reviewed cap.

## Validation Plan

Run the quality specs and the repository gate.

## Playback / Witness

Retain JSON diagnostics with the PR.

## Risks

Trimming multiple separators would hide growth.

## Follow-On Debt

No additional work identified.

## Retrospective

Four of six boundary cases failed before the fix. All six passed afterward.
The three reviewed files measured one line shorter without a source change.
Their reviewed limits remain unchanged under #573.
