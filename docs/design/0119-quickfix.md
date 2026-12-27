---
title: "WF-0119 - Review a diagnostic correction"
legend: "WF"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/138"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-27"
updated: "2026-12-27"
---

# WF-0119 - Review a diagnostic correction

## Linked Issue
[Jim #138](https://github.com/flyingrobots/jim/issues/138)

## Decision Summary
Bind each correction to the reading that produced its diagnostic.

## Sponsored Human
An editor fixing an accent after another edit.

## Sponsored Agent
A client previewing a proposed replacement.

## Hill
A surviving jump must never silently retarget a correction.

## Current Truth
WF-0188 resolves diagnostic anchors across edits.

## Problem
A moved character can have a different context.

## Scope
Native diagnostic intervals and caller-supplied replacement text.

## Non-Goals
No new editor input, disk writes or automated checker suggestions.

## User Experience / Product Shape
### User Journey
Preview the change, review it and request corrected text. On stale basis, diagnose again.

### Wide UI Mockup
No UI change.
### Narrow UI Mockup
Same native API.
### Accessibility Considerations
Expose structured refusals.

## Runtime / API Contract
Check the original basis before preview and again on application to a text copy.
Only Session owns live edits.

## Lower Modes
Refuse stale or unverifiable observations.

## Data / State Model
Keep the original anchor identity and basis private. A preview holds immutable corrected text.

## Accessibility Posture
No colour dependency.

## Localization / Directionality Posture
Use logical UTF-8 intervals.

## Agent Inspectability / Explainability Posture
Expose basis and proposed text for comparison.

## Linked Invariants
[Jim ownership](../jim-component-ownership.md) governs settlement.

## Design Alternatives Considered
### Option A: Follow the jump
Surviving text alone cannot establish intent.
### Option B: Check the reading
Reject even unrelated edits.

## Decision
Choose B to require fresh review.

## Implementation Slices
- [x] Bind preview and application to the diagnosed reading.

## Tests To Write First
Replace a multibyte scalar. Delete its predecessor before preview and after preview.

## Acceptance Criteria
The diagnostic still jumps but both stale operations refuse without editing.

## Validation Plan
Run native diagnostics and anchor tests.

## Playback / Witness
Compare projected text and basis before and after refusal.

## Risks
Conservative refusals may require another checker run.

## Follow-On Debt
None identified.

## Retrospective
Without the basis comparison, application returned `aeb` after deleting `a`.
The guard restored stale refusal. Seven diagnostic and five anchor tests passed.
The public navigation anchor remains accessible. A captured identifier prevents
a substituted anchor from redirecting a correction.
