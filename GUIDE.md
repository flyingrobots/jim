# Guide

This guide is the short operational entry point for running and validating
`jedit`. For architecture doctrine, read [ARCHITECTURE.md](ARCHITECTURE.md).
For the render path and runtime details, read
[ADVANCED_GUIDE.md](ADVANCED_GUIDE.md).

## Run The App

Install dependencies once:

```sh
npm ci
```

Start the TUI:

```sh
npm run jim
```

`npm run jim` first compiles `native/jedit-echo-host`, then starts the TUI. The
workspace launches that trusted Rust host as a child process. Set
`JEDIT_ECHO_HOST_BIN` only to select another compatible host binary and
`JEDIT_ECHO_WAL_DIR` only to select its filesystem runtime-WAL directory. If the
host is missing or exits, text operations fail closed. Jim does not fall back to
a local text runtime.

### Startup flags

`jedit --version` (or `-V`) prints `jedit <version>`, where the version is
`package.json`'s, and exits. `jedit --help` (or `-h`) prints that line, the
usage `jedit [--version|-V] [--help|-h]`, and the two options, and exits. Both
return before the workspace module is loaded, so they never start the terminal
UI or the native Echo host. A flag counts only as the sole argument; any other
arguments start the editor. `src/adapters/jedit-startup-cli.ts` implements this
and `spec/jedit-startup-cli.spec.mjs` pins it.

Build the app:

```sh
npm run build
```

`npm run build` compiles the native Echo host, compiles TypeScript, and copies
runtime assets. The generated Rust contract bindings are checked in so normal
builds do not require a sibling Echo checkout or generator invocation.

## Files explorer

Ctrl+B opens Files in navigation mode. Click a folder or press Enter to expand
or collapse it inline. Right/l expands a folder or selects its first visible
child; on a file it opens the file, like Enter. Left/h collapses a folder or
selects its parent and does nothing at the top level. Backspace and Alt+Up move
the root upward from any row. Enter or Right/l do so only on `..`; clicking `..`
only selects it. Refresh with r or Ctrl+R reloads the root and collapses
expanded branches.

Click a file to select it and preview its contents in the main viewer. Enter
opens that file for editing. Previews use Graft syntax colors, show unsaved
open-buffer text, and remain read-only. When a modified buffer's text is not
loaded from the top of the file, the preview shows an unsaved-changes notice
instead of the saved file. A dirty editor projection over a clean authority,
or a pending edit, also shows this notice even at the file head.
Unsupported syntax or a parser failure leaves a
readable plain-text preview.

Press / to filter known visible paths; matching children retain their folder
ancestors, and the matching file stays selected. Esc/Enter exits filter editing
and keeps the query, Ctrl+U clears it, and Ctrl+G leaves the prompt for Graft.
While the prompt is open, Backspace edits the query instead of moving the root.
Closed directories are loaded only when expanded.

## Validate The Workspace

Use the normal local gate:

```sh
npm run check
```

That runs:

```text
npm run test:all   (which builds first, then runs spec/ and tests/)
npm run quality
```

Tests may explicitly inject test-only Echo doubles. Product source contains no
fake, fixture, in-memory, or snapshot text authority.

## Generated Operation Corridor

The former Node-host Wesley generators and generated TypeScript projections
remain deleted. The current compatibility corridor instead uses a small GraphQL
contract compiled by Echo's Wesley contract-host extension into Rust:

```text
Jim command
-> typed process adapter
-> trusted native Echo host
-> Wesley-generated EINT binding and registered package
-> Echo-owned WAL admission and scheduler tick
-> Jim graph-rope facts and opaque Echo receipt
-> basis-pinned bounded observation
```

The implemented surface is intentionally narrow: create/open a buffer,
single-range replace/insert/delete, checkpoint declaration, and bounded
text-window observation. Other operations return typed obstructions. Ambyte will replace the transitional Rust
operation law and invocation seam operation by operation; do not widen this
compatibility path merely to regain feature parity.

## Echo Witnesses

The product startup path runs Echo directly in the trusted native host. Unit
tests use explicit test-only doubles where isolation is required.

The primary product witness is:

```sh
npm run echo:test
JEDIT_DIST_PREBUILT=1 node --test spec/workspace-production-echo-wiring.spec.mjs
```

It proves generated package registration, WAL-acknowledged submission,
Echo-owned admission and ticks, graph-rope mutation, bounded observation,
restart recovery, and continued editing after recovery.

The machine-readable end-to-end witness is:

```sh
npm run witness:echo
```

Its JSON output includes the Echo receipt, admitted tick, package artifact,
basis-pinned reading, commit hash, rope support count, and observed text. It
uses the same native host process as the product; it does not substitute a
test runtime or a raw kernel facade.

## Current Runtime Truth

In production, Echo/session authority owns causal text. `EditorState.lines` is
a disposable visible projection populated from Echo observations. Proposed
edits do not mutate it; an admitted operation must return a new basis-pinned
reading before changed text becomes visible. It is never saved or recovered as
authority.

Source rendering, Markdown preview, drawers, syntax highlighting, and footer
state are projections over that visible/session projection.

There is no transitional in-memory executor and no generated-metadata-only
consumer. The current `ReplaceRange` operation is registered and executed by
Echo through the Wesley compatibility package. Its eventual replacement must
be a real installed Ambyte operation, not another local executor.
