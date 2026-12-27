---
title: "DX-0298 - Direct-file event isolation"
legend: "DX"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/298"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-27"
---

# DX-0298 - Direct-file event isolation

## Decision

[Jim #298](https://github.com/flyingrobots/jim/issues/298) puts the
[direct-file observer](0301-jim-active-observer.md) in charge of interpreting
physical events for a file opened from the command line.
[DX-934](DX-934.md) supersedes the decision to remove the interactive
workspace and browser editor. It preserves the isolation of this protocol.
The [ownership map](../jim-component-ownership.md#workspace-and-browser-sessions)
defines how these sessions coexist.

## Startup boundary

The launcher resolves help and version before entering an editing session.
No filename selects the workspace. One filename selects the observer.
An unsupported argument, refused import or rejected key cannot open the
other editor. The separately retired jim-warpspace project has no role in
startup.

The native host with no arguments handles workspace contract operations.
With only `--jim`, it accepts observer events and rejects workspace operations
and client-selected patches. An additional argument fails before the host
opens a log. The workspace and observer retain different histories.

## Evidence

[Gate E](../method/ci.md#reproduce-gate-e) checks rejection of cross-protocol
requests and recovery of both sessions. A workspace receipt establishes
only the workspace operation. The observer must separately recover its
committed basis, register and evidence.
