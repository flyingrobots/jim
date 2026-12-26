---
title: "DL-0173 - Observer lawpacks"
legend: "DL"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/297"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DL-0173 - Observer lawpacks

## Linked Issue

[Jim #297](https://github.com/flyingrobots/jim/issues/297)

## Decision Summary

Author TextWindow, CreateBuffer and DeclareCheckpoint in Edict. Give Echo
compiler-produced packages. Keep the integration harness outside the editor.

## Sponsored Human

A reviewer can check which text a checkpoint names and whether that text
survives reopening the worldline.

## Sponsored Agent

An agent can compare a reading with its basis and distinguish an unavailable
reading from an empty document.

## Hill

A test host can open an initial rope, read it and retain a checkpoint
proposition through the public Echo boundary.

## Current Truth

The [schema-2 edit](https://github.com/flyingrobots/jim/blob/a29771b499e1f51c8c27c00fca6e08cd1a1dde71/edict/replace-range/rope/src/ReplaceRange.edict#L1)
uses the Jim rope codec. The [product host](https://github.com/flyingrobots/jim/blob/a29771b499e1f51c8c27c00fca6e08cd1a1dde71/native/jedit-echo-host/src/host.rs#L225)
uses generated transport for creation. Those paths establish no evidence
for the three new packages.

## Problem

A compatibility handler could implement the required answer while leaving
the authored observer unable to make a decision.

## Scope

Prove a bounded text window first, initial buffer facts second and a
checkpoint proposition third. Verify the emitted packages independently
and exercise Echo retention.

## Non-Goals

The Jim state machine, production routing, save, undo and multi-range edits
are outside this slice.

## User Experience / Product Shape

This adds a conformance surface only. It has no rendered controls or journey.

## Runtime / API Contract

The harness supplies typed inputs and the compiler package. Jim owns the
meaning of text. Echo owns execution, admission and durable outcomes.
Use the same pinned Ambyte compiler and Echo provider as ReplaceRange.

## Lower Modes

Reject missing evidence, wrong bases and insufficient budgets explicitly.
An unavailable package must leave no durable write. Never consult the
compatibility host to answer a failed request.

## Data / State Model

A window states its basis, bounds, budget, coverage and support. Creation
installs initial rope facts. A checkpoint records an assertion about a
head without changing the canonical head or inventing a causal anchor.

## Accessibility Posture

The proof has no UI and uses text diagnostics.

## Localization / Directionality Posture

Aperture offsets count UTF-8 bytes regardless of text direction.

## Agent Inspectability / Explainability Posture

Verify source closure and emitted bytes separately from runtime outcomes.
Report an unsupported operation at the boundary where it stops.

## Linked Invariants

[Component ownership](../jim-component-ownership.md) owns the separation of
Jim application facts from Echo causal evidence.

## Design Alternatives Considered

### Option A — generated clients

The existing bindings can transport calls but cannot prove authored meaning.

### Option B — compiled operations

Exact packages allow the verifier to reject drift before host admission.

## Decision

Use compiled operations and an independent runtime witness.

## Implementation Slices

- [ ] Verify TextWindow with a bounded reading.
- [ ] Verify CreateBuffer against initial rope facts.
- [ ] Verify DeclareCheckpoint and unchanged text.
- [ ] Demonstrate recovery and typed refusals.

## Tests To Write First

Request each missing operation through the pinned compiler. Run the exact
output with a known UTF-8 input, a shorter aperture and an incorrect basis.
Compare snapshots before and after checkpointing and reopening.

## Acceptance Criteria

All three programs compile and pass the independent verifier. Echo runs
their exact bytes, returns evidence and recovers the durable outcomes
without application callbacks or fallback.

## Validation Plan

Run the compiler chain, focused Rust integration tests and Jim gates.
Reject a substituted package and stale or unavailable evidence.

## Playback / Witness

Record the package digests, chosen basis and queried byte extent. Reopen
the same WAL in a new host and compare observed facts.

## Risks

The pinned profile may reject an effect or result shape. Keep the existing
product route unchanged until the proof succeeds.

## Follow-On Debt

The active observer itself belongs to [Jim #295](https://github.com/flyingrobots/jim/issues/295).

## Retrospective

Implementation and runtime evidence are pending.
