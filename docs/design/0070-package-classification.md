---
title: "DX-0070 - Isolate package classification"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/70"
status: "active"
owners: ["@flyingrobots"]
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0070 - Isolate package classification

## Linked Issue
[Jim #70](https://github.com/flyingrobots/jim/issues/70)

## Decision Summary
Give one CI module responsibility for comparing package files at two Git refs.

## Sponsored Human
A maintainer reviewing the reduced shard set for a Bijou upgrade.

## Sponsored Agent
A worker testing the classifier without running the planner CLI.

## Hill
Prove which package changes allow reduced CI using small Git fixtures.

## Current Truth
The planner reads Git objects and normalizes dependency maps privately.

## Problem
Injecting a classification into planner tests skips the comparison itself.

## Scope
Move package identity, ref reads and comparison together.

## Non-Goals
Keep shard membership, CLI flags and output formats stable.

## User Experience / Product Shape
### User Journey
Run the existing planner and inspect its reasons.
### Wide UI Mockup
No display changes.
### Narrow UI Mockup
No display changes.
### Accessibility Considerations
Preserve text output.

## Runtime / API Contract
The planner imports the classifier and path predicate and re-exports the same
change kinds. The classifier accepts refs, paths and a working directory.

## Lower Modes
Unreadable or malformed JSON selects full CI.

## Data / State Model
Compare normalized copies of both snapshots for every changed package path.

## Accessibility Posture
No interaction changes.

## Localization / Directionality Posture
Machine-readable reasons stay stable.

## Agent Inspectability / Explainability Posture
Direct tests observe each returned kind.

## Linked Invariants
A single unrelated dependency change requires full CI.

## Design Alternatives Considered
### Option A: CLI fixtures alone
These couple comparisons to output rendering.
### Option B: Direct classification
Temporary repositories exercise Git and parsing without planner setup.

## Decision
Use option B and keep the dependency direction from planner to classifier.

## Implementation Slices
- [x] Extract the classifier under direct fixture coverage.

## Tests To Write First
Compare manifest versions, lock identity fields, unrelated and mixed changes,
missing content and malformed JSON.

## Acceptance Criteria
Only eligible package pairs select Bijou shards. Existing planner tests pass.

## Validation Plan
Run focused Node tests, shard verification and quality.

## Playback / Witness
Compare the direct result with planner impact for the same package paths.

## Risks
A circular import could break CLI startup. Exercise the actual CLI.

## Follow-On Debt
None identified.

## Retrospective
Eight Git fixtures passed ten consecutive runs. All eleven planner tests passed.
Shard verification covered 90 specs and quality reported no regressions.
