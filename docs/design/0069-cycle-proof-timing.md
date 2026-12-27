---
title: "DX-0069 - Cycle proof timing"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/69"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0069 - Cycle proof timing

## Linked Issue

[Jim #69](https://github.com/flyingrobots/jim/issues/69)

## Decision Summary

Measure each cycle spec in the existing serial run. Reuse CI's compiled
title scene when the caller declares a prebuilt distribution.

## Sponsored Human

The contributor investigating a slow PR needs a file name and elapsed time.

## Sponsored Agent

An agent can reproduce the breakdown locally without GitHub credentials.

## Hill

Find redundant work while preserving every proof and its failure signal.

## Current Truth

The shard reports a total. The column intersection test invokes tsc even
after CI builds dist. Schema 2 already has deterministic oracle fixtures.
The real host witness has a separate spec.

## Problem

The total cannot distinguish compilation from expensive proof cases.

## Scope

Cycle timing and the column intersection setup.

## Non-Goals

Changing shard membership, replacing real execution or changing release gates.

## User Experience / Product Shape

### User Journey

Run the shard and compare file durations in the job log.

### Wide UI Mockup

A TAP comment pairs each path with milliseconds.

### Narrow UI Mockup

Long paths wrap in the terminal.

### Accessibility Considerations

Plain text carries both the name and unit.

## Runtime / API Contract

Use Node file summaries. Preserve TAP, authority evidence and exit status.

## Lower Modes

Without the prebuilt flag, retain local compilation. Missing declared
artifacts must fail the import.

## Data / State Model

One duration per file summary. Exclude the runner total.

## Accessibility Posture

No color dependency.

## Localization / Directionality Posture

Repository paths stay literal.

## Agent Inspectability / Explainability Posture

Timings describe Node file execution. Startup overhead can affect wall time.

## Linked Invariants

Keep the shard partition and the required host witness intact.

## Design Alternatives Considered

### Option A: Separate Node processes

This breaks the single authority observation.

### Option B: Additional reporter

Node emits file events in the existing run.

## Decision

Choose B and measure before moving proof cases.

## Implementation Slices

- [x] Report file timings and avoid redundant prebuilt compilation.

## Tests To Write First

Exercise actual reporter output and run the column spec with prebuilt
output and no compiler available.

## Acceptance Criteria

Every completed cycle file has a duration. The column proof still checks
real geometry. Retain the canonical fixtures and real integration gate.

## Validation Plan

Run both modes, the cycle shard, partition checks and quality checks.

## Playback / Witness

Run `JEDIT_DIST_PREBUILT=1 node scripts/ci/run-shard.mjs cycle-proofs`
after building dist.

## Risks

Timing varies by host. Avoid fixed latency thresholds.

## Follow-On Debt

Record any remaining runtime matrix found during measurement on #69.

## Retrospective

Node 22.23.1 reported 11 file durations and 91 passes. The schema-2
builder took 5.0 seconds in one local run. Its seeded read-order check
uses a deterministic model. We kept all 1,500 cases and the separate
Echo host gate. The column proof ran against prebuilt output without
a compiler in its checkout. File times exclude some startup costs.
