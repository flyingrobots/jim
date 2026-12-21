---
title: "DX-0170 - Building a portable text operation"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/765"
status: "active"
owners: ["@flyingrobots"]
created: "2026-12-20"
updated: "2026-12-20"
---

# DX-0170 - Building a portable text operation

## Linked Issue

[Bind portable text shapes to a runtime-neutral Ambyte operation](https://github.com/flyingrobots/jim/issues/765) exercises M1 and the portable part of M8 in the [application model trial](https://github.com/flyingrobots/jim/issues/760).

## Decision Summary

Use Wesley at build time to lower an explicit, bounded GraphQL shape. Validate the profile before publishing a pure Ambyte lawpack and compiling the checked operation. Give each target the same locked decision order and leave target admission to the target.

## Sponsored Human

A maintainer needs to see which meaning survived a target change and which bytes can reproduce it.

## Sponsored Agent

An agent needs machine-readable identities for every dependency and an explicit failure for missing historical support.

## Hill

A reviewer can run the portable build tests without Echo, reject targets introduced through a helper and verify the retained artifacts offline.

## Current Truth

At [the existing application manifest](https://github.com/flyingrobots/jim/blob/9fda0761295fdcfabd1993bb15eb99793e2b6aa2/edict/replace-range/edict.application.json#L8), the lock selects an Echo adapter. The [flat operation](https://github.com/flyingrobots/jim/blob/9fda0761295fdcfabd1993bb15eb99793e2b6aa2/edict/replace-range/src/ReplaceRange.edict#L25) uses a combined input guard. That guard cannot distinguish individual refusal causes.

## Problem

One target's manifest includes physical dependencies. Comparing it across targets cannot establish identical application semantics.

## Scope

Exercise the portable build in isolation, freeze shape facts and decision inputs, and verify an externally selected immutable closure. Measure which stages actually run.

## Non-Goals

Deployment, identifier migration, target installation, settlement and full historical replay remain outside this build.

## User Experience / Product Shape

This build adds no rendered surface. Contributors run focused tests and inspect data files. A failed build can be retried with restored inputs.

## Runtime / API Contract

Under `contracts/jedit/portable-build`, `portable.lock.json` binds a profile and the digest of each selected portable artifact. `verifyPortable(root, expectedDigest)` checks retained bytes against the supplied release pin before returning the operation. Consumers refuse unsupported operations. A compiler witness identifies its own tool inputs separately.

## Lower Modes

The offline verifier consumes retained bytes with no frontend, target or network access. Absence, substitution or a wrong release pin must block selection.

## Data / State Model

The SDL owns scalar constraints. The operation orders guards and bounds writes. Pinned helper imports enter the closure. Build facts and the executable selection remain distinguishable. Display text never defines a stored identity.

## Accessibility Posture

Plain data and test diagnostics expose outcomes without visual conventions or interaction.

## Localization / Directionality Posture

No product strings change. Machine identifiers are locale independent.

## Agent Inspectability / Explainability Posture

Compare the expected digest against every retained artifact and the actual compiler output. Identify missing support by its artifact path.

## Linked Invariants

Follow [component ownership](../jim-component-ownership.md) for application meaning and target authority. Keep existing `jedit.text` type identities and isolate trial artifacts.

## Design Alternatives Considered

### Reuse the existing target manifest

This already authenticates a package but includes Echo configuration, which would force a second provider into the portable stage.

### Publish a checked portable closure

An independent lock makes new target selections observable without modifying the common inputs. It requires a separate verification step.

## Decision

Exercise the independent closure for this trial. The evidence is limited to the artifacts compiled and checked.

## Implementation Slices

- [x] Specify the build, rejection and offline verification witnesses.

- [x] Publish checked portable artifacts and prove the negative cases.

## Tests To Write First

Exercise public Wesley lowering, missing or conflicting shape declarations, a helper that imports a target, shared and distinct scopes, and rejection of altered or missing historical bytes.

## Acceptance Criteria

Verify published type identities, fixed bounds and ordered behavior with pinned inputs. Require an external digest during offline verification. Keep every unsupported target claim open.

## Validation Plan

Run `node --test contracts/jedit/portable-build/*.spec.mjs` with the recorded tools and check the design with `wide-md --check`. Use temporary directories for generated checks and real compiler output.

## Playback / Witness

Inspect the lock and its retained inputs, then repeat the focused checks without any target provider selected.

## Risks

A compiler can accept a source even when a runtime cannot execute it. Target conformance still needs independent observations.

## Follow-On Debt

[The cross-target trial](https://github.com/flyingrobots/jim/issues/760) tracks executable history and conformance across realizations.

## Retrospective

[The implementation](https://github.com/flyingrobots/jim/blob/5f63d5a8ba1ab827ade27c889b02a1764a697bdb/contracts/jedit/portable-build/compiler.rs#L15) produced a canonical pure lawpack, authenticated source closure and compiled Core. The [closed projection](https://github.com/flyingrobots/jim/blob/5f63d5a8ba1ab827ade27c889b02a1764a697bdb/contracts/jedit/portable-build/lower.rs#L11) accepts one reviewed program and extracts its decision order. A type-correct helper change initially reached the projection unchecked. Pinning the whole Core program now refuses that change.

The [rebuild checks](https://github.com/flyingrobots/jim/blob/5f63d5a8ba1ab827ade27c889b02a1764a697bdb/contracts/jedit/portable-build/build.spec.mjs#L16) and [offline selection checks](https://github.com/flyingrobots/jim/blob/5f63d5a8ba1ab827ade27c889b02a1764a697bdb/contracts/jedit/portable-build/verify.spec.mjs#L23) passed nine cases with zero skips on 2026-12-20, including ten repeat runs. The quality gate reported no regressions. The initial compiler run used [binary-pinned build tools](../../contracts/jedit/portable-build/README.md) available on this host. Cross-platform reproduction remains unverified.

[The draft change](https://github.com/flyingrobots/jim/pull/768) supplies a portable build witness only. The exact target executable closures, their enforcement of the decision ABI and replay from witnessed application records remain separate evidence under [the trial](https://github.com/flyingrobots/jim/issues/760).
