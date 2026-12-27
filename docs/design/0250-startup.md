---
title: "DX-250 - Show rope authority at startup"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/250"
status: "active"
owners: ["@flyingrobots"]
created: "2026-12-27"
updated: "2026-12-27"
---

# DX-250 - Show rope authority at startup

## Linked Issue
[Jim #250](https://github.com/flyingrobots/jim/issues/250)

## Decision Summary
Identify the graph rope in the status line after a successful host projection.

## Sponsored Human
An editor user wants to confirm the text backend on the first frame.

## Sponsored Agent
A test runner needs to preserve strict JSON replies while checking terminal output.

## Hill
Open a file with npm start and see the authority without an override.

## Current Truth
[Session initialization](https://github.com/flyingrobots/jim/blob/6530ad7b006a10f2b07eab47520c5ad9cb775436/native/jedit-echo-host/src/jim/state.rs#L30)
seeds the rope graph. The terminal shows mode and cursor but omits authority.

## Problem
Users cannot identify the active backend at launch.

## Scope
Direct-file projection footer and startup verification.

## Non-Goals
No changes to storage, import size, wire schema or launcher.

## User Experience / Product Shape
### User Journey
Open a short file and read the second line.
### Wide UI Mockup
Illustrative footer prefix `normal  graph rope  cursor 0`.
### Narrow UI Mockup
At two columns the prefix remains `no`.
### Accessibility Considerations
Use plain text without color cues.

## Runtime / API Contract
Only a host projection earns the label. Refusals keep their error text.

## Lower Modes
Pipes retain machine-readable JSON.

## Data / State Model
The label describes the single production backend. No additional state.

## Accessibility Posture
Keep mode first and clip to terminal width.

## Localization / Directionality Posture
Follow the existing English status line.

## Agent Inspectability / Explainability Posture
Inspect the basis and edit evidence in piped output.

## Linked Invariants
[Component ownership](../jim-component-ownership.md) keeps semantic authority in Echo.

## Design Alternatives Considered
### Option A
Label the projection in the terminal.
### Option B
Change the wire protocol to describe a choice of backends.

## Decision
Choose A because every accepted projection uses the same host.

## Implementation Slices
- [x] Verify the projection footer and exercise default startup.

## Tests To Write First
Check initial and edited frames and exclude refusals.

## Acceptance Criteria
Default startup opens a file through graph import and identifies the graph rope.

## Validation Plan
Build, run terminal tests and exercise npm start without a snapshot override.

## Playback / Witness
Compare a fresh file with its first projected text and inspect the status line.

## Risks
A second backend would require explicit host identification.

## Follow-On Debt
None introduced.

## Retrospective
The new frame assertion failed on the missing label. All 53 focused tests then passed.
With the snapshot override unset, npm start displayed Zebra and the graph rope footer.
Pressing x displayed ebra and register Z. The file still contained Zebra.
Piped startup returned a sequence-zero projection with a basis and no extra fields.
