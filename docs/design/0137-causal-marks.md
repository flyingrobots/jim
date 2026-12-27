---
title: "DX-0137 - Follow a marked character"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/137"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# DX-0137 - Follow a marked character

## Linked Issue

[Jim #137](https://github.com/flyingrobots/jim/issues/137)

## Decision Summary

Refine [DX-0359](0359-anchor-law.md) with a mark on one UTF-8 scalar.
Its first byte is the jump destination. Losing the character blocks the jump.

## Sponsored Human

A writer can return to the second letter after deleting the first.

## Sponsored Agent

An agent can distinguish a surviving target from a replacement.

## Hill

Mark b in abc. Delete a and observe b at byte zero. Capture again there.
Delete b and receive an obstruction even though c now occupies byte zero.

## Current Truth

The native Session exposes anchor and resolve_anchor. The jim_anchors
tests cover four consumers. None identifies a marked character.

## Problem

A biased point can survive deletion of the very character a reader wanted.

## Scope

Capture and resolve marks through the native API and retained edit receipt.

## Non-Goals

No key bindings, named mark registry, workspace revival or history extension.

## User Experience / Product Shape

### User Journey

Keep the returned anchor. Resolve before jumping and capture again at
the returned basis before a further edit.

### Wide UI Mockup

No display change.

### Narrow UI Mockup

The same API works without a terminal.

### Accessibility Considerations

Clients receive typed outcomes without relying on color.

## Runtime / API Contract

Session::mark takes the observed basis and byte offset. It returns an
Anchor for Consumer::Mark. Require exactly one scalar even for direct
anchor requests and when resolving restored records. Session::resolve_anchor
returns the placement at the active basis or propagates AnchorError.

## Lower Modes

Refuse stale capture, invalid boundaries, end of file and missing history.

## Data / State Model

The existing descriptor binds a half-open interval to a buffer and head.
Echo verifies the transition. The caller keeps the record and identity.

## Accessibility Posture

No focus or input changes.

## Localization / Directionality Posture

Use logical UTF-8 order regardless of visual direction.

## Agent Inspectability / Explainability Posture

Compare interval starts for drift. Inspect the receipt for the edit.

## Linked Invariants

[Component ownership](../jim-component-ownership.md) keeps reads free of writes.

## Design Alternatives Considered

### Option A: Remember a point

A replacement could silently receive the mark.

### Option B: Preserve character identity through an interval

The existing law reports consumption of the original bytes.

## Decision

Use the interval and propagate Swallowed when the character disappears.

## Implementation Slices

- [x] Prove drift and obstruction through the native session.

## Tests To Write First

Exercise the hill, multibyte capture and invalid mark shapes.

## Acceptance Criteria

An earlier deletion shifts the mark. An overlapping deletion blocks it.

## Validation Plan

Run the jim_anchors integration suite against the locked host.

## Playback / Witness

Replay the hill with two consecutive x keys and the intervening basis.

## Risks

Only the last transition is available. Skipping it requires fresh capture.

## Follow-On Debt

None required for this contract.

## Retrospective

The native witness moved b from byte one to zero after deleting a.
A second deletion returned Swallowed for the refreshed mark and
MissingHistory for the original. All five anchor tests passed.
