---
title: "DX-0769 - Selecting the portable edit on Echo"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/769"
status: "active"
owners: ["@flyingrobots"]
created: "2026-12-27"
updated: "2026-12-27"
---

# DX-0769 - Selecting the portable edit on Echo

## Linked Issue

[Bind portable ReplaceRange to an admitted Echo application package](https://github.com/flyingrobots/jim/issues/769)

[Selection checks](https://github.com/flyingrobots/jim/issues/916) cover
the release, recipe and Core bytes. A failed check must leave the submission
count at zero. A matching decision still requires a live binding before
import. [Echo #1851](https://github.com/flyingrobots/echo/issues/1851) tracks
the grant check required upstream.

## Decision Summary

Require evidence that Echo settles the journal's checked decision before enabling the trial. Keep the portable release unchanged.

## Sponsored Human

An editor author needs to know which program chose the bytes after a replacement.

## Sponsored Agent

A comparison runner needs the exact failed obligation when it cannot select an executable.

## Hill

Import `hello world` and replace bytes [6, 11) with `Jim` through admitted operations. Recover `hello Jim` through an authorized observation.

## Current Truth

The [portable build](0170-portable-text-build.md) publishes a pure intent. The [Echo witness](0169-echo-trial.md) settles a separate graph program. The [selector](../../contracts/jedit/echo-trial/run.mjs) stops before import.

## Problem

The pure intent takes authority, head and content as inputs. An application must resolve those facts at settlement and apply the verdict atomically. Trusting values supplied by a caller would let that caller choose its own permission.

## Scope

Check the journal's release pin and the application binding for one buffer. Preserve the selector's public refusal while binding remains incomplete.

## Non-Goals

Exclude production activation, new runtime primitives, physical enforcement and concurrent settlement.

## User Experience / Product Shape

The trial uses a process boundary. It changes no editor controls.

### User Journey

Submit an import and edit. Inspect the observation or the selection evidence.

### Wide UI Mockup

No visual surface changes.

### Narrow UI Mockup

The same process contract applies at every width.

### Accessibility Considerations

Keep diagnostics available as text.

## Runtime / API Contract

Verify the portable closure before evaluating compatibility. Require the selected executable to bind the decision, graph schema, authority source and physical support. Refuse missing support before submitting a request.

## Lower Modes

Return `Unsupported` with zero requests and an evidence record naming the missing obligation. Never substitute the seeded rope witness.

## Data / State Model

Bind the published `jedit.text@1` BufferId, HeadId, TextContent and TrialReplacement to the versioned application schema. Resolve the live head and content for one scoped buffer. A successful edit replaces its content and advances its head together. Keep the executable digest separate from the portable digest.

## Accessibility Posture

No focus or input behavior changes.

## Localization / Directionality Posture

The adapter preserves byte offsets and original UTF-8 bytes.

## Agent Inspectability / Explainability Posture

Report the selection stage and distinguish missing application support from a bad portable release.

## Linked Invariants

Follow [RFC 0002 section 11](../rfc/jim-rfc-0002.md#11-trial-contract) and [component ownership](../jim-component-ownership.md).

## Design Alternatives Considered

### Reuse the existing rope package

Its schedule and seeded grant do not establish identity with the portable decision.

### Bind an application-specific lowering

Require the checked decision to determine the effect inside Echo. Keep graph addresses in the target closure.

## Decision

Attempt the application-specific binding. Keep selection closed wherever the evidence ends.

## Implementation Slices

- [x] Identify the release and admission boundary.
- [x] Exercise selection and diagnose unsupported bindings.
- [ ] Prove import and replacement under one admitted release.

## Tests To Write First

Exercise the two-step trace, a substituted release and a missing settlement binding. Check the exact evidence and request count.

## Acceptance Criteria

Require matching portable identity, separate executable evidence and an authorized observation of the resulting bytes. A correct refusal alone leaves the positive case open.

## Validation Plan

Run the portable verification and Echo trial suites. Inspect the retained Core and the pinned provider rules before attributing a verdict to Echo.

## Playback / Witness

Use the two-step input above. Preserve the raw evidence separately from public output.

## Risks

A matching result from host-side evaluation would conceal an admission gap.

## Follow-On Debt

[Physical enforcement](https://github.com/flyingrobots/jim/issues/778) and [the race](https://github.com/flyingrobots/jim/issues/779) remain separate.

## Retrospective

The selector identifies the portable decision and refuses before import. The positive witness remains blocked. See the [trial report](../../contracts/jedit/portability-trial/README.md#echo-application-selection).
