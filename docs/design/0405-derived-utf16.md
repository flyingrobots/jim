---
title: "DX-0405 - Read UTF-16 lengths from schema-2 ropes"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/405"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0405 - Read UTF-16 lengths from schema-2 ropes

## Linked Issue

[Jim #405](https://github.com/flyingrobots/jim/issues/405)

## Decision Summary

Exercise DL-0159 in the acceptance harness. Keep persistent records unchanged.

## Sponsored Human

An editor integrator needs lengths in UTF-16 code units.

## Sponsored Agent

A maintainer needs a failing case identified by its original oracle ID.

## Hill

Recover all seven expectations after the schema change.

## Current Truth

The committed fixtures move length checks to a future reading. The overflow
counterpart checks only rejection of the old record shape.

## Problem

Neither check establishes the arithmetic of the derived metric.

## Scope

Read committed text from schema-2 fixtures and check unsigned addition.

## Non-Goals

Persistent metrics, production caches and Rewrite/Diff remain outside #405.

## User Experience / Product Shape

Run the fixture suite and inspect the named case. No UI changes.

## Runtime / API Contract

Count decoded leaf code units. Reject totals above the unsigned 64-bit maximum.

## Lower Modes

Run locally with Node.

## Data / State Model

Keep derived totals transient and key each witness by retained case ID.

## Accessibility Posture

No interaction changes.

## Localization / Directionality Posture

Count code units independently of display order.

## Agent Inspectability / Explainability Posture

Follow the moved obligation to the executable fixture and match its ID.

## Linked Invariants

DL-0159 keeps UTF-16 out of persistent schema-2 records.

## Design Alternatives Considered

Counting bytes loses Unicode semantics. Restoring the field changes identity.

## Decision

Use a separate reading with checked addition and a synthetic overflow boundary.

## Implementation Slices

- [x] Bind the seven readings to retained expectations and link the rows.

## Tests To Write First

Compare all six lengths, probe the maximum and its successor, and verify links.

## Acceptance Criteria

Each affected row identifies a passing executable witness.

## Validation Plan

Run the focused suite and check generated fixture consistency.

## Playback / Witness

Use the retained ID to select a test.

## Risks

BMP-only examples cannot distinguish scalar counts from code units.
Include a supplementary character.

## Follow-On Debt

The existing Rewrite/Diff obligation stays separate.

## Retrospective

All seven retained cases now have executable witnesses. The first calibration
missed the six schema-1 committable rows. The suite now asserts their count.
