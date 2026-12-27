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

Count each retained record once by canonical identity across all roots.
Report newly retained and released identities separately. A move between
tiers changes occupancy but adds no logical evidence.

| Row | Source and charge |
| --- | --- |
| Current text | Byte length of the selected head's logical sequence. Reference only. |
| Authoritative blobs | Sum exact payload lengths by retained blob identity, including displaced bytes. For inline leaves use the leaf record and its byte field. A reference adds no second payload. |
| Rope nodes | Count retained leaf and branch records by type in the graph. Charge encoded node bytes excluding inline payload to metadata. |
| Rewrite and diff | Count distinct committed rewrite and witnessed diff records by kind in the audit graph. Charge their encoded record bytes once. Derived display diffs belong to cache. |
| Checkpoints | Count validated checkpoint manifests by recovery frontier. Charge manifest bytes once across frontiers. Referenced records stay in their own rows. Show suffix coverage separately. |
| Materialized cache | Sum resident allocations by allocation identity in the cache registry. Include rebuildable flattened views and indexes. Report peak separately from current bytes. |
| Cold posture | Join the durable location map to verified reads by identity. Show hot only, both, verified cold only and unresolved counts and logical bytes. Report physical copy bytes per tier separately. |

For records serving several roles, charge the stored record type once
and list the other roles as references. Show unclassified bytes and
mark coverage incomplete. A failed read leaves an obligation outstanding.
Use known expected length where available and mark missing lengths unknown.

Compare each measured value with its own inclusive limit in the selected
profile. Show unit, scope and interval (per commit or resident at sample).
Label absent limits unbudgeted and missing measurements unknown. Preserve
known overruns even with partial coverage. No verdict permits deletion.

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

Report logical charges separately from physical occupancy. Give retained
evidence and rebuildable cache independent budgets. For each overrun,
identify the first edit that exceeded the budget.

## Implementation Slices

- [x] Specify scope, comparison and failure presentation.
- [x] Map counters and calibrate the witnesses.

## Tests To Write First

Inject a full projection into one edit while freeing an equal cache entry.
Repeat with metadata. Both runs must identify the offending edit.

## Acceptance Criteria

Trace each counter to its source, distinguish copies from obligations
and detect a snapshot even when total occupancy stays flat.

## Validation Plan

Compare the recorded native endpoints and walk shared and missing
storage cases. No executable check depends on documentation.

## Playback / Witness

Use the 32 fixed-length substitutions from #243 as the control.

### Recorded control

The recorded endpoints give 131,072 B of added payload and 6,770 B of
other atom growth. The 2,097,280 B of projected text measure cumulative
work. Cache residency remains unknown. Endpoint arithmetic alone cannot
establish a per-edit bound.

### Playback cases

1. For the append-only #243 fixture compare each Tick to the preceding
   store. Allow at most 4,096 B each for leaf growth and other atom
   growth per substitution. These limits apply only to this fixture.
   A 4,096 B leaf and 237 B of metadata pass independently.
2. At edit 1 charge 65,540 B of payload while evicting 65,540 B of
   cache. Combined change is zero. Require a payload overrun of
   61,444 B. Repeat with the charge in metadata at edit 32. Require the
   same overrun there even if all earlier metadata charges were zero.
   A full copy every edit would cost 32 × 65,540 B in that row.
3. Reference one 4,096 B blob from two checkpoints. Verify a cold copy
   while retaining its hot copy. Expect one logical charge and two
   physical copies. Retire the hot copy in the model, then fail cold
   retrieval. Expect unresolved evidence of 4,096 B and incomplete
   recovery for both checkpoints.

## Risks

Net changes alone can hide simultaneous additions and removals.

## Follow-On Debt

The dashboard does not change how Jim stores or deletes evidence.

## Retrospective

The arithmetic checks exposed both missed overruns under a combined
total. Separate comparisons caught both. The saved #243 negative control
grew from 65,540 to 135,176 payload bytes in one edit, which also fails.
These are design checks using selected prior measurements and synthetic
cases. No new native run or storage instrumentation was involved.
