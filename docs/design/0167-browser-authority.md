---
title: "DX-0167 - Require an Echo session in the browser"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/756"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-20"
updated: "2026-12-20"
---

# DX-0167 - Require an Echo session in the browser

## Linked Issue

[Jim #756](https://github.com/flyingrobots/jim/issues/756)

## Decision Summary

Refuse browser startup before touching files or the canvas when the host omits Echo.

## Sponsored Human

A writer should know when an edit cannot be committed.

## Sponsored Agent

An embedding client needs a deterministic failure before mounting.

## Hill

A missing WASM module cannot produce a single edit receipt.

## Current Truth

Browser composition substitutes a mutable map when Echo is absent.

## Problem

Local counters can pass for causal evidence.

## Scope

Browser composition, demo load failure, removal of browser storage overrides and direct file setters, and isolation of the fake host.

## Non-Goals

Echo admission, disclosure and recovery require separate provider work.

## User Experience / Product Shape

### User Journey

Load the editor with Echo or see the reason editing is unavailable.

### Wide UI Mockup

The mount point displays the failure in place of the canvas.

### Narrow UI Mockup

The same text wraps at the viewport edge.

### Accessibility Considerations

Use selectable DOM text.

## Runtime / API Contract

Require an injected logged Echo host. Reject missing authority at each public
composition boundary before consuming external input. Remove the local change
callback that only the substitute host used.

## Lower Modes

Failure leaves no editable surface.

## Data / State Model

File inputs are external seeds. Only the injected host can return a commit.

## Accessibility Posture

Failure requires no keyboard navigation.

## Localization / Directionality Posture

Match the existing English demo asset error.

## Agent Inspectability / Explainability Posture

A failed mount throws an explicit error. No receipt is generated.

## Linked Invariants

[Jim ownership](../jim-component-ownership.md) governs observer symmetry.

## Design Alternatives Considered

### Option A: Keep the local preview

Its synthetic receipts violate the observer contract.

### Option B: Require injection

This makes an unavailable provider visible before opening a buffer.

## Decision

Choose B. Injection alone cannot prove the provider enforces disclosure.

## Implementation Slices

- [x] Exercise absent authority.
- [x] Require injection and isolate the fake.

## Tests To Write First

Attempt direct composition and mounting without authority. Record storage access.

## Acceptance Criteria

Both boundaries refuse. The demo reports load failure. Injected editing works.

## Validation Plan

Compile TypeScript, run browser and receipt tests, then run quality checks.

## Playback / Witness

Load the demo without the WASM asset and check the mount point.

## Risks

Desk must supply its session before adopting this version.

## Follow-On Debt

[Jim #752](https://github.com/flyingrobots/jim/issues/752) and
[Desk #124](https://github.com/flyingrobots/desk/issues/124) cover the embedding contract.

## Retrospective

All 130 focused tests passed. The missing-session cases reached the DOM or constructed a workspace before the fix. The storage probe recorded a read and a write. The updated adapter refuses export without a sink and preserves the prior external fingerprint if the sink throws or returns a value. A synchronous sink must complete before returning undefined. Desk still needs its session before adoption.
