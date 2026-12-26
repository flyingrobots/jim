---
title: "DL-0174 - Native ReplaceRange through Echo"
legend: DL
lane: design
issue: "https://github.com/flyingrobots/jim/issues/639"
status: active
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DL-0174 - Native ReplaceRange through Echo

## Linked Issue

[#639](https://github.com/flyingrobots/jim/issues/639)

## Decision Summary

Install the pinned rope effect package in the native host. Submit edits at
the observed head and report only the result of Echo's public tick.

## Sponsored Human

An editor user needs a selection on repeated text to affect that occurrence.

## Sponsored Agent

A reviewer needs to compare the actual edit receipt with the history tip.

## Hill

One native edit runs authored law on the same graph the user reads back.

## Current Truth

The native host runs a generated mutation against version-one rope facts.
The existing compiler proof runs on a seeded schema-two graph.

## Problem

The package needs a canonical head edge and content-addressed nodes.
Replacing just the submission call would leave no readable basis.

## Scope

Native edit admission, the corresponding graph representation, evidence,
and the existing consumers of committed text.

## Non-Goals

Browser admission, new commands and changing the pinned language.

## User Experience / Product Shape

### User Journey

Open text, select a span, replace it, and observe the resulting head.

### Wide UI Mockup

No layout change.

### Narrow UI Mockup

No layout change.

### Accessibility Considerations

Retain the existing obstruction surface.

## Runtime / API Contract

Validate the selected head before durable submission. Bind the package
identity at build time. Check the commit coordinate against the history tip.

## Lower Modes

Reject stale requests and unavailable evidence. Keep previous state visible.

## Data / State Model

Use the Buffer canonical head and immutable rope children in Echo.
Read retained heads at the same import anchor.

## Accessibility Posture

No new interaction or focus target.

## Localization / Directionality Posture

Ranges use UTF-8 offsets, independent of presentation direction.

## Agent Inspectability / Explainability Posture

Compare the binary response, exact package and post-edit observation.

## Linked Invariants

[Ownership](../jim-component-ownership.md) assigns admission and WAL to Echo.

## Design Alternatives Considered

### Option A — Commit through the authored operation

The package and receipt identify the actual write.

### Option B — Run a shadow edit

Two independent writes could disagree or recover differently. Reject it.

## Decision

Choose A. Retain the current product path until the candidate passes.

## Implementation Slices

- [x] Define the product evidence contract.
- [x] Exercise the pinned package and native graph together.
- [x] Switch submission, verify recovery and update current doctrine.

## Tests To Write First

Run repeated and multibyte edits in the product binary. Reject a stale
head after a successful edit and compare the graph and WAL.

## Acceptance Criteria

The authored digest rebuilds, the commit matches the tip, and refused
stale edits have no durable side effects.

## Validation Plan

Run the host suite, package rebuild, command witnesses and workspace tests.

## Playback / Witness

Use a private WAL per case and replay the file with a fresh process.

## Risks

An incompatible fact shape can break checkpoint and historical readings.

## Follow-On Debt

[W2 T2](https://github.com/flyingrobots/jim/issues/640) owns the authority gate.

## Retrospective

The native binary now reports the admitted package digest and Echo commit.
Repeated and multibyte selections failed first on absent evidence. Both now
produce the requested bytes, match the tip and reopen. A stale edit leaves
the observed root, commit and WAL length unchanged. The compiler reproduced
the installed bytes and a single changed byte failed the comparison.

The old tied-decision fixture initially lost a row because two authored edits
settled on successive ticks. Its schema-1 producer now lives only in the test
crate. Reading that WAL still exposes both decisions in one tick. Schema-1
buffers remain readable and require migration before editing.

Echo's observed state root covers only reachable facts. A same-length
replacement left it unchanged because the buffer is detached. The host test
therefore hashes the full store before and after a successful edit, checks
that the digest changes, then requires the stale retry to preserve it. The
binary test independently compares WAL length and commit identity.
