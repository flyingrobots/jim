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

The [authored edit](../../edict/replace-range/rope/src/ReplaceRange.edict) imports Echo. The [existing witness](../../native/jedit-echo-host/tests/replace_range_tick.rs) seeds a graph and checks single edits. The lawpack builder now derives type IDs from named schema declarations. The retained compiler artifact and both lawpacks keep their previous identities.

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

- [x] Specify the unsupported profile, declared law and collision witness.

- [x] Implement and validate the supported surface and publish gaps.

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

[Pull request 767](https://github.com/flyingrobots/jim/pull/767) adds two separate witnesses. The compatibility run can exercise the native text contract. The authored run covers the actual compiled edit on a seeded Echo graph. Neither runtime surface establishes the complete portable profile.

### Reproduce the controls

Run the following from the repository root with installed Node dependencies, a built native host and the pinned Cargo dependencies. If you use a separate Cargo target directory, set `JEDIT_ECHO_HOST_BIN` to the corresponding debug host executable.

```bash
node --test contracts/jedit/echo-trial/run.test.mjs
npm run test:edict-rope
cargo test --locked --offline --manifest-path native/jedit-echo-host/Cargo.toml --test replace_range_tick echo_trial -- --nocapture
```

_Listing 1. The Node tests cover wire responses and lawpack generation. The Rust probes check real settlement, recovery, package integrity and read permission._

For a single scenario feed a JSON line to `node contracts/jedit/echo-trial/run.mjs`. Set `TRIAL_EVIDENCE_DIR` to a fresh private directory to retain raw responses. Default selection returns `Unsupported` before native intake. Add `--compatibility` only to measure the native baseline. It counts response bytes, starts a new process on each step, and retains the log alongside the evidence. Its raw diagnostics can include the winning head and must stay outside the public projection.

### Observed results

The shortening scenario from the shared fixture at `4da4b1eb` imported `hello world` and applied `Jim` on the compatibility host. Its stale reply lacked a witnessed decision. The adapter retained the original `stale-basis` reply and stopped with `Unsupported`. A separate run read the historical bytes and recovered `hello Jim` after restart.

The authored witness used Echo `d1701c13`, the Ambyte `1f46a521` candidate and [its provenance](../../native/jedit-echo-host/tests/fixtures/replace-range-candidate/provenance.json). It inserted `hello world` into a seeded empty buffer. Two distinct envelopes passed preflight before either settled. Echo selected the Jim edit in ingress order on tick 2. The Desk edit received `RefusedStale` for zero tariff units on tick 3. This changed the evidence coordinate while preserving the graph root and text head. Reopening the log recovered both decisions. Exact redelivery returned both original submission IDs without another tick.

### Remaining limits

The following distinctions determine which claims stay open in [the trial](https://github.com/flyingrobots/jim/issues/760).

| Probe | Evidence and limit |
| --- | --- |
| M1, M2 | The package has direct Echo imports and accepts a graph basis with an edit schedule. It has no portable import or guaranteed mapping from history and recovery work to the common budget. |
| M3, M4 | A physical stale parent can differ from a stale text head. The race used a fixed grant and Echo ordering. No independently revocable writer or arbitrary settlement order was demonstrated. |
| M5 | Exact envelope retries survive reopening. Principal-bound conflicts, lookup across activation and present disclosure remain open. |
| M6 | Complete historical and current windows worked. Hidden windows and continuations lack a verified mapping. |
| M7, D4 | Both lawpacks reproduce with fixture reads denied. An unrelated leaf left the installed footprint equal to the declared bytes. An undeclared absent type produced a footprint violation with no delivered reading or staged write. The physical type law alone cannot prove per-buffer authorization. |
| M8, M9 | The package digest rejected changed bytes. The log recovered against the installed meaning. Historical closure verification, migration and activation fencing remain open. |
| D1, D2, D3 | Default selection refuses this profile. The four disconnected compositions, disconnected writers and combined-state atomicity require additional provider support. |

_Table 1. Physical evidence is scoped to this synthetic witness. Cross-target conformance remains open._

The physical invocation ceilings are 65,536 input bytes, 4,096 output bytes, 536,870,912 steps, 268,435,456 allocated bytes, 256 range edges and 51,739,957,024 tariff-3 units. The maximum package is 2,097,152 bytes. No physical cost is reported as portable work.
