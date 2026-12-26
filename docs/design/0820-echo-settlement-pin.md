---
title: "DX-0820 - Echo settlement pin"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/820"
status: "landed"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0820 - Echo settlement pin

## Linked Issue

- https://github.com/flyingrobots/jim/issues/820

## Decision Summary

Lock every Echo consumer to the merge of flyingrobots/echo#1870. Keep the
compiler fixed and qualify the runtime at Jim's native boundary.

## Sponsored Human

An editor user needs an interrupted edit to retain a single outcome.

## Sponsored Agent

A build agent needs reproducible compiler output and exact runtime identities.

## Hill

The native tests can pin four continuation packages and distinguish authority
epochs before #301 uses them for editor input.

## Current Truth

The [native manifest](https://github.com/flyingrobots/jim/blob/e00fda842184b8a04d100ba78434f52a7b0c2a1d/native/jedit-echo-host/Cargo.toml#L21)
selects Echo 240b2017. It predates both the sequence policy and the realm.

## Problem

A single installed child cannot establish atomic editor and buffer settlement.

## Scope

Native host, lawpack, rope runners, mutation tooling and generated locks.

## Non-Goals

Editor transitions belong to #301. Constellation evidence belongs to #641.

## User Experience / Product Shape

The terminal keeps its existing behavior. No controls or layout change.

## Runtime / API Contract

Bind each component to its package digest. Bind the attempt to the realm and
epoch. A changed package under an existing pin must fail before execution.

## Lower Modes

Reject missing or invalid evidence. Keep existing recovery checks enabled.

## Data / State Model

One immutable Echo Git revision across every manifest and lock.

## Accessibility Posture

No new interaction surfaces.

## Localization / Directionality Posture

Text handling stays unchanged.

## Agent Inspectability / Explainability Posture

Inspect Cargo sources, the toolchain lock and native test results.

## Linked Invariants

See [component ownership](../jim-component-ownership.md) for combined settlement.

## Design Alternatives Considered

### Option A - Split pins

A test-only dependency would leave the actual host unqualified.

### Option B - One revision

Rebuilding all artifacts costs more but tests the deployed dependency.

## Decision

Use [60bc1f2e](https://github.com/flyingrobots/echo/commit/60bc1f2e37bf5db40111622dd5666c53329574e5)
throughout. It includes both prerequisite merges.

## Implementation Slices

- [x] Identify the common runtime and proof boundary.
- [x] Prove the missing contract and refresh dependencies.
- [x] Qualify the host and generated packages.

## Tests To Write First

Exercise sequence pinning, byte substitution and attempt separation by epoch.

## Acceptance Criteria

The old runtime fails the new test at compile time. The new one passes it,
existing authored operations and recovery. Every active lock agrees.

## Validation Plan

Run the relock checks, native suite, package verification and repository gates.

## Playback / Witness

Run the native ReplaceRange negative integration test with locked dependencies.

## Risks

The policy builder alone cannot attest a running observer. #301 must execute it.

## Follow-On Debt

Tracked by #301. #822 covers automatic rope lock and provenance refresh.

## Retrospective

The [native tests](https://github.com/flyingrobots/jim/blob/79ef57191f28974368307fd43ee9570aaf21f740/native/jedit-echo-host/tests/support/settlement_pin.rs#L6)
failed to compile at the old pin (E0432 and E0599). Both passed at the new
pin. The rope package reproduced byte for byte. Its toolchain digest and
fixture provenance needed a separate refresh. The native proof, package
chain, observer builds and mutation with calibration passed. The native
suite passed 201 tests with four ignored. The JavaScript suite passed
1,557 with eight skips. No terminal input path changed.
