---
title: "DX-0362 - Pin Graft results to a live reading"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/362"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0362 - Pin Graft results to a live reading

## Linked Issue

[Jim #362](https://github.com/flyingrobots/jim/issues/362)

## Decision Summary

Let a Graft provider consume the latest validated Jim text. Check freshness
both when parsing finishes and when a caller reads the result.

## Sponsored Human

An editor who types while a structural query runs.

## Sponsored Agent

A client asking which reading supplied a structural answer.

## Hill

An edit can settle without waiting for the parser.

## Current Truth

The direct host validates a bounded projection on open and after each key.
It has no structural query.

## Problem

A late parser answer could decorate a different text.

## Scope

One optional query per invocation on the Jim host client.

## Non-Goals

Parser installation, terminal decoration, file reads and edits by Graft.

## User Experience / Product Shape

### User Journey

Open text, start parsing, edit, then request structure again.

### Wide UI Mockup

No visual change.

### Narrow UI Mockup

No visual change.

### Accessibility Considerations

Plain text remains available independently of parsing.

## Runtime / API Contract

Call projectStructure with an asynchronous provider. Read current() on
the returned handle at display time. Missing structure yields undefined.

## Lower Modes

Withhold results after obstruction or close.

## Data / State Model

Capture an immutable session-local reading with text, basis, sequence and
request ID. Compare snapshot identity so even a return to equal text
cannot revive a discarded answer.

## Accessibility Posture

No keyboard or focus changes.

## Localization / Directionality Posture

Preserve the exact Unicode text.

## Agent Inspectability / Explainability Posture

Return the supplying reading alongside the provider value.

## Linked Invariants

Refines [projection ownership](../jim-component-ownership.md).

## Design Alternatives Considered

### Option A: Read the file

Misses unsaved changes.

### Option B: Observe the host

Reuses validated live text and requires no second editor.

## Decision

Use option B. Parser work stays outside the transport queue.

## Implementation Slices

- [x] Exercise and implement the host query.

## Tests To Write First

Delay a result across an edit. Check a fresh answer and its expiration.

## Acceptance Criteria

Only the current reading can supply structure.

## Validation Plan

Run the host client spec, TypeScript checks and quality gate.

## Playback / Witness

Control parser completion with a promise while the native host applies a key.

## Risks

A caller caching a detached value loses the freshness check.

## Follow-On Debt

Parser coverage remains outside this issue.

## Retrospective

The native session witness held the first answer across a case toggle,
then toggled back. Both superseded handles withheld their results. The
provider was controlled by the test. No Graft parser was installed.
