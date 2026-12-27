---
title: "DX-0378 - Retained reconciliation material"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/378"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0378 - Retained reconciliation material

## Linked Issue

- https://github.com/flyingrobots/jim/issues/378

## Decision Summary

The native file session acquires immutable material before handing a
consumer the inputs to a settlement. Each reference binds one role,
realm, origin and exact byte string. The consumer retains the references.
Echo still owns every committed edit.

## Sponsored Human

An editor user needs the displaced draft after reloading a changed file,
even if the file changes again.

## Sponsored Agent

An agent needs to distinguish a missing common base from an unavailable
host observation before offering three-way comparison.

## Hill

Recover all four byte versions across a real session restart. Remove the
base and observe reconciliation refuse while reload can still prepare.

## Current Truth

The [native file session](https://github.com/flyingrobots/jim/blob/3a1aa6e284ecd6246241c4497d5e0f25bff58171/native/jedit-echo-host/src/jim.rs#L188)
replays a bounded import. [DL-0159](https://github.com/flyingrobots/jim/blob/3a1aa6e284ecd6246241c4497d5e0f25bff58171/docs/design/0159-edict-rope-representation.md#L740)
also needs external observations, which can never appear in that history.

## Problem

A digest cannot supply missing bytes. Rereading a mutable path can
silently substitute a different version.

## Scope

Hold an observed host version H. Acquire comparison material B from a
checked H, including one never edited by Jim. Capture local L before
exposing reload inputs. Freeze an export from the checked local projection.
Provide verified recovery of each material by reference.

## Non-Goals

No new edit, merge strategy, host freshness proof, file write, transport,
compaction or WAL transition. This refines the material layer of DL-0159.

## User Experience / Product Shape

### User Journey

A client holds a host observation, accepts its bytes as a base and
later compares another observation with that base and the current draft.
Reload preparation supplies the held bytes and a recovery reference.

### Wide UI Mockup

No rendered view changes.

### Narrow UI Mockup

The same typed results are available without a terminal.

### Accessibility Considerations

The obstruction identifies the affected material without color.

## Runtime / API Contract

Use the direct-file Session under its exclusive lease. The observation
adapter supplies host identity and bytes. The session takes local identity
and bytes together from its committed observation, checking the caller's
basis. No prepared result confers permission to publish. A consumer must
check applicability again before settlement.

## Lower Modes

The native API runs headlessly. No event or alternate dispatcher is added.

## Data / State Model

The caller keeps the role, origin and address. The trusted realm directory
stores bounded raw UTF-8, including empty text. Its address binds all three
inputs and the realm under a versioned domain. Publish only complete,
synced files and verify every read. An orphan scratch file is unreferenced.
Retry can reuse an identical published file. A damaged object refuses.

## Accessibility Posture

Clients can distinguish missing material, invalid input and stale basis.

## Localization / Directionality Posture

Preserve exact UTF-8 bytes including line endings and byte order marks.

## Agent Inspectability / Explainability Posture

Report MergeBaseUnavailable when B cannot be supplied for Reconcile.
Other unavailable roles report MaterialUnavailable. Never classify a
missing object as a damaged rope.

## Linked Invariants

[Component ownership](../jim-component-ownership.md) governs settlement.
[Echo #896](https://github.com/flyingrobots/echo/issues/896) describes
retention guarantees. Jim owns these additional consumer bytes.

## Design Alternatives Considered

### Option A: Reconstruct from committed edits

This loses host observations outside local history.

### Option B: Retain bounded bytes by reference

This preserves distinct promises through restart at the cost of storage.

## Decision

Use option B. Keep the material store out of replay and edit authority.

## Implementation Slices

- [x] Acquire, prepare and verify four roles through a real file session.

## Tests To Write First

Exercise never-head B, changed local text, exact frozen retry bytes,
missing material, stale requests, foreign references and corruption.

## Acceptance Criteria

Reload has recoverable displaced bytes before use. Reconciliation has
the exact three inputs. Missing B obstructs only its dependents.
After restart an export still reads its original bytes.

## Validation Plan

Run the native material integration test, the host tests, Rust formatting,
strict Clippy and the repository's affected documentation checks.

## Playback / Witness

Open a temporary realm, edit via a physical key, prepare the operations,
reopen and compare the retained bytes. Remove a referenced object and
observe the precise error without a new committed edit.

## Risks

Retention grows with distinct captures. A consumer that loses its references
cannot safely infer the current base by scanning the directory.

## Follow-On Debt

[Reload](https://github.com/flyingrobots/jim/issues/253),
[settlement offers](https://github.com/flyingrobots/jim/issues/379),
[intake](https://github.com/flyingrobots/jim/issues/162) and
[comparison UI](https://github.com/flyingrobots/jim/issues/163) own use
of prepared material beyond this boundary.

## Retrospective

[PR #833](https://github.com/flyingrobots/jim/pull/833) implements
the [native material API](../../native/jedit-echo-host/src/jim/material.rs)
and [versioned layout](../data-model.md#retained-file-material). The
session uses the already locked tempfile crate for publication without
overwriting an earlier object.

The [restart witness](../../native/jedit-echo-host/tests/jim_material.rs)
opens `aéb`, freezes it for export, deletes its first byte with a real
key and prepares reload. Reopening recovers `éb` as the displaced version
and `aéb` for export. The comparison still uses a host base that was
never a Jim head. Removing that base blocks comparison and leaves reload
available.

Without address verification, a truncated file returned `ab` for `abc`
and a damaged displaced object still allowed preparation. Without the
role check, retry accepted host material as an export. Both cases now
refuse. [Process interruptions](../../native/jedit-echo-host/src/jim/material/tests.rs)
exercise the boundaries before and after file sync, publication and
directory sync. These tests model process death on a local filesystem.
Power loss and publication of a semantic settlement remain outside this
witness.
