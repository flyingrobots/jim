---
title: "DX-0143 - Native operation proof"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/143"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0143 - Native operation proof

## Linked issue

[Gate E](https://github.com/flyingrobots/jim/issues/143)

## Decision summary

Designate the rope ReplaceRange operation. Rebuild its package with the
pinned compiler, run it through the native product host and exercise two
ways to omit admission. Emit a verdict with the observed trace.

## Sponsored human

A maintainer needs to know that an edit actually required the compiled law.

## Sponsored agent

A release agent needs one machine-readable result tied to a revision.

## Hill

A reviewer can reproduce the evidence from three clean checkouts.

## Current truth

[Compilation](https://github.com/flyingrobots/jim/blob/b021bd1bf4be53980fc584769f22e589060397bb/edict/replace-range/tests/rope-static-bound.mjs#L101)
checks the package lock.
[The host](https://github.com/flyingrobots/jim/blob/b021bd1bf4be53980fc584769f22e589060397bb/native/jedit-echo-host/src/host/buffer.rs#L122)
uses the authored operation.
[The product witness](https://github.com/flyingrobots/jim/blob/b021bd1bf4be53980fc584769f22e589060397bb/scripts/jedit-echo-host-witness.mjs#L45)
compares its receipt with the tip.

## Problem

A successful edit alone cannot show what happens without admission.

## Scope

Verify the rebuild, package admission, invocation, mutation and both refusals.

## Non-goals

Other operations, browsers and changes to product authority are outside this proof.

## User experience / product shape

Run a command and inspect JSON. A failing stage blocks the verdict.

## Runtime / API contract

Bind the package digest, host receipt, observed graph change and negative
controls to the tested commits. Fail closed if a required observation is absent.

## Lower modes

The command works in a pipe and signals failure by exit status.

## Data / state model

Use fresh temporary write-ahead logs. Hash the canonical graph in tests to
include detached rope facts. Keep host scheduling and reads unchanged.

## Accessibility posture

Verdicts use words and do not require color.

## Localization / directionality posture

Machine output uses stable keys. Product strings stay unchanged.

## Agent inspectability / explainability posture

Keep the evidence and its digest together so consumers can check the record.

## Linked invariants

Complement the [aggregate manifest](0283-authority-evidence.md). Echo retains
mutation authority under the [ownership rules](../jim-component-ownership.md).

## Design alternatives considered

A caller could supply labels claiming admission. Running with the package
absent directly tests that claim.

## Decision

Exercise both the former generated mutation and the normal edit on a
runtime missing the package. Require the same edit to work with admission.

## Implementation slices

- [x] Exercise native admission and refusal in isolated hosts.
- [x] Compile the pinned operation and validate the trace and verdict.

## Tests to write first

Check the admitted edit, missing package, legacy mutation and incomplete traces.

## Acceptance criteria

[The issue contract](https://github.com/flyingrobots/jim/issues/143)
requires fresh compilation and a verifiable native result for each operation.

## Validation plan

Run the focused native and command tests, then the full proof and quality gate.

## Playback / witness

Use the command in the [CI guide](../method/ci.md) to inspect the verdict.

## Risks

A stale binary can mask a failure. Build from the checked sources in this run.

## Follow-on debt

The [wider architecture suite](https://github.com/flyingrobots/jim/issues/254)
remains separate.

## Retrospective

[The native test](https://github.com/flyingrobots/jim/blob/de2310ddd30abd67c67ef78a4363e50ab7c51057/native/jedit-echo-host/src/host/gate_e.rs)
captures the submission ID only in test builds. That lets the test read
Echo's invocation admission evidence and match its commit with the
observed text. Installing the package in the missing-package control
made that control fail on a successful edit.

[The command](https://github.com/flyingrobots/jim/blob/dd2fa2e9395fca98cc223415c0b9618715f0c6c3/scripts/ci/native-proof.ts)
shares the aggregate's digest checks and the compiler's locked rebuild.
The parser rejected missing admission, changed graph hashes on refusal,
duplicate records and a mismatched history tip. The standalone verdict
covers one native operation. The aggregate retains its existing scope.

[PR #816](https://github.com/flyingrobots/jim/pull/816)
