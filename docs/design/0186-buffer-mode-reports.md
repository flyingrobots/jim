# WF-0106 - Buffer and mode reports

## Linked Issue

[Jim #186](https://github.com/flyingrobots/jim/issues/186)

## Decision Summary

Project recorded Jim replies and the [catalog](0183-command-catalog.md)
into a read-only Jedit witness.

## Sponsored Human

An editor user inspecting a recorded session.

## Sponsored Agent

A tool explaining command availability after opening a file.

## Hill

Explain the last reading even when a subsequent request was obstructed.

## Current Truth

Jim reports normal mode. Startup and terminal are command scopes.

## Problem

Opening a host just to inspect state can touch persistent storage.

## Scope

One named stream of replies, with a startup-to-normal catalog comparison.

## Non-Goals

No colon dispatcher, new modes, file writes or Echo changes.

## User Experience / Product Shape

### User Journey

Pipe recorded replies into the witness and inspect the last buffer and mode.

### Wide UI Mockup

No graphical surface.

### Narrow UI Mockup

The same JSON works through a pipe.

### Accessibility Considerations

Named fields carry meaning without color.

## Runtime / API Contract

Read newline-delimited replies with the Jim wire decoder. Take a buffer
label from the caller. Reject malformed streams without quoting contents.

## Lower Modes

A failed open has obstruction details and no mode reading.

## Data / State Model

Keep the last projection and latest obstruction. Expose opaque references
without exposing text or register contents.

## Accessibility Posture

Plain text output requires no terminal.

## Localization / Directionality Posture

Stable machine keys preserve the supplied label.

## Agent Inspectability / Explainability Posture

Explain unavailable commands by scope. Show provider availability explicitly.

## Linked Invariants

[Jedit owns reporting](../jim-component-ownership.md). Jim owns key decisions.

## Design Alternatives Considered

### Option A - Start a host

Requires access to the authority directory.

### Option B - Project readings offline

Works on recorded evidence without touching a session.

## Decision

Use option B and distinguish unavailable facts from negative answers.

## Implementation Slices

- [x] Add the witness and executable examples.

## Tests To Write First

Exercise opening, edits, obstruction, command changes and invalid input.

## Acceptance Criteria

Expose buffer posture, retained references, mode features, providers,
command reasons and catalog changes without mutating editor state.

## Validation Plan

Run focused Node specs, TypeScript and the quality gate.

## Playback / Witness

Command for a captured stream of Jim replies

```sh
node scripts/jedit-buffer-mode-witness.mts --json notes < replies.jsonl
```

## Risks

A caller label cannot authenticate the source of a recording.

## Follow-On Debt

No new runtime capabilities required.

## Retrospective

Five CLI cases failed before the witness existed and passed afterward.
The checks use wire fixtures. They establish offline reporting only.
