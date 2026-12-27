---
title: "DX-0298 - One production event route"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/298"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0298 - One production event route

## Linked Issue

[Jim #298](https://github.com/flyingrobots/jim/issues/298) completes the
cutover proposed in [#295](https://github.com/flyingrobots/jim/issues/295).

## Decision Summary

Delete the workspace application, browser editor, generated contract host
and native compatibility dispatcher. The only executable editor accepts
a file and submits physical key events to the verified observer. Git history
holds the old implementation. Keep independent compiler and law witnesses.

## Sponsored Human

A terminal editor user needs a command to mean the same thing after restart.

## Sponsored Agent

A reviewer must establish that no alternate launcher can call the old planner.

## Hill

Import a short file, press x and reopen it. The committed projection and
receipt survive restart. Omitting the file cannot start another editor.

## Current Truth

[The CLI](https://github.com/flyingrobots/jim/blob/5faa0b79d63fd11769853216a2a3baf2daee5a00/src/main.ts#L14)
still launches a workspace without arguments. The
[native entry](https://github.com/flyingrobots/jim/blob/5faa0b79d63fd11769853216a2a3baf2daee5a00/native/jedit-echo-host/src/main.rs#L30)
also accepts a second protocol. The browser bundle mounts the old editor.

## Problem

Selecting a launcher selects a semantic authority. A passing direct-file
test alone cannot establish that the other routes are gone.

## Scope

Remove the old sources, generated clients, executable builds and demo.
Replace Gate E's direct operation witness with a real event and recovery.

## Non-Goals

No expansion of the command vocabulary, fallback editor, file export,
migration of old workspace state or deletion of user files.

## User Experience / Product Shape

### User Journey

Run `npm run jim -- FILE`. Unsupported operations obstruct explicitly.
Use Ctrl-C to quit. Reopen from the same package root to recover.

### Wide UI Mockup

The [80-column observation](0301-wide.svg) remains unchanged.

### Narrow UI Mockup

The [32-column observation](0301-narrow.svg) still clips the status text.

### Accessibility Considerations

Emit a plain usage message for missing input. Never depend on color.

## Runtime / API Contract

The process accepts only the Jim protocol. The terminal cannot supply an
operation, a patch or a receipt. Admission verifies the release before use.
Missing capabilities stop the request. Static hosting supplies no executable
editor until a verified browser host exists.

## Lower Modes

Pipes receive structured projections or obstructions. Version and help do
not open a realm. No desktop or browser fallback is available.

## Data / State Model

Retain only the observer's fenced state, release and committed evidence.
Projections are disposable. Original files and existing WALs are untouched.

## Accessibility Posture

Keep text status, keyboard input and structured lower modes.

## Localization / Directionality Posture

Interpret UTF-8 in logical order. The observer rejects unsupported deletion.

## Agent Inspectability / Explainability Posture

Bind the admission, observation, transition and replay to the checked tree.
An unavailable host must never produce a synthetic success.

## Linked Invariants

[Component ownership](../jim-component-ownership.md) assigns command
selection to Jim and authoritative settlement to Echo.

## Design Alternatives Considered

### Option A: Keep a compatibility flag

That leaves the old interpreter callable.

### Option B: Remove the old implementation

This narrows the supported surface to commands the observer can execute.

## Decision

Use option B. Restore future capabilities only via the observer.

## Implementation Slices

- [x] Prove and remove the terminal and browser fallback paths.
- [x] Remove the native compatibility dispatch and generated runtime.
- [x] Bind Gate E and the authority manifest to an observed command and replay.
- [x] Verify clean builds and update current capability statements.

## Tests To Write First

Exercise missing file, legacy operation requests, an unavailable host,
forged event payloads, launch graph bypasses and reopening after an edit.

## Acceptance Criteria

One production composition remains. No current executable target installs
the old workspace. Evidence identifies the actual program and transition.

## Validation Plan

Run the CLI, native suite, proof programs, authority manifest checks,
quality gate, site build and hosted checks from the final commit.

## Playback / Witness

Observe the committed deletion, the register, the receipt and the exact
same basis after restart. Verify the source file stays unchanged.

## Risks

The workspace, browser editor and their commands disappear. #784 depends
on new observer capabilities including #828.

## Follow-On Debt

[Jim #178](https://github.com/flyingrobots/jim/issues/178) covers the dw
observer proof. Browser qualification remains separately tracked in #781.

## Retrospective

Clean installation and compilation passed. The missing-file test first
reached a workspace. It now returns a usage obstruction without creating
state. The terminal ignores a caller-selected binary. The build removes
stale browser assets. The native host refuses the old dispatcher.

The integrated Node suite passed 639 tests. The isolated W9 chain passed
23 checks. Gate E rebuilt the observer from pinned checkouts and recovered
the same text, register and receipt after refusing both bypass frames.
The source and verifier digest checks extend that witness. Wider editing
commands, browser editing and file export remain outside this slice.
