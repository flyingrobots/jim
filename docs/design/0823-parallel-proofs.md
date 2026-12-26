---
title: "WF-0823 - Parallel package proofs"
legend: "WF"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/823"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# WF-0823 - Parallel package proofs

## Linked Issue

- https://github.com/flyingrobots/jim/issues/823

## Decision Summary

Distribute the two long Node proof suites and the rope and mutation steps
across independent runners. Keep the same jobs as dependencies of check.

## Sponsored Human

A contributor needs a quick answer after pushing a fix.

## Sponsored Agent

A reviewer needs the runner and assertion that failed.

## Hill

Every proof runs once per accepted workflow with a clean checkout.
A failing partition fails the required aggregate.

## Current Truth

[Run 52015307208](https://github.com/flyingrobots/jim/actions/runs/52015307208)
took 17m41s. The bounded-read step ran for 989 seconds. The [workflow](https://github.com/flyingrobots/jim/blob/f1d5f794ad052cee3775b478e822f73543f3ae26/.github/workflows/ci.yml#L424)
runs it on one machine.

## Problem

Independent fixtures wait behind each other. Label changes start overlapping runs.

## Scope

Edict proof scheduling, PR concurrency, wiring tests and source locks.

## Non-Goals

No changes to runtime semantics, required checks or pinned toolchains.

## User Experience / Product Shape

Each runner reports its own result. The protected check keeps its name.

## Runtime / API Contract

Each case has one partition, including new cases. Local runs include all cases.

## Lower Modes

An invalid partition fails. A light plan may skip all heavy work as before.

## Data / State Model

Separate checkouts and targets isolate concurrent writers.

## Accessibility Posture

Job names identify the work in text.

## Localization / Directionality Posture

No product strings change.

## Agent Inspectability / Explainability Posture

Inspect test counts and durations by matrix job.

## Linked Invariants

[CI policy](../method/ci.md)

## Design Alternatives Considered

### Option A - Run concurrently in one checkout

Multiple builds compete for Cargo's target lock and mutate fixture trees.

### Option B - Matrix runners

Extra setup costs runner minutes but isolates the builds.

## Decision

Use matrix runners and keep aggregate failure propagation.

## Implementation Slices

- [x] Measure #821.
- [x] Partition the proofs and verify coverage.
- [x] Verify job wiring and lock consistency.

## Tests To Write First

Reject missing partitions, changed conditions and suppressed failures.
Compare the partition union with the complete suite.

## Acceptance Criteria

Preserve every proof and verify elapsed time on GitHub.

## Validation Plan

Run the wiring mutations, partition tests, local checks and hosted CI.

## Playback / Witness

Compare the finished run against #821 by job and test count.

## Risks

Cold compiler builds and runner queues can limit speedup.

## Follow-On Debt

None identified.

## Retrospective

The original workflow failed the matrix checks. Registration initially repeated every case four times. The partitions now reproduce the local registration list exactly. Hosted timing belongs in the PR evidence.
