---
title: "WF-0183 - Inspect supported Jim commands"
legend: "WF"
lane: "design"
issue: "https://github.com/flyingrobots/jim/issues/183"
status: "active"
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# WF-0183 - Inspect supported Jim commands

## Linked Issue

[Jim #183](https://github.com/flyingrobots/jim/issues/183)

## Decision Summary

Give tools a validated inventory of commands in this release. Keep
discovery outside the executable terminal import graph.

## Sponsored Human

An author needs to know whether a key can edit text and change a register.

## Sponsored Agent

A client needs the exact spellings and evidence for a command without
opening a file, sending an event or guessing a supported Vim subset.

## Hill

Inspect repeat in a pipe. Learn that it acts at the current basis, needs
a retained successful change and can update the register. Observe the
same behavior through the existing host.

## Current Truth

[Jim.edict](../../edict/jim/src/Jim.edict) selects erase, toggle and
semantic repeat. Toggle accepts a literal tilde or a physical shifted
grave. The [startup adapter](../../src/adapters/jedit-startup-cli.ts)
handles help and version. The [terminal](../../src/adapters/jim-terminal.ts)
opens FILE and consumes Ctrl-C locally. The catalog describes the
direct-file session. The [interactive workspace](../../GUIDE.md#interactive-workspace)
has its own command line and bindings.

## Problem

A consumer cannot discover these forms together or tell a startup option
from an admitted edit. Guessing from general Vim behavior overstates support.

## Scope

Describe every supported public invocation with one identity per command,
including aliases. Publish strict runtime schemas and deterministic JSON.
Check the inventory against the active grammar and command-line behavior.

## Non-Goals

No dispatch API, editor UI, new key, Ex parser, preview implementation,
fallback executor or change to package or settlement identity.

## User Experience / Product Shape

### User Journey

Run the witness with `--json`. Read a command's modes, effect, basis,
preview, replay, register effects and proof surface. Invoke Jim separately.

### Wide UI Mockup

The witness prints one JSON document to standard output.

### Narrow UI Mockup

The same document reaches a pipe regardless of terminal size.

### Accessibility Considerations

Stable textual fields carry every distinction without color or alignment.

## Runtime / API Contract

`JimCommandDescriptor` describes an id, names, key forms, effect class,
mode scope, basis policy, preview policy, replay policy, register effects
and proof surface. `JimCommandCatalog` accepts one canonical versioned
inventory. Reject missing, extra, duplicate and inconsistent declarations.
A physical alias belongs to the same command as its terminal glyph.

The [catalog adapter](../../src/adapters/jim-command-catalog.ts) exports
both schemas and a `jimCommandCatalog()` factory. The `jim.commands/v1`
envelope holds `commands` in ascending id order. Each call returns fresh
data. Names are startup arguments or terminal spellings. Only host events
appear in `keyForms`. For example, Ctrl-C exits before the host receives
an event and has an empty key list.

For [one right step](RE-923-cursor-step.md), send `l` with the initial
projection basis. Its motion receipt leaves the register unchanged and
does not supply a repeat source.

For edits, send the current projection basis with the next sequence number.
The receipt identifies the edit. Its prior text head is distinct from the
projection basis. Repeat also links to the retained change's receipt.
[Macro recording and replay](0187-semantic-macros.md) add Ctrl-D, Ctrl-T,
Ctrl-R and @ to the inventory. Ctrl-R records the resolved change. The
script report identifies the recorded receipts and each playback outcome.
Opening a file yields a projection, help and version print startup output,
and quitting ends the terminal session. No command offers a preview.

## Lower Modes

The witness runs from a checkout with npm dependencies, without dist,
a native executable, a TTY, a buffer or a recovery directory. Unsupported
arguments produce a usage failure without a partial document.

## Data / State Model

Canonical descriptor order makes comparison byte stable. There is no
mutable registration or command history in the catalog.

## Accessibility Posture

Modes and aliases are explicit, including the shifted physical form.

## Localization / Directionality Posture

Identifiers, argument spellings and policy tokens are locale-independent.

## Agent Inspectability / Explainability Posture

The JSON is a discovery surface. A proof surface identifies the existing
execution evidence to inspect. Discovery cannot grant permission to edit.

## Linked Invariants

The [component boundary](../jim-component-ownership.md) assigns command
semantics to Jim and settlement to Echo. This cycle refines discovery only.
It depends on the direct-file observer and supersedes no execution rule.

## Design Alternatives Considered

### Option A — Generate an executable key map

A dispatch table could answer lookups but would duplicate command selection
in TypeScript and require synchronization at execution time.

### Option B — Publish a closed projection

A closed catalog permits precise validation and needs explicit coverage
checks as the production grammar changes.

## Decision

Choose the projection. Keep key recognition in the compiled Jim release
and CLI recognition in the startup and terminal adapters.

## Implementation Slices

- [x] Publish the validated catalog, witness and executable coverage checks.

## Tests To Write First

- [x] Require stable pipe output and a usage failure for invalid arguments.
- [x] Reject malformed, duplicate, incomplete and incompatible descriptions.
- [x] Check real key forms, startup aliases and terminal controls.

## Acceptance Criteria

Each supported production command has one descriptor. Aliases remain
discoverable. The terminal graph and dispatch behavior remain unchanged.

## Validation Plan

Run the focused catalog specs, TypeScript compilation, ownership tests,
shard partition and quality gates. Compare declared forms to the current
production surfaces and exercise the host through its existing port.

## Playback / Witness

`node scripts/jedit-command-catalog-witness.mts --json`

## Risks

A stale list could silently omit a new command. Bind the coverage check
to the production grammar and exercise every advertised spelling.

## Follow-On Debt

No new dependency or deferred implementation is required for this slice.

## Retrospective

[PR #832](https://github.com/flyingrobots/jim/pull/832) implements the
seven-command inventory. The witness uses a TypeScript module extension
so Node can run the source without a separate compile step.

The [schema and pipe cases](../../spec/jim-command-catalog.spec.mjs)
check startup aliases, key forms, local quit, invalid declarations,
repeatable output and isolation between calls. The
[host cases](../../spec/jim-echo-command-catalog.spec.mjs) bind the reviewed
decision package and exercise each edit spelling, including Shift with
grave. Both direct edits repeat against the latest projection and name
the original receipt. A live check distinguished the projection basis
from the prior text head, so the policy names the projection explicitly.

No implementation item remains open in this slice. Changes to the
decision package require another command coverage review.
