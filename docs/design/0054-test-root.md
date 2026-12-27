# Jim-54 - Test checkout discovery

## Linked Issue

[#54](https://github.com/flyingrobots/jim/issues/54)

## Decision Summary

Share one Git lookup across test entry points in each Node process.

## Sponsored Human

A developer launches a spec from an IDE.

## Sponsored Agent

A worker checks shard membership from a nested package.

## Hill

Both see the same files as a root invocation.

## Current Truth

The dist helper queries Git once but accepts the supplied directory on failure.
Several specs and the shard inventory still assume the launch directory is the checkout.

## Problem

Nested launches can select an empty inventory or open a missing fixture.

## Scope

Test support, generation inputs and shard path defaults.

## Non-Goals

Keep shard membership, workflow configuration and caller directory restoration unchanged.

## User Experience / Product Shape

### User Journey

Run `node ../scripts/ci/verify-test-shards.mjs` from `spec/`.

### Wide UI Mockup

Terminal output lists counts by shard.

### Narrow UI Mockup

The same lines wrap naturally.

### Accessibility Considerations

Use plain text diagnostics.

## Runtime / API Contract

Use Git's top-level path for the shared constant. Keep explicit directory probes compatible.

## Lower Modes

Report missing Git or a missing checkout before reading fixtures.

## Data / State Model

ES module evaluation caches the checkout path.

## Accessibility Posture

No interactive controls change.

## Localization / Directionality Posture

No product strings change.

## Agent Inspectability / Explainability Posture

Compare inventory output and exit status from both directories.

## Linked Invariants

Explicit fixture roots retain precedence.

## Design Alternatives Considered

### Option A: Change directory globally

This alters unrelated caller paths.

### Option B: Pass the discovered path

Consumers can still override fixture directories.

## Decision

Use option B.

## Implementation Slices

- [x] Share discovery and verify nested launches.

## Tests To Write First

Compare nested inventory with root output and exercise failed Git launches.

## Acceptance Criteria

Nested launches find the same specs. Checkout defaults use Git. Failures explain recovery.

## Validation Plan

Run root discovery and shard specs plus both inventory commands.

## Playback / Witness

Capture counts and diagnostics in the PR.

## Risks

Copied scripts may lack their imports. Exercise isolated fixtures.

## Follow-On Debt

None identified.

## Retrospective

Nested runs passed 117 tests. The fixture generator uses its module directory
to respect the isolated import contract. Temporary partition fixtures initialize
a Git checkout so the runner reaches the partition check.
