---
title: "DX-0180 - Proof posture for range explanations"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/180"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---
# WF-0108A — Proof posture for range explanations

## Linked Issue

[Jim #180](https://github.com/flyingrobots/jim/issues/180)

## Decision Summary

Refine [range provenance](0784-range-provenance.md) with a required report-level proof field.

## Sponsored Human

A reader can tell whether an explanation includes proof evidence.

## Sponsored Agent

A client can distinguish absent evidence from a verification result.

## Hill

Explain an edit with complete coverage and explicitly absent proof.

## Current Truth

The host traces fragments. It has no proof provider.

## Problem

A receipt and complete coverage alone say nothing about a cryptographic proof.

## Scope

Native range serialization and the matching client decoder.

## Non-Goals

No verifier, new command, persistence change or authority grant.

## User Experience / Product Shape

### User Journey

Request a range at the observed basis and inspect proof beside coverage.

### Wide UI Mockup

No screen change.

### Narrow UI Mockup

No screen change.

### Accessibility Considerations

The API uses text labels independent of color.

## Runtime / API Contract

Every successful explainRange reply includes `"proof":{"posture":"none"}`
today. Upgrade the strict client and host together. Obstructions stay unchanged.

## Lower Modes

No compiler or Edict contract changes.

## Data / State Model

Only descriptor-only, verified and unverified require a system label
(Verkle/IPA, ZK, DID or UCAN). None forbids a system. Unverified means
there is no confirmed verification. None conveys neither success nor failure.

## Accessibility Posture

No additional interaction.

## Localization / Directionality Posture

Protocol labels are stable identifiers.

## Agent Inspectability / Explainability Posture

A reported label cannot authorize an edit or establish verification locally.

## Linked Invariants

Keep the basis, head and coverage checks of the linked range contract.

## Design Alternatives Considered

### Option A — Optional proof

Omission could hide an outdated host.

### Option B — Required tagged proof

Reject omissions and inconsistent combinations.

## Decision

Use option B for the paired wire endpoints.

## Implementation Slices

- [x] Extend the range reply and test both endpoints.

## Tests To Write First

Exercise the posture matrix, reject malformed slots and check a real edit.

## Acceptance Criteria

Preserve all four postures and system labels. Emit explicit absence today.

## Validation Plan

Build the paired endpoints and run the range client spec and quality checks.

## Playback / Witness

Read the proof field on the edited range after a toggle.

## Risks

A consumer could mistake reported metadata for a trust decision.

## Follow-On Debt

No provider is required by this slice.

## Retrospective

The host omitted proof before the change and the decoder rejected explicit labels.
All 17 process and range cases now pass, including the edited range after
restart. The full npm run check passed. Only the decoder exercises named
systems using fixtures. The live host reports none.
