---
title: "DX-0360 - Route direct files by language"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/360"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0360 - Route direct files by language

## Linked Issue

[Jim #360](https://github.com/flyingrobots/jim/issues/360)

## Decision Summary

Select a frozen language and paint mode once from the resolved filename.

## Sponsored Human

An editor opening a Markdown heading.

## Sponsored Agent

A provider parsing the same text for structure.

## Hill

Both consumers see the same choice across edits.

## Current Truth

The terminal clips plain text. The structural callback receives a live reading.

## Problem

Separate suffix tables can disagree.

## Scope

Route Markdown, plain text, TeX, selected source and configuration suffixes.

## Non-Goals

Plugins, parser installation, workspace revival and full tokenization.

## User Experience / Product Shape

### User Journey

Open notes.md and see a heading emphasized.

### Wide UI Mockup

The heading stays above the status row.

### Narrow UI Mockup

Clip before emphasis.

### Accessibility Considerations

Keep literal markers visible.

## Runtime / API Contract

Pass the session mode to terminal paint and as a second provider argument.

## Lower Modes

Unknown suffixes use plain text. Pipes retain the existing JSON shape.

## Data / State Model

The mode belongs to the host session and never enters Echo state.

## Accessibility Posture

Emphasis is optional information.

## Localization / Directionality Posture

Match extensions independently of locale. Preserve text order.

## Agent Inspectability / Explainability Posture

Providers can inspect language and render family directly.

## Linked Invariants

Keep the [live reading check](0362-graft-reading.md).

## Design Alternatives Considered

### Option A: Detect in each consumer

This duplicates fallback policy.

### Option B: Bind at open

The resolved path is already available.

## Decision

Use option B.

## Implementation Slices

- [x] Share file routing and test both consumers.

## Tests To Write First

Compare modes on known and unknown paths and verify terminal output.

## Acceptance Criteria

Both consumers agree, including on fallback.

## Validation Plan

Run focused specs, TypeScript and quality checks.

## Playback / Witness

Compare the same heading in Markdown and an unrecognized file.

## Risks

Names can misrepresent content. Keep the decision advisory.

## Follow-On Debt

None identified.

## Retrospective

The injected transport returned a validated opening projection. Eight cases
first failed because the provider received no mode. The expanded witness
checks eleven paths, rendered prefixes, unchanged JSON and result expiry
on close. It does not launch a native process or install a parser.
