---
title: "DX-0246 - Coordinate witnesses across edits"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/246"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0246 - Coordinate witnesses across edits

## Linked Issue

[Jim #246](https://github.com/flyingrobots/jim/issues/246)

## Decision Summary

Exercise the graph rope contract against explicit coordinates before and after edits.

## Sponsored Human

An editor user expects a cursor after an emoji to stay on the same line when the preceding character changes width.

## Sponsored Agent

A caller needs to distinguish a storage boundary from a valid line position.

## Hill

A focused spec catches a one-byte drift or an extra line break.

## Current Truth

The [existing examples on TRAIN](https://github.com/flyingrobots/jim/blob/b1622c8b70d16d9ec699feb1486e228c76b1d67d/spec/graph-rope-contract.spec.mjs#L71)
cover static Unicode and CRLF strings separately.

## Problem

The examples leave open what happens when an edit separates a CR from its LF.

## Scope

Check the exported coordinate conversions on successive text snapshots.

## Non-Goals

No edit engine, segmentation policy or runtime change.

## User Experience / Product Shape

No new interaction, layout or accessibility surface.

## Runtime / API Contract

The CRLF midpoint has a byte and UTF-16 offset but no line position.
A surrogate midpoint has no scalar boundary.

## Lower Modes

Run the same pure contract without a renderer.

## Data / State Model

Each row gives absolute byte and UTF-16 offsets, zero-based line and UTF-16 column.

## Accessibility Posture

No changes to assistive output.

## Localization / Directionality Posture

Measure logical offsets independently of visual order.

## Agent Inspectability / Explainability Posture

Named cases identify which conversion failed.

## Linked Invariants

[Storage coordinates](../data-model.md) follow UTF-8 scalar boundaries.

## Design Alternatives Considered

Round trips alone can hide equal and opposite errors.

## Decision

Check both directions against hand-counted positions.

## Implementation Slices

- [x] Add and calibrate the three boundary cases.

## Tests To Write First

Split and rejoin CRLF, replace a multibyte scalar, and traverse combining and joined sequences.

## Acceptance Criteria

Reject interior bytes and invalid columns. Preserve valid scalar positions even inside a displayed cluster.

## Validation Plan

Introduce faults in private compiled output, then rebuild and run both coordinate and contract specs.

## Playback / Witness

Run `node --test spec/graph-rope-coordinates.spec.mjs` with installed dependencies.

## Risks

These snapshots cannot establish how an editor chooses cursor stops.

## Follow-On Debt

None identified.

## Retrospective

All three cases failed with private build faults in break width, decoding and column counting.
The rebuilt contract passed all 20 tests across both specs. Production code stayed unchanged.
