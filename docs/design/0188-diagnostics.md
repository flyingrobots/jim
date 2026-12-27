---
title: "WF-0188 - Jump from compiler output to source"
legend: "WF"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/188"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# WF-0188 - Jump from compiler output to source

## Linked Issue

[Jim #188](https://github.com/flyingrobots/jim/issues/188)

## Decision Summary

Feed a verified reading to a trusted host checker on stdin. Bind its reports to that reading.

## Sponsored Human

An editor following a compiler error after deleting earlier text.

## Sponsored Agent

A native client inspecting command evidence before choosing a jump.

## Hill

Select a report after an edit and find the surviving character.

## Current Truth

Jim supports diagnostic anchors. A caller still has to interpret tool output.

## Problem

Reusing the original column after an edit can select unrelated text.

## Scope

One native session and an explicit host command with a known working directory.

## Non-Goals

No terminal binding, project discovery, shell interpolation or Echo execution claim.

## User Experience / Product Shape

### User Journey

Run a checker, inspect both streams, select a diagnostic and request its current placement.

### Wide UI Mockup

No view changes.

### Narrow UI Mockup

The same API serves both widths.

### Accessibility Considerations

Messages and locations are available independently of colour.

## Runtime / API Contract

The caller selects a trusted absolute executable and arguments. Clear the inherited
environment. Accept only reports for the supplied source name in
`name:line:column:message` format with one-based UTF-8 byte columns.

## Lower Modes

Keep malformed output as bytes. Expose launch failure separately from nonzero exit.
Propagate anchor refusals without falling back to stale coordinates.

## Data / State Model

A caller-held host transcript retains command, directory, environment digest,
exit facts, source and stream hashes, raw output and diagnostic intervals.

## Accessibility Posture

Expose plain messages and a selectable sequence.

## Localization / Directionality Posture

Preserve tool text. Coordinates follow logical byte order.

## Agent Inspectability / Explainability Posture

Only placement carries Jim evidence. A command result is host evidence.

## Linked Invariants

Follow [component ownership](../jim-component-ownership.md) and the existing Session anchor law.

## Design Alternatives Considered

### Option A: Store columns

Cheap but invalidated by edits.

### Option B: Resolve intervals

Existing anchor recovery can refuse deleted targets.

## Decision

Use interval resolution and return a placement for the editor to select.

## Implementation Slices

- [x] Capture host output and navigate parsed diagnostics.

## Tests To Write First

Exercise both streams, obstruction, invalid locations and a jump after editing.

## Acceptance Criteria

Inspect provenance, process facts and hashes and resolve a real diagnostic across an edit.

## Validation Plan

Run the native integration witness, anchor tests, formatting and Clippy.

## Playback / Witness

From `native/jedit-echo-host`, run `cargo test --locked --test jim_diagnostics`.
The witness uses `HostCheck::new` with an absolute executable and working
directory, literal arguments and a logical filename. Call `run(&session)`,
inspect `outcome` and select a row from `diagnostics`. Its `jump(&session)`
returns the current placement. The caller controls the visible selection.

## Risks

Only invoke trusted, terminating checkers with bounded output. The host is responsible for isolation.

## Follow-On Debt

None identified.

## Retrospective

The native witness ran awk over the projected text. It retained exit code 7,
the echoed source and a stderr report. After deletion of the preceding byte,
the interval for é moved from 1..3 to 0..2. A separate witness deleted the
target itself and received Swallowed. Missing executables yielded an obstruction.
