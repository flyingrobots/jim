---
title: "RE-0169 - Echo settlement evidence for the portable text trial"
legend: "RE"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/764"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-20"
updated: "2026-12-20"
---

# RE-0169 - Echo settlement evidence for the portable text trial

## Linked Issue

[Jim issue 764](https://github.com/flyingrobots/jim/issues/764) tracks Echo evidence for the [portable model trial](https://github.com/flyingrobots/jim/issues/760).

## Decision Summary

Measure the existing Echo target with synthetic edits and retained outcomes. Require explicit support for the shared profile. Keep the compatibility host and the authored rope package distinguishable throughout.

## Sponsored Human

A reviewer needs to know whether a losing edit wrote anything and whether the same decisions survive a fresh host.

## Sponsored Agent

An agent needs raw evidence references and typed results for each supported step. An unsupported step must end the trace.

## Hill

A reviewer can replay a collision against a locked package and inspect what Echo actually settled.

## Current Truth

The [authored edit](../../edict/replace-range/rope/src/ReplaceRange.edict) imports Echo. The [existing witness](../../native/jedit-echo-host/tests/replace_range_tick.rs) seeds a graph and checks single edits. Its lawpack builder reads type identities from acceptance data.

## Problem

Physical parent staleness can have causes other than a text change. A receipt alone cannot establish the text, disclosure rights or support for a portable operation.

## Scope

Exercise real settlement, readback and reopening. Check that changing synthetic data cannot change the declared physical law. Expose support limits to the common trial.

## Non-Goals

This cycle makes no production cutover, runtime changes or durable change to the [component ownership rules](../jim-component-ownership.md).

## User Experience / Product Shape

This is a repository witness. The editor has no new controls.

## Runtime / API Contract

Drive the installed package through Echo's filesystem write-ahead log and scheduler. Freeze two invocation envelopes at one basis before the first tick. Distinguish acceptance, deferral and terminal outcomes. A second host must recover both decisions and the winning bytes. Compare exact retries with their original submissions.

## Lower Modes

The trial consumes one JSON scenario and emits one JSON response on standard output. Stop at the first unsupported operation. Never synthesize a missing reading or commit.

## Data / State Model

The graph and retained operation outcomes own actual state. The byte splice used to check readback is independent. A new temporary store isolates each run. An unrelated fixture fact cannot grant additional access.

## Accessibility Posture

All evidence is machine readable and usable without colour, layout or focus.

## Localization / Directionality Posture

The witness introduces no user interface strings. Offsets count bytes in unnormalized text.

## Agent Inspectability / Explainability Posture

Record the installed package identity, competing occurrence identities, terminal outcomes and recovered state. Distinguish physical charges from logical work.

## Linked Invariants

Preserve published identities and application boundaries. Never route an unavailable operation to a substitute executor.

## Design Alternatives Considered

### Compatibility host

The host can exercise import and observation but its native planner cannot establish the authored package's behaviour.

### Authored package

The retained compiler artifact supports exact-basis effects. Its requirements constrain which profiles it can serve.

## Decision

Use the authored package as the physical witness and disclose missing portable obligations before running the shared profile.

## Implementation Slices

- [ ] Specify the unsupported profile, declared law and collision witness.

- [ ] Implement and validate the supported surface and publish gaps.

## Tests To Write First

Verify that an unrelated fact leaves the law unchanged, an unsupported profile stops before writes, and two overlapping edits produce one durable winner with unchanged state after redelivery.

## Acceptance Criteria

A reviewer can identify the exact artifact, reproduce measured results and see which mandatory cases lack support.

## Validation Plan

Run focused Node tests, the Rust integration witness and applicable quality checks. Compare declared law bytes against the checked-in package inputs.

## Playback / Witness

Use the pinned package with fresh local storage and synthetic inputs. Compare committed bytes with the original slice replacement. Repeat lookup after dropping the host and reopening its log.

## Risks

Echo orders simultaneous candidates by ingress identity. Report the actual schedule. Reversing call order alone cannot prove the opposite schedule.

## Follow-On Debt

[Jim issue 759](https://github.com/flyingrobots/jim/issues/759) owns witnessed admission. [Jim issue 758](https://github.com/flyingrobots/jim/issues/758) owns public historical observations.

## Retrospective

Implementation evidence is pending.
