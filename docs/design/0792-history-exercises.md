---
title: "DX-0792 - Run the History exercises with Node"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/792"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0792 - Run the History exercises with Node

## Linked Issue

[Jim #792](https://github.com/flyingrobots/jim/issues/792)

## Decision Summary

Share an in-memory TypeScript exercise model and terminal adapter between two entry points.

## Sponsored Human

A reader compares two ways of inspecting a greeting before restoring it.

## Sponsored Agent

A maintainer needs reproducible screen checks without an interpreter dependency on Python.

## Hill

Run each exercise and its keyboard witness from a clean checkout with Node alone.

## Current Truth

The [TRAIN exercises](https://github.com/flyingrobots/jim/tree/37490878a3f0c2db6c76e8b94ede854587292604/prototypes)
use curses. Only the revised exercise ships a scripted check.

## Problem

The three Python files block #683.

## Scope

Port both entry points, the check and the two command guides.

## Non-Goals

Leave the pinned #755 study and #748 production work alone.

## User Experience / Product Shape

The drawer retains live text on selection. The revision previews immediately and
requires Enter to restore. Esc cancels.

## Runtime / API Contract

Node decodes terminal keys, sends actions to the scene and displays a clipped frame.

## Lower Modes

Keep the editor text and status legible down to 24 columns by 12 rows.

## Data / State Model

Keep ordered changes, selection, focus and undo and redo targets in memory.

## Accessibility Posture

Label selection and preview in text independently of colour.

## Localization / Directionality Posture

Preserve the English left-to-right fixtures.

## Agent Inspectability / Explainability Posture

Assert rendered lines and change provenance after scripted input.

## Linked Invariants

[DX-0165](0165-history-inspection.md) separates inspection from restoration.

## Design Alternatives Considered

Separate ports would duplicate the fixture and risk divergent greetings.

## Decision

Keep the difference in preview and Enter behaviour explicit in the scene.

## Implementation Slices

- [x] Define the comparison.
- [x] Port the witness and both exercises.
- [x] Verify the commands and document differences.

## Tests To Write First

Check the same keys at four sizes, cancellation, restore, undo, redo and partial history.

## Acceptance Criteria

Both commands run without Python. A wrong preview fails the check.

## Validation Plan

Compare fixed traces with TRAIN and deliberately change the displayed revision in isolation.

## Playback / Witness

Select with j and k, switch focus with Tab and cancel with Esc.

## Risks

Terminal escape timing may differ. Preserve the original study revision for research.

## Follow-On Debt

The parent audit remains in #683.

## Retrospective

The original check and the TypeScript witness passed. A live-text substitution
failed at S02. In isolated terminals, 13 captures per exercise at each of
100 × 24, 76 × 18, 48 × 18 and 24 × 12 matched TRAIN in visible text.
The comparison excludes styling and latency. The Node processes ran with
an empty executable search path. The pinned study remains unchanged.
