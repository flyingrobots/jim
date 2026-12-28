---
title: "DX-0577 - Read packed logo colours"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/577"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0577 - Read packed logo colours

## Linked Issue

[Jim #577](https://github.com/flyingrobots/jim/issues/577)

## Decision Summary

Name blank glyphs and packed palette rules inside the standalone logo renderer.

## Sponsored Human

A theme author needs the canvas background to show through blank cells.

## Sponsored Agent

A maintainer needs to find the packing order without tracing bit operations.

## Hill

Render the same cells across sizes and themes with explicit format rules.

## Current Truth

[The compositor and decoder](https://github.com/flyingrobots/jim/blob/f120200f1c413972203da4304fa94a45eb467a2a/src/ui/jim-logo-screen.ts#L193-L235)
compare two blanks inline and subtract one from palette indices.
[Workspace retirement](https://github.com/flyingrobots/jim/commit/b6d230fac5df4faea39327ec7bdc01263610ee1d)
removed the startup caller and its integration tests.

## Problem

Zero denotes transparency while the first colour has index one.
An unexplained offset makes this distinction easy to miss.

## Scope

Keep the predicate and constants private to jim-logo-screen.ts.

## Non-Goals

Leave workspace retirement, artwork, the RGB cache and generation alone.

## User Experience / Product Shape

No change to visible output or startup.

## Runtime / API Contract

Space and blank Braille preserve the underlying cell. Keep renderJimLogoScreen unchanged.

## Lower Modes

Small surfaces retain their existing fit threshold.

## Data / State Model

Read two indices per byte, high nibble first. A missing byte yields two transparent pixels.

## Accessibility Posture

Keep theme contrast and hue checks.

## Localization / Directionality Posture

No text changes.

## Agent Inspectability / Explainability Posture

Inspect the predicate and decoder alongside the standalone render specs.

## Linked Invariants

The [title screen](../topics/ui/title-screen.md) renders the artwork before the workspace opens a file.

## Design Alternatives Considered

A public decoder would expand the API for a private asset.

## Decision

Use local names and keep the existing nibble mask.

## Implementation Slices

- [x] Name both rules and verify unchanged output.

## Tests To Write First

Keep the refactor specs unchanged. Check for the missing names before editing
and capture baseline rendered cells for comparison.

## Acceptance Criteria

Both blank glyphs remain transparent and packed colours retain their order.

## Validation Plan

Typecheck, run quality, both logo specs, CLI startup and workspace launch.

## Playback / Witness

Compare every rendered cell across available themes at representative sizes.

## Risks

Reversing nibbles could shift adjacent colours without changing the bounds.

## Follow-On Debt

None identified.

## Retrospective

Quality, TypeScript and all 20 logo and CLI startup tests passed.
The same 91,480 cells across eight themes and three sizes produced
identical hashes before and after the change. Five retirement checks passed.
The production graph check omitted jim-file-mode.ts on the baseline and
after this refactor.
