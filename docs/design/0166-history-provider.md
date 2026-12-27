---
title: "DX-0166 - Bounded History observations"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/744"
status: "landed"
owners: ["@flyingrobots"]
created: "2026-12-20"
updated: "2026-12-25"
---

# DX-0166 - Bounded History observations

## Linked Issue

[Jim #744](https://github.com/flyingrobots/jim/issues/744) supplies the evidence for [History inspection](https://github.com/flyingrobots/jim/issues/743). The provider requires [a qualified public History Optic](https://github.com/flyingrobots/jim/issues/758).

## Decision Summary

Every Kitten requests the same bounded History Optic. Echo applies disclosure law and buffer attribution before returning a Hologram in traversal order. Jim may render only the disclosed fields. The caller can stop, deliberately resume or discard the view. No read submits an edit.

## Sponsored Human

A writer returning to a file wants to know which changes belong to it, even when another file received identical edits.

## Sponsored Agent

An agent explaining an empty result needs to distinguish exhausted history from a scan that reached its budget before finding a match.

## Hill

After reopening a write-ahead log, a client can retrieve the retained edits for one buffer through the native protocol and TypeScript port. The same request exposes coverage limits without changing the head or reversal eligibility.

## Current Truth

The workspace provides this scoped reader. The [direct-file observer](0298-observer-cutover.md) recovers the latest committed projection and has no paged History endpoint. A receipt for the current edit cannot establish coverage of earlier edits.

The [private probe](../../prototypes/history-provider/README.md) demonstrated why tick and text cannot identify a submission. It bypasses the public interface. The [public qualification](../../prototypes/history-qualification/README.md) reopens a real Jim edit and compares the disclosed result across three callers. See the [hosting guide](../echo-application-hosting-guide.md#scoped-history-qualification) for the exact dependency pin and test transport.

Use the [scoped reader](https://github.com/flyingrobots/echo/blob/240b201744d09c4ef638315aeeefc52c01836d8f/crates/warp-core/src/scoped_history.rs) on the native host that owns the log. The [session receipt log](../../src/ports/echo-receipt-log.ts) cannot establish retained coverage after restart. Hosts without the scoped capability report History unavailable.

## Problem

A buffer head and a worldline frontier describe different things. The worldline can advance when another buffer changes. A page can contain only unrelated submissions, end inside one tick or exclude evidence that the host no longer retains. A row count alone cannot establish that an edit never happened.

## Scope

Add a read-only History port, a native request and adapter, capability detection, bounded traversal and validated TypeScript decoding. Keep the model independent of the terminal, transport and Echo's private cursor representation.

## Non-Goals

[Rendering](https://github.com/flyingrobots/jim/issues/747), [historical text projection](https://github.com/flyingrobots/jim/issues/134), [focus routing](https://github.com/flyingrobots/jim/issues/748), [restoration](https://github.com/flyingrobots/jim/issues/749) and [causal undo](https://github.com/flyingrobots/jim/issues/273) have separate owners. This request cannot authorize any of them.

## User Experience / Product Shape

The port has no visual surface. A caller can present a live summary even when the page has no live entry. A user must deliberately request another bounded read after the interaction budget runs out. The provider never scrolls, changes focus or selects a fallback row.

## Runtime / API Contract

Supply Basis, Aperture, Law and Posture to Echo. Echo checks the live binding and grants on start and resume. A denied read discloses no hidden counts, payloads or continuation. Only complete authorized coverage can establish absence. An incomplete view must retain its limitations.

An accepted native open supplies a fresh History binding and worldline. Recovery alone supplies neither. The host keeps the observer and grant private. A client cannot choose either by setting fields. An older host without this pair is unavailable. Close retires the binding. A cached editor projection cannot restore a grant.

Call `history.start(direction, limit)` on the production text dependencies with `newest-first` or `oldest-first` and a limit from 1 through 64. The adapter sends `kind: "history"`, a request ID, the active buffer, worldline, binding, expected head, direction and limit. The host checks the head and captures the frontier in one serialized turn. The `history-page` response includes the same scope and the exclusive frontier as a decimal string. The workspace rechecks activation, current head and request order before publication. A late page cannot survive a switch away and back or a newer request.

Call `history.resume(limit)` explicitly to continue. The adapter keeps the frontier and handle private to the traversal. An empty page with a continuation still costs an action.

A resume request presents the same scope and an opaque handle issued by the native host. The [Echo continuation](https://github.com/flyingrobots/echo/blob/240b201744d09c4ef638315aeeefc52c01836d8f/crates/warp-core/src/scoped_history.rs#L125-L151) carries private traversal state, including the position within a tick, the authority scope and the cumulative gap flag. The native host retains Echo’s continuation. The client sees only the handle. Bind the handle to the observer incarnation, disclosure scope and basis. Retain at most one current traversal per active view. Expire the handle on replacement, completion, close or restart. Reject mismatches without advancing the traversal. A stale handle requires a new start. Never reconstruct a cursor from a tick or list index.

### Interaction budget

Start with at most four Echo page calls and 64 returned rows per explicit action. Request at most the remaining row capacity on every call so a caller never drops a page suffix. Count empty pages, filtered pages and attempted reads. Stop on exhaustion, obstruction or either limit. When a continuation remains, return it even with zero rows. Only deliberate continuation replenishes the budget.

| Resource | Ceiling per action | Enforcement |
| --- | --- | --- |
| Native History requests | 1 | One start or resume message, no automatic client retries |
| Echo page calls | 4 | Charge before every call |
| Ticks and attribution records inspected | 4,096 of each | Four times the pinned per-page limits |
| Candidates examined inside Echo | 256 | At most 64 per call before buffer filtering |
| Matching rows returned to the caller | 64 | Clamp each request to the remaining output allowance |
| Witness decoding inside Echo | 1 MiB total | Check encoded lengths before decoding and enforce allocation bounds during decoding |

_Table 1. Worst-case work for one explicit request. The [pinned Echo limits](https://github.com/flyingrobots/echo/blob/240b201744d09c4ef638315aeeefc52c01836d8f/crates/warp-core/src/causal_receipt_history.rs#L17-L38) bound each page independently._

The call cap bounds lookup work when no rows match. The byte allowance protects against a single large insertion. If a witness cannot be examined within the allowance, mark the affected evidence incomplete and report the reason. Never present a skipped record as evidence of absence. Keep the encoded response within the host frame limit. Return a bounded obstruction if it cannot fit.

## Lower Modes

An unsupported host returns History unavailable without consulting a local list. A host that can prove only retained edits reports that narrower coverage. An unclassified event can appear only when its buffer association is established. Report unsupported kinds separately from missing records.

## Data / State Model

Preserve provider order, including same-tick ties. Entries at the same tick must share a commit hash, global tick and receipt content digest. The full 176-byte canonical receipt reference identifies a witnessed submission within its worldline. Its lowercase hex encoding carries the tick after the submission, submission identity and receipt digest. It remains stable in the demonstrated reopen. Select by the full reference after reordering. A compact label is local to the display. The selected entry, live basis and two reversal targets are independent facts. Rendering assigns compact labels after decoding.

| Fact | Evidence | Boundary |
| --- | --- | --- |
| Event identity | Full causal receipt reference including submission identity in the queried worldline | Stable across the demonstrated reopen. Preserve the reference through reordering. Reject contradictory references. |
| Live summary | Active buffer head and worldline at the captured frontier | No row owns the live marker by position. |
| Operation and buffer | Installed contract plus a matching witnessed invocation | Decode only recognized schemas. Validate operation, buffer and prior basis before labeling an edit. |
| Applied or rejected | Retained outcome matching the submission and receipt reference | A pre-submission refusal may leave no row. Missing detail gets a neutral summary. |
| Checkpoint and other events | Unsupported by the retained-edit law | A checkpoint can make coverage incomplete. A refusal before submission has no receipt. |
| Inverse link | Unsupported by this scoped reader | Keep any link provided by a capable port even if the source is off-page. |
| Undo and redo | Separate eligibility evidence | Both are unknown here. A capable port can independently prove a target, confirm absence or report obstruction. |

_Table 2. Sources for the read model. Do not use matching text, receipt position or a display label as an identity._

The public reader retains a gap flag across calls. Echo reports incomplete coverage while a continuation exists or if a legacy tick or an unclassifiable candidate prevented full attribution. A final page can establish completeness only if no gap occurred. The workspace exposes this cumulative answer as `providerCoverage`. Its separate `coverage` field keeps the weakest answer seen on the traversal, so a partial page remains visible even after exhaustion. An exhausted incomplete result remains inconclusive even with zero rows. The scoped API withholds raw scan ranges, gap locations and inverse links. Report the missing detail explicitly. Never reconstruct it by comparing adjacent ticks or joining a private log. Track traversal exhaustion, enumeration completeness, commit binding and present applicability separately. Report commit binding as unverified even on an established page until the pinned implementation includes the [binding fix](https://github.com/flyingrobots/echo/issues/1613) and passes positive and negative verification.

## Accessibility Posture

Expose semantic state and reason codes independently of color, row geometry and glyphs. Distinguish an off-page target from an unknown target.

## Localization / Directionality Posture

Return typed facts and counts. Presentation owns localized wording and direction. Preserve provider order in every locale.

## Agent Inspectability / Explainability Posture

Report calls used, whether range evidence exists, continuation availability and the source of each supported classification. Never include raw inserted text or cursor internals in diagnostics.

## Linked Invariants

The [active observer protocol](../jim-component-ownership.md#the-active-observer-is-a-durable-protocol) owns correlation. The [forward-action rule](../jim-component-ownership.md#undo-repeat-and-results-are-forward-semantic-actions) reserves reversal for a separate command. [Hexagonal boundaries](project-invariants.md#1-strict-hexagonal-architecture) keep wire decoding in adapters.

## Design Alternatives Considered

### Rebuild from the session log

This loses retained events after restart and cannot establish which submissions share a tick. Keep that log for session receipts.

### Read until the viewport fills

A worldline with many unrelated submissions would allow one keypress to trigger an unbounded scan. A bounded response with an explicit continuation makes the cost predictable.

## Decision

Require public Optic execution with caller-controlled continuation. Keep receipt traversal, envelope correlation and outcome lookup inside Echo. Jim must never join private submissions or use host authority to resolve a missing field. Confirm the limits against the real protocol before treating them as supported guarantees.

## Implementation Slices

- [x] Demonstrate retained edits, same-tick decisions and continuation in the private host.
- [x] Pass #758 with the same authorized result for equivalent native, WASM and agent requests.
- [x] Exercise a real read-only host request and prove its scope and field sources.
- [x] Bound traversal and retain cumulative evidence across resumes.
- [x] Decode the port in TypeScript and verify unsupported and stale cases end to end.

## Tests To Write First

Start at the process boundary with an open, edit, reopen and History read. Assert the returned submission matches the original receipt and that a second buffer with identical text is excluded. Capture head, text and eligibility before and after. Repeat with one-entry pages across two decisions at a single tick.

| Failure to expose | Observable result |
| --- | --- |
| Five empty pages before the first match | Four calls, zero rows and a continuation. One explicit resume reaches the match exactly once. |
| Weak coverage before a strong final page | Earlier gaps and missing binding survive the resume. |
| Changed head, direction, buffer or replaced handle | Refusal without consuming the valid cursor. A superseded response cannot update the view. |
| Oversized witness or malformed length | Bounded failure with incomplete coverage and no partial classification. |
| Identical text at two ticks | Two distinct event identities survive reorder. |
| Unsupported host or off-page inverse | No local fallback. Keep an off-page reference distinct from an eligible undo target. |

_Table 3. Exercise traversal limits at the reader boundary and repeat scope checks through the public adapter._

Use independent combinations of known, absent, obstructed and unknown reversal targets. The absence of a reversal command cannot prevent inspection.

## Acceptance Criteria

A real native read round-trips through the TypeScript adapter with correct buffer identity and unchanged live state. Budget and continuation checks cover both empty and populated pages. Every supported event kind has a demonstrated source. Unknown facts survive transport. No production drawer or mutation path is enabled.

## Validation Plan

Replay the three native experiments, then run protocol, adapter and restart tests against the pinned host. Compare the combined page sequence with a single bounded read on a fixture small enough for both. Include stale responses and a deliberate gap. Record commands and results in the implementation review.

## Playback / Witness

Run the [private feasibility experiments](../../prototypes/history-provider/README.md) only to reproduce the original cursor findings. The [three-caller comparison](../../prototypes/history-qualification/README.md) checks disclosure under a fixture law. Test the production host separately from the Jim root.

```sh
npm run build
cargo test --locked --manifest-path native/jedit-echo-host/Cargo.toml --test history_qualification --test history_process
JEDIT_DIST_PREBUILT=1 node --test spec/echo-history.spec.mjs
```

_Listing 1. Run the native scope and recovery tests and the TypeScript port tests._

## Risks

The biggest risk is falsely claiming a complete buffer history from a worldline scan. Treat missing buffer attribution, unsupported evidence, truncated reads and unavailable binding as separate limitations. A handle lost on restart costs a new read, never a change to the buffer.

## Follow-On Debt

[Receipt recovery](https://github.com/flyingrobots/jim/issues/644) and [historical projection](https://github.com/flyingrobots/jim/issues/134) remain independent. The [upstream clarification](https://github.com/flyingrobots/echo/issues/1614) cannot establish binding by itself.

## Retrospective

The feasibility probe established that a cursor must preserve position inside a tick. A third experiment confirmed that an unrelated edit can advance the worldline while an existing cursor still resumes at the original frontier. Changing direction or substituting the latest frontier caused `CursorScopeMismatch`. The production tests now recover two decisions from one tick in a fresh native process. With a one-row limit, five unrelated opens use up four calls before any row appears. One explicit resume reaches the edit. An unsupported checkpoint leaves the final page incomplete. Restoring the same text through two further edits changes the head and invalidates the earlier cursor.

The [wire adapter](../../src/adapters/echo-history-wire.ts) checks the worldline, exact tick range, receipt order and scope. The [workspace reader](../../src/app/workspace/workspace-history.ts) tracks the latest request and drops pending results across switches. Browser sessions and cached projections without a fresh binding cannot perform a History read. The [native process tests](../../native/jedit-echo-host/tests/history_process.rs) and [workspace tests](../../spec/echo-history.spec.mjs) cover the two boundaries.

### Colophon

This cycle implements the reader for #744. The interaction decision belongs to #743.
