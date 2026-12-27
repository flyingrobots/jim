---
title: "DX-0243 - Measure retained rope bytes"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/243"
status: "active"
owners: ["@flyingrobots"]
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0243 - Measure retained rope bytes

## Linked Issue

[Jim #243](https://github.com/flyingrobots/jim/issues/243)

## Decision Summary

Exercise the standalone schema-2 ReplaceRange package through Echo Tick.
Count all retained graph atoms after each edit, including superseded leaves.

## Sponsored Human

A maintainer investigating storage growth needs byte counts per edit.

## Sponsored Agent

A test runner can compare those counts with the cost of retaining each projection.

## Hill

Repeated byte substitutions retain only changed leaf payloads and bounded metadata.

## Current Truth

The native Tick harness reads the canonical rope. Jim's interactive import
accepts one leaf, so this proof covers the standalone operation.

## Problem

Reading only the current root misses old leaves retained in the graph.

## Scope

Measure logical graph storage on one host across a deterministic edit sequence.

## Non-Goals

Exclude allocator overhead, WAL encoding, compaction and interactive import.

## User Experience / Product Shape

The test prints byte counters. No UI, accessibility or localization change.

## Runtime / API Contract

Use the existing schedule, package and graph reader without a production API change.

## Lower Modes

A refused edit fails the reference comparison.

## Data / State Model

Count each stored leaf payload once by node. Account for atom framing and
other atoms separately. Count the bytes read into each projection independently.

## Accessibility Posture

Text output works without colour.

## Localization / Directionality Posture

The workload uses ASCII byte coordinates.

## Agent Inspectability / Explainability Posture

Print the edit index and cumulative totals.

## Linked Invariants

The graph contains authority. Reading the rope produces a disposable projection.

## Design Alternatives Considered

A splice model checks text but cannot observe retention. Process memory includes
temporary allocations and cannot isolate authority.

## Decision

Inspect every graph node after each committed edit and check the text against a splice.

## Implementation Slices

- [x] Calibrate and run the retained-byte witness.

## Tests To Write First

Charge a full projection per edit as a negative control and require rejection.

## Acceptance Criteria

Grow a multi-leaf buffer, perform many one-byte edits and bound growth by
one leaf and path metadata per edit. Report projection bytes independently.

## Validation Plan

Run the native retention test with output visible and check Rust formatting.

## Playback / Witness

Compare initial and final payloads with the sum of materialized lengths.

## Risks

A finite workload establishes a regression bound only for that sequence.

## Follow-On Debt

None introduced.

## Retrospective

Run `cargo test --locked --test replace_range_retention -- --nocapture`
from `native/jedit-echo-host`. Sixteen distinct 4,096-byte insertions
extend the four-byte fixture to 65,540 bytes. The 32 substitutions visit
each inserted block twice at different offsets.

Charging each projection as retained payload failed on edit one. With
separate counters, payload grew from 65,540 to 196,612 bytes and other
atom bytes from 3,110 to 9,880. The 32 projections totaled 2,097,280
bytes. These counts exclude graph indexes, edges and in-memory object
overhead. They describe the graph returned by the host after each Tick.
