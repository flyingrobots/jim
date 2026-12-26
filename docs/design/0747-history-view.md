---
title: "DX-0747 - Inspect History in isolation"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/747"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0747 - Inspect History in isolation

## Linked Issue

[Render a selectable History view with explicit coverage](https://github.com/flyingrobots/jim/issues/747)

## Decision Summary

Exercise [instant preview](../adr/0001-history-instant-preview.md) through an isolated
monochrome fixture. A pure projection separates the inspected event, the live basis and
each reversal target. A fixed drawer keeps inspection stable while details change.

## Sponsored Human

A writer wants to understand what would disappear by returning to a previous greeting.

## Sponsored Agent

An agent needs to explain each status using explicit evidence even when the terminal clips it.

## Hill

A fixture can select an earlier append, show the result and explain how that result
differs from the live greeting without opening a buffer.

## Current Truth

[The provider contract](https://github.com/flyingrobots/jim/blob/b021bd1bf4be53980fc584769f22e589060397bb/src/ports/echo-history.ts#L32-L71)
distinguishes receipt identity, eligibility and coverage.
[The existing preview renderer](https://github.com/flyingrobots/jim/blob/b021bd1bf4be53980fc584769f22e589060397bb/src/ui/history-preview.ts#L11)
shows a heading, source and live basis. It has no event list or reversal summary.

## Problem

An old append can remove today's words. A highlighted submission can share a state with
other submissions. The list position cannot explain either fact.

## Scope

Render supplied observations, preserve selection by receipt and combine coverage across pages.

## Non-Goals

No host, registration, input routing, localized production strings, restore action or live entry point.

## User Experience / Product Shape

The preview shows the selected result. Minus and plus lines show what disappears and
appears relative to Live. The original event stays in the drawer. A missing selection clears
its detail. The fixture assumes History focus and read-only inspection without animation.

### User Journey

```mermaid
flowchart TD
  Select[Select receipt] --> Match{Still present?}
  Match -->|Yes| Inspect[Read preview and compare against Live]
  Match -->|No| Lost[Report lost selection]
  Lost --> Select
```

### Wide UI Mockup

![At 100 by 24, preview and difference sit beside the pinned summary and list](0747-wide.svg)

### Narrow UI Mockup

![At 24 by 12, a compact preview leaves room for one selected row and an exit hint](0747-narrow.svg)

### Accessibility Considerations

Monochrome labels describe selection and targets independently. Scroll within the
fixed detail line by grapheme. Keep full details available to a reader when the
fixed region clips a line.

## Runtime / API Contract

An internal view function takes immutable fixture observations and a selected receipt.
The renderer consumes a projection, dimensions and theme. Neither can submit an edit.

## Lower Modes

Expose a plain text reading order. Report stale evidence, retention gaps, unsupported
events and unavailable previews explicitly. Reserve confirmed empty for complete applicable evidence.

## Data / State Model

A local label abbreviates a receipt or basis only within this frame. Match on receipt
within a buffer and worldline. Use the supplied basis for state. Only explicit inverse evidence links events.
Retain the weakest coverage across supplied pages.

## Accessibility Posture

Separate summary lines and a selection marker carry meaning without color. Keep
inspection and exit visible even when reducing list capacity.

## Localization / Directionality Posture

Use English left-to-right fixtures. [Integration](https://github.com/flyingrobots/jim/issues/748)
owns localized input, directionality and command wiring.

## Agent Inspectability / Explainability Posture

Inspect the projected selection, coverage and accessible labels before clipping.

## Linked Invariants

[History evidence](0165-history-inspection.md#history-evidence) keeps selection local
and reversal eligibility independent. Equal text never establishes identity.

## Design Alternatives Considered

### Option A. Infer a current row

This saves space but invents a unique live submission in a mixed tick.

### Option B. Pin independent facts

This costs three rows and preserves both targets even when outside the loaded page.

## Decision

Use option B at every fixture size.

## Implementation Slices

- [x] Project fixture evidence and render the fixed History drawer.

## Tests To Write First

- [x] Exercise reordered, missing, stale and mixed submissions with independent targets.
- [x] Compare preview states, coverage combinations and responsive geometry.

## Acceptance Criteria

- [x] Prove every fixture case from #747 through the view and frame.
- [x] Keep production entry points disabled.

## Validation Plan

```sh
npx tsc -p tsconfig.json
node scripts/copy-assets.mjs
node --test --test-concurrency=1 spec/history-view.spec.mjs
npm run quality
```

## Playback / Witness

Run the focused spec to exercise the greeting at 100 × 24, 48 × 18 and 24 × 12.
The fixtures supply selection directly. There is no production key sequence.

## Risks

A late response could show the previous selection. A final complete page could mask
an earlier gap. Exercise each with a positive control.

## Follow-On Debt

[Workspace integration](https://github.com/flyingrobots/jim/issues/748) and
[restoration](https://github.com/flyingrobots/jim/issues/749) remain separate.

## Retrospective

[The projection](https://github.com/flyingrobots/jim/blob/00e36cf42b6a3fbfef84bd991a6e572c128db55f/src/ui/history-observation.ts#L150)
preserves a receipt within the same buffer and worldline when the live head advances.
[The refresh test](https://github.com/flyingrobots/jim/blob/00e36cf42b6a3fbfef84bd991a6e572c128db55f/spec/history-view.spec.mjs#L234)
caught the initial loss of selection. The old comparison expires independently.

[The renderer](https://github.com/flyingrobots/jim/blob/00e36cf42b6a3fbfef84bd991a6e572c128db55f/src/ui/history-view.ts#L59)
gives retention gaps priority on small frames. Full coverage, preview and details remain
available in the projection. A detail offset counts graphemes. The comparison shows one
replacement span, including a separating space when one precedes the changed words.

A proven inverse retains the receipt even when its source is outside the loaded rows.
A stale page leaves selection unverified. Only an applicable refresh can establish loss.

The 66 fixture checks cover simulated observations, including a 24 × 12 frame in
which only one event fits. This fixture has no workspace route, host or confirmation.
[PR #817](https://github.com/flyingrobots/jim/pull/817) leaves the integration boundary intact.

Short off-page receipts fit beside the outside marker. Longer ones use frame-local
references such as `@1` and `@2`, assigned in receipt order across known targets. The
full summary preserves the receipt. Compare these references only within one frame.
Control characters and backslashes use visible escapes so a tab, newline and literal
backslash remain distinguishable in the comparison.

A trailing space appears as `\s` in the preview and comparison. Runs longer than
four spaces show a count such as `\s{51}`. A literal backslash is doubled first.
When traversal can continue, **More pages** stays beside the exit hint. This leaves
space for a retention gap above the list even at 24 × 12.
