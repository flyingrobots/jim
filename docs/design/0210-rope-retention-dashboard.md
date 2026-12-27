---
title: "DX-0210 - Rope retention budget dashboard"
legend: DX
lane: design
issue: "https://github.com/flyingrobots/jim/issues/210"
status: active
owners:
  - "@flyingrobots"
created: "2026-12-27"
updated: "2026-12-27"
---

# DX-0210 - Rope retention budget dashboard

## Linked Issue

[Jim #210](https://github.com/flyingrobots/jim/issues/210)

## Decision Summary

Show the cost of explaining past edits alongside the size of today's text.
Give each budget its own verdict so that evicting a cache cannot conceal a
new snapshot.

## Sponsored Human

An editor sees disk use grow while replacing one character at a time.

## Sponsored Agent

A regression runner needs the first edit that exceeded a budget.

## Hill

Both can identify the same edit, charge and limit without loading old text.

## Current Truth

[HT-0149](https://github.com/flyingrobots/jim/blob/daf07936b4a4ee1047fac0224e20a5bd2d4c0e5e/docs/design/0149-graph-backed-rope-runtime-discovery.md)
and [PR #205](https://github.com/flyingrobots/jim/pull/205) deferred measurement.
The [native witness](../../native/jedit-echo-host/tests/replace_range_retention.rs)
now counts leaf payload and other atom bytes in a Tick store. It cannot
report storage residency.

## Problem

A substitution preserves length even if every edit retains a full copy.

## Scope

Specify a read-only view of retention and witnesses for its accounting.

## Non-Goals

No UI implementation, collection, new telemetry API or production quotas.

## User Experience / Product Shape

Select a basis, compare with its predecessor and expand a charge to see
the retaining obligation. Example for the first substitution in a faulty run.

### Wide UI Mockup

    Current text 65,540 B   |   Edit 1   |   Retained leaf payload
    Change +65,540 B        |   Limit 4,096 B per edit   |   Over by 61,444 B

### Narrow UI Mockup

    Edit 1 · Current text 65,540 B
    Retained leaf payload +65,540 B
    Over by 61,444 B
    Limit 4,096 B per edit

## Runtime / API Contract

Read a consistent inventory for one repository, its retained roots and a
named current head. Compare consecutive commits under the same inventory
scope and policy version. Keep a missing predecessor explicit.

## Lower Modes

If a source lags the selected basis, label that row stale and show its
last basis. Missing coverage prevents an all-clear.

## Data / State Model

Use the [compaction policy](../jim-component-ownership.md#graph-backed-rope-compaction-policy)
to classify dependencies before counting them.

## Accessibility Posture

Read the row name, signed change, limit and verdict together. Preserve
keyboard access to the retaining path and use words for each verdict.

## Localization / Directionality Posture

Localize grouping and labels. Isolate identifiers and signed byte counts
in bidirectional text.

## Agent Inspectability / Explainability Posture

Expose the same exact integers, units, source, basis pair, policy, limit
and coverage as the human view. Include the first failing edit and a
reference to its evidence without embedding file contents.

## Linked Invariants

[DX-0207](0207-rope-compaction.md) preserves audit and recovery obligations.
[The growth experiment](0243-retained-bytes.md) bounds a fixed workload.

## Design Alternatives Considered

A single disk total answers a capacity question. It also lets cache
eviction cancel new evidence. Separate rows preserve the cause.

## Decision

Propose separate logical charges and physical occupancy for human review.

## Implementation Slices

- [x] Specify scope, comparison and failure presentation.
- [ ] Map counters and calibrate the witnesses.

## Tests To Write First

Inject a full projection into one edit while freeing an equal cache entry.
Repeat with metadata. Both runs must identify the offending edit.

## Acceptance Criteria

Trace each counter to its source, distinguish copies from obligations
and detect a snapshot even when total occupancy stays flat.

## Validation Plan

Replay the recorded native measurements and walk shared and missing
storage cases. No executable check depends on documentation.

## Playback / Witness

Use the 32 fixed-length substitutions from #243 as the control.

## Risks

Net changes alone can hide simultaneous additions and removals.

## Follow-On Debt

This proposal defines no storage lifecycle changes.

## Retrospective

Pending witness calibration.
