---
title: "DF-0589 - Retry title test setup"
legend: "DF"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/589"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DF-0589 - Retry title test setup

## Linked Issue

[Jim #589](https://github.com/flyingrobots/jim/issues/589)

## Decision Summary

Share one setup promise per title loader. Clear it on rejection before
propagating the original error. Only the next request starts another attempt.

## Sponsored Human

A contributor can correct a transient setup failure without restarting tests.

## Sponsored Agent

A test runner can check retry and sharing by counting injected setup calls.

## Hill

Two callers share the successful retry in the process that saw the failure.

## Current Truth

[loadTitleModules](https://github.com/flyingrobots/jim/blob/f120200f1c413972203da4304fa94a45eb467a2a/spec/title-screen-helpers.mjs#L49-L52)
retains the first promise even after rejection.

## Problem

A later request receives the old error without calling setup.

## Scope

The title loader and the shared compiler promise it awaits in
spec/dist-helpers.mjs. Both caches must permit the next setup attempt.

## Non-Goals

Leave the Node module cache, prebuilt mode and frozen renderer alone.

## User Experience / Product Shape

Only test callers see a difference. There is no UI or layout change.

## Runtime / API Contract

Keep the zero-argument loadTitleModules function. Construct it once with
importTitleModules. Tests construct isolated loaders with controlled setup.

## Lower Modes

A persistent failure still rejects each attempt.

## Data / State Model

Empty becomes pending on request. Fulfillment retains the promise.
Rejection restores empty before callers handle the error.

## Accessibility Posture

No presentation changes.

## Localization / Directionality Posture

No new messages or layout.

## Agent Inspectability / Explainability Posture

Observe error identity, setup count and promise identity without timing.

## Linked Invariants

Concurrent callers share one attempt. Success stays cached.

## Design Alternatives Considered

### Option A — Clear on settlement

This loses successful reuse.

### Option B — Clear on rejection

This retains successful reuse and lets callers decide when to retry.

## Decision

Use option B in both caches. Only clear the failed compiler attempt if it
still owns the cache. A synchronous build may already have replaced it.

## Implementation Slices

- [x] Prove the failure and fix retry while preserving sharing.
- [x] Retry a failed compiler in either caller order and retain a newer synchronous success.

## Tests To Write First

Reject one or more attempts, then request twice before success settles.
Check the original error and reuse after fulfillment.

## Acceptance Criteria

Each failed attempt permits one fresh setup. Concurrent and later callers
share the successful promise.

## Validation Plan

Run node --test spec/title-screen-helpers.spec.mjs and verify shard discovery.

## Playback / Witness

The focused test runs entirely in one Node process.

## Risks

Retrying setup cannot repair a separate persistent build or import failure.

## Follow-On Debt

None introduced.

## Retrospective

With the original caching behavior, the control passed and both retry cases failed.
Clearing on rejection passed all three cases and ten repeated runs. The optics
and director specs also passed with the compiled modules.

A shared compiler failure exposed a second rejected promise. Clearing the
title loader alone replayed that failure in both caller orders. Clearing
the compiler promise unconditionally discarded a newer synchronous success
and forced a third build. With the identity check, all six helper cases
passed across ten runs.
