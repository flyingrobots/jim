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

Count each ECMAScript line break once, including CRLF as one break, and include a final unterminated line.

## Sponsored Human

A contributor whose editor adds a terminal newline.

## Sponsored Agent

A caller reading max-lines diagnostics from the JSON report.

## Hill

Save a 500-line file with any supported newline convention and pass the size check.

## Current Truth

Both file loops count physical lines. The old split counted a terminal LF's empty segment.

## Problem

The old gate could report 501 lines for a file with 500 lines.

## Scope

Apply one count to source, spec and test files. Convert reviewed limits to physical lines.

## Non-Goals

Keep the 500-line default, the reviewed paths and the syntax checks unchanged.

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

Each reviewed file ends in LF. Subtract the former empty segment from each
baseline entry so the same physical size remains the maximum.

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

Exclude only the empty segment after the final line break.

## Decision

Use option B in both loops.

## Implementation Slices

- [x] Exercise the CLI and correct both counts.

## Tests To Write First

Generate LF, CRLF, CR, line separator and paragraph separator files at 500 and 501 lines and exercise a path exception.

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
A later check found that lone CR broke both width and line counting.
The gate now uses the same line boundaries for width, file size and function size.
The three reviewed files measured one line shorter without a source change.
With the old limits, all three copies passed after gaining a blank line.
The gate now rejects that growth at 537, 817 and 518 lines respectively for
graph-rope-contract, title-scene and title-screen.
