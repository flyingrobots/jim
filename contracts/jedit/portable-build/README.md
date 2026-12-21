---
title: "Portable text build"
summary: "Check the retained jedit.text decision and reproduce its isolated build with the recorded tools."
type: how-to
created: "2026-12-20T15:44:00-08:00"
---

# Portable text build

The [trial](../../../docs/design/0170-portable-text-build.md) binds one ordered edit decision to a bounded Wesley shape and an Ambyte Core program. Target execution and replay still need separate evidence in [the cross-target trial](https://github.com/flyingrobots/jim/issues/760).

## Check retained evidence

From the repository root run `node --test contracts/jedit/portable-build/verify.spec.mjs`. This runnable check needs Node.js 22.23.1 and the checked-in directory. It exercises identity isolation, a missing historical helper, a wrong release pin, every individual artifact substitution and the addition of an unrelated target lock.

A consuming release supplies its own expected portable digest to `verifyPortable(root, expectedDigest)` from [verify.mjs](verify.mjs). The argument `root` names this directory. The verifier checks the closed inventory, canonical lock and individual bytes before returning the operation. The tests load a local reference pin for their synthetic probes. A production verifier needs a trusted release selection outside that inventory.

## Rebuild the portable artifacts

The compiler check uses the exact tools identified in [compiler.json](compiler.json). Set `WESLEY` and `RUSTC` to absolute executable paths. Set `AMBYTE_DEPS` to an existing Cargo dependencies directory containing the two pinned libraries in [build.mjs](build.mjs) and their link dependencies. The measured build used Wesley 0.4.0-alpha.2, rustc 1.100.1 and the pre-rename Ambyte compiler library `amblicit-syntax` 0.11.0-alpha.1. The compiler library and tool hashes identify this build on Apple silicon. Reproduction from upstream source revisions or other host binaries remains unverified.

Run `node --test contracts/jedit/portable-build/*.spec.mjs` from the repository root. The build links a small Rust bridge against the existing libraries, runs Wesley in a fresh directory and compares regenerated evidence with the retained files. It leaves the temporary build, compiler and Wesley receipts under the system temporary directory. Missing or substituted tools block this check. Neither target provider is required.

## Interpret the result

The [shape](model.graphql) fixes the trial limits. [The profile](profile.mjs) resolves scalar identities and narrows opaque replacement bytes to `TrialReplacement`, leaving the existing `ReplacementBytes` declaration intact. The checked shape digest also rejects undeclared structural changes. [The bridge](compiler.rs) uses the public lawpack API to generate a target-free manifest and exports. It verifies every reachable source import before compiling [the edit](replace.edict) with those exports.

[The projection](lower.rs) accepts one exact Core digest and walks its decision branches to read helper ordinals. [The operation](operation.json) binds these ordinals to the checked labels. A changed predicate, helper or program requires a new reviewed selection. The operation describes the ordered decision ABI. A consumer must still enforce each condition, live authority, document capacity, one-buffer settlement, evidence retention and the advertised work limits. The compiler's static budget is separate from physical runtime accounting.

[The portable lock](portable.lock.json) hashes sorted artifact entries and the trial profile. [Compiler identities](identities.json) use Ambyte's domain-specific digests, while individual files in the portable lock use SHA-256 of their exact bytes. Keep target-specific executable locks separate. Recovering the verified operation proves artifact availability only. A cold projection still requires the selected executable and witnessed history.
