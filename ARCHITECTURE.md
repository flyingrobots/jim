# Architecture

Jim selects a terminal session at startup. Opening the workspace and
passing a file on the command line choose different protocols. A local
browser embed supplies its own workspace host.

The broader project doctrine is written down in
[docs/design/project-invariants.md](docs/design/project-invariants.md).

## Layer Rules

- [The launcher](src/main.ts) handles help and version first. With no file it
  starts [the workspace](src/main-workspace.ts). Bijou drives the terminal
  loop. The workspace plans commands and calls a text session through ports.
  [The native process adapter](src/adapters/echo-text-contract-host-process.ts)
  starts the host without arguments for workspace contract requests.
- With a file, the launcher calls [the terminal adapter](src/adapters/jim-terminal.ts).
  The adapter imports
  a regular UTF-8 file of at most 4,096 bytes, normalizes input and renders
  projections or typed refusals. Bijou handles display width.
- [The process adapter](src/adapters/jim-host-process.ts) selects the local
  realm directory and starts [the native host](native/jedit-echo-host/src/main.rs)
  with `--jim`. [The wire adapter](src/adapters/jim-wire.ts) validates replies.
  Keep JSON, terminal bytes, paths and process management at this boundary.
- [The native observer adapter](native/jedit-echo-host/src/jim.rs) opens or
  recovers the realm, binds input to the observed basis and checks the
  projection against committed evidence. Rust initializes the one-leaf
  representation and supplies no alternate edit planner.
- [Jim.edict](edict/jim/src/Jim.edict) defines the command decision and
  composes the text operation. Ambyte compiles the release programs.
  Echo admits, executes and records them. Only the verified programs can
  advance direct-file editor state in response to a key.

The [workspace and browser boundary](docs/jim-component-ownership.md#workspace-and-browser-sessions)
refines [DX-0298](docs/design/0298-observer-cutover.md). Keep native dispatch
separate from `--jim` admission. A refused request ends on the selected
protocol. The [browser module](docs/browser-bundle.md) uses a supplied Echo
session instead of spawning a native process.

## Target Ownership

`docs/jim-component-ownership.md` owns the Jim/Jedit/Ambyte/Echo target
ownership and causal model, including each component's territory, the five
non-negotiable causal clauses, and the vocabulary Echo must never carry.

In one line: the final application is Jim authored in Ambyte and realized by
Echo, with Jedit, Bijou, and the native adapters as Jim's body. Every
normative rule about who owns what lives in the document above; this file does
not restate them.

[Portable application law](docs/jim-component-ownership.md#portable-application-law) defines the boundary between Jim's domain and a runtime realization. [ADR 0002](docs/adr/0002-portable-application-semantics.md) authorizes a synthetic portability trial. Echo remains the production authority.

## Non-Negotiables

- One file, one runtime truth.
- No file over 500 LOC.
- No `any`.
- No `unknown`.
- No magic strings or magic numbers in behavioral logic.
- No stringly state machines in core logic.
- Runtime objects must carry meaning immediately after boundary decode.
- No ambient path/host/user/machine values in hashed payloads.

## Runtime First

Compile-time types are not a substitute for runtime truth.

- External input is untrusted until decoded at the adapter boundary.
- Domain code works with validated runtime objects only.
- Invalid states should be rejected early, not threaded through the system as loose primitives.

## Contract Authority

Jim-owned Ambyte source is the executable application law. A schema, oracle,
compiler target, and runtime receipt are distinct artifacts:

- `jedit.text.schema@1` defines application fact shapes, codecs, and identity
  rules;
- `jedit.text.ReplaceRange.oracle@1` is independent expected-behavior evidence;
- `ReplaceRange.edict` is the authored operation semantics;
- compiler-produced Echo Target IR and its verified package are executable
  meaning; and
- an Echo receipt is evidence that one admitted package ran against one basis.

Neither the schema nor the oracle is a program. Echo must not reverse-engineer
application behavior from either one. Handwritten TypeScript codecs, admission
logic, receipts, local executors, metadata-only descriptors, and handwritten
packages are forbidden substitutes.

In the direct-file session, normal-mode `x`, `~` and `.` follow one route.

```text
physical key and observed basis
-> terminal and process adapters
-> native --jim session in a local Echo realm
-> verified Jim decision over a bounded TextWindow
-> ReplaceRange and Jim continuation in one successful Tick
-> checked projection from committed facts
```

[Direct file settlement](docs/jim-component-ownership.md#direct-file-settlement)
defines the ASCII restriction, stale-basis resolution and restart boundary.
The file supplies the initial bytes. Edits persist in the realm and leave
that file unchanged. Unsupported input cannot select another editor.

At the target boundary, Jedit normalizes physical input into one canonical
event envelope with stable event, source, ordering, normalized-input, and
admission coordinates. Echo admits and transports that envelope without
inspecting Jim or Jedit fields. Only `jim.core`, authored from `Jim.edict`,
interprets editor meaning. The exact wire schema belongs to the event protocol
ADR; the ownership invariant is frozen in
[Jim: Components, Responsibilities, and Ownership](docs/jim-component-ownership.md).

The target corridor is:

```text
terminal bytes
-> Jedit adapter emits one canonical event envelope
-> Echo realm admits and delivers it opaquely under an exact JimRelease
-> jim.core interprets the event and durably retains any command attempt
-> jim.core requests a jedit.text bounded optic such as TextWindow.edict
-> Echo returns a basis-bound Reading
-> jim.core composes jedit.text law such as ReplaceRange.edict
-> Echo privately evaluates one combined Jim-and-buffer candidate
-> one realm and epoch atomically settles Jim, Buffer, result, and evidence
   or retains a distinct CandidateSettlementRejected outcome
-> Jedit renders one declared causal view basis
```

The longer sequence describes the target for richer commands. Independent
proofs of text operations and bounded reads confer no production entry point.

## Identity Doctrine (Locked)

Runtime identity follows the locked doctrine in
[docs/design/echo-identity-doctrine.md](docs/design/echo-identity-doctrine.md):

- **Values** (`ContentRef`, `RecordRef`) are content-addressed.
- **Things** (`WorldlineId`, `SessionId`, `AnchorId`, `NamespaceId`, `BindingId`)
  are declared IDs.
- **Names** are bindings and stay in local/policy resolution layers.
- **Views** are Basis specs used for observation, not storage units.
- **WSC transport** carries selected records + binding hints and does not rewrite
  canonical payload bytes.

Import policy for transported history is explicit:
`inspect` (default), `fork`, or `adopt`.
That policy must be represented in binding metadata so behavior survives reopen.

## Dependency Rule

Follow strict hexagonal architecture. Dependencies point inward.
Keep transport and presentation behind typed
ports, inject concrete adapters at composition time and keep application
law independent of terminal, filesystem and process APIs. A new adapter
must submit the same event and display the same settled evidence.

## Editor Vocabulary

The target UI uses the following vocabulary. The running terminal shows a
single buffer and its status. Panels and lenses describe future surfaces.

- Buffer
  An open document and its editing state. In the long-term design, a buffer
  points at an Echo-backed rope-worldline head and uses that as editable
  truth.

- Pane
  A visible interactive region in the terminal layout. The main editor is a
  pane. Side surfaces may also be panes when visible.

- Panel
  An auxiliary pane that is hidden by default and opened intentionally, such as
  file browsing or Graft.

- Lens
  An alternate view over the active buffer. A lens does not create a second
  buffer. Preview, diff, and similar read models belong here.

## Target UX invariants

- The default layout is one main editor pane with minimal chrome.
- The header has one job: identify what the main pane is showing.
- The footer’s line 1 is owned by the focused surface and may show mode, chord
  state, prompt state, or local interaction hints.
- Reserve a second footer line for buffer and session status.
- Hidden panels do not consume space, focus, or attention.
- `tab` cycles focus only across visible interactive panes.
- Panel visibility is explicit. A panel-opening chord should also close that
  same panel.
- The main editing experience must remain readable and calm even when richer
  surfaces exist around it.
- Preview and structural inspection surfaces are projections over buffer truth,
  not competing sources of truth.
- If a surface is stale relative to the buffer, the staleness must be visible.

## Graft Integration Posture

The workspace uses Graft for structural projections. The direct-file
terminal has no Graft dependency.

What Graft should own:

- structural projections over dirty in-memory buffers
- syntax spans for source highlighting
- fold regions
- parser-backed diagnostics
- cursor-node lookup and parent context
- structural selection growth and shrink
- symbol occurrences and rename preview
- structural diff, semantic summary, and anchor-affinity style snapshot mapping

What `Jim.edict` should own:

- buffer lifecycle over Echo-backed rope heads
- cursoring, selection state, and undo/redo over edit groups grounded in ticks
- edit-group and undo policy over ticks
- Vim-shaped mode semantics and input interpretation
- observation requests, operation intents, and outcome handling

What Jedit/Bijou/native adapters should own:

- panes, panels, focus, and lens lifecycle
- terminal decoding, process bootstrap, raw I/O, and rendering
- file import/export adapters invoked under Jim-authored policy
- paint decisions and terminal-specific rendering

Why the boundary exists:

- Graft's `StructuredBuffer` surface is an immutable parsed snapshot over
  `path + content`, which is excellent for language intelligence but not a
  substitute for an editor runtime.
- Editor truth needs a lawful text-edit kernel with tick-grounded history and
  stable anchors. The persistent rope is `jedit.text` law hosted in Echo's
  graph (see `docs/design/0159-edict-rope-representation.md`), not a Graft
  concern.
- Structural projections and causal text truth are related, but they are not
  the same layer.

The intended stack is:

- `Jim.edict` owns editing interaction and buffer lifecycle over causal text
  frontiers
- Graft provides structural intelligence and parser-backed projections
- Echo owns generic admission, scheduling, graph state, receipts, and
  recovery; it hosts the rope as application law, not as a built-in text engine
- Echo persistence owns durable causal history
- filesystem remains a working projection boundary
- Git remains an ecosystem projection and compatibility export

A future Graft integration should consume a bounded reading directly.
Removing its cache or changing its transport must leave the editor's
causal history intact.

## Testing Rule

Tests are executable spec.

- Red first for new behavior or bugfixes.
- App and domain tests should assert behavior through ports.
- Adapter tests should assert boundary decode/encode and transport behavior.
- Quality rules are allowed to ratchet through executable checks even before the repo is fully compliant.
