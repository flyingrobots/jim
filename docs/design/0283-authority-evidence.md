---
title: "DX-0283 - Authority evidence"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/283"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0283 - Authority evidence

## Linked issue

[Jim #283](https://github.com/flyingrobots/jim/issues/283)

## Decision summary

Collect the Node test shards and the native Echo release witness selected
by the CI planner into a versioned JSON manifest. Verify it against the
tested Git commit, the plan, and the pinned package identities.

## Sponsored human

A reviewer needs counts from the tested revision even after the author
adds tests during review.

## Sponsored agent

A release agent needs to reject missing evidence and distinguish
compatibility execution from an authored operation.

## Hill

The aggregate job can reproduce a summary from observed results and reject
stale or skipped required evidence through a command-line verifier.

## Current truth

The [shard runner](https://github.com/flyingrobots/jim/blob/a29771b499e1f51c8c27c00fca6e08cd1a1dde71/scripts/ci/run-shard.mjs#L40)
reports process status and spec count. The
[native witness](https://github.com/flyingrobots/jim/blob/a29771b499e1f51c8c27c00fca6e08cd1a1dde71/scripts/jedit-echo-host-witness.mjs#L101)
emits installed package and receipt data independently.
[PR #282](https://github.com/flyingrobots/jim/pull/282) illustrates how a
copied total can lag a new test.

## Problem

Readers cannot bind those counts and the selected witnesses to a single
tested commit and CI plan.

## Scope

Collect structured test events and native outcomes, check identities,
publish JSON, and derive the count summary from it.

## Non-goals

This evidence does not authorize operations, certify the complete Gate E
proof, count Rust or compiler tests, or change which jobs the planner runs.

## User experience / product shape

Reviewers open the aggregate check, inspect counts and witness outcomes,
and can download JSON for verification. Missing results fail the check.
Rerun the affected workflow to collect fresh evidence.

## Runtime / API contract

The manifest identifies the commit, run, planned commands, observed
totals, required witness outcomes and package provenance. The verifier
compares the manifest with independently supplied expected gates and the
checked-out build. Unexpected fields and incomplete required results fail.

## Lower modes

The command emits plain text without a terminal. Missing native evidence
or a failed test must remain visible in the result.

## Data / state model

The source is the runner event stream or native report. Each CI job writes
an observation. The aggregate derives one manifest per run. Operation
evidence is opaque. Exclude raw errors, source text, paths and timestamps.

## Accessibility posture

Named statuses appear in plain text. No color or pointer action is required.

## Localization / directionality posture

Only CI output changes. Product catalogs and layout are unchanged.

## Agent inspectability / explainability posture

A versioned schema and a verifier let agents reject stale and inconsistent
claims without parsing review prose.

## Linked invariants

Keep [CI job selection](../method/ci.md) and Echo authority intact.
Exercise the actual runner and native process.

## Design alternatives considered

Parsing TAP from a log would couple totals to presentation, escaping and
nested test output. The runner supplies typed events directly.

## Decision

Use structured observations with an allowlist for retained fields.

## Implementation slices

- [x] Capture shard and native observations with regression witnesses.
- [x] Verify the build and gate set, retain JSON and summarize results in CI.

## Tests to write first

Exercise a live witness, a failure, skipped tests, mismatched builds and
plans, and an unexpected field. Check that summaries agree with JSON.

## Acceptance criteria

The two slices satisfy [the issue contract](https://github.com/flyingrobots/jim/issues/283)
when CI retains the manifest and verifies its correspondence to this run.

## Validation plan

Build Jim, run the focused Echo evidence spec and the workflow checks,
then run the repository gates.

## Playback / witness

The native witness uses its temporary WAL. Compare the recorded generated
package with the observed package. Exercise verification again with a
different gate set and expect a refusal.

## Risks

A duplicate or missing observation could hide an omitted test. Use an
independent expected set and reject incomplete runs.

## Follow-on debt

[Gate E](https://github.com/flyingrobots/jim/issues/143) owns the authored
native proof. [#254](https://github.com/flyingrobots/jim/issues/254) owns
the wider architecture regression suite.

## Retrospective

[PR #812](https://github.com/flyingrobots/jim/pull/812) implemented
[the collector and verifier](https://github.com/flyingrobots/jim/blob/3ab0672c992aaf2dc3938465798a4e2dca69f435/scripts/ci/authority-manifest.ts).
The implementation also checks the workflow run and attempt to prevent
partial reruns from combining observations. The CLI generates the JSON
Schema from its runtime definitions.

The [regression tests](https://github.com/flyingrobots/jim/blob/3ab0672c992aaf2dc3938465798a4e2dca69f435/spec/echo-authority-evidence.spec.mjs)
exercised the native witness and verified rejection of a stale build, a
different plan and a skipped required test. The local Echo authority
shard and the generated summary agreed on every count. Hosted workflows
retain the evidence for reviewers.

The installed compatibility route remains distinct from the authored
execution proof in [#143](https://github.com/flyingrobots/jim/issues/143).
The [CI guide](../method/ci.md#verify-authority-evidence) explains how
[#254](https://github.com/flyingrobots/jim/issues/254) can check a run.
