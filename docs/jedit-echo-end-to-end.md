# Jim + Echo End-To-End Guide

The native text path combines an authored edit with generated bindings for
import, checkpoints and reading. The target is `Jim.edict` running as an Echo-realized active
observer; Jedit/Bijou/native code becomes its I/O body, and generated clients
remain semantic-free codecs and transport stubs.

## Target Corridor

Jedit normalizes physical input into one canonical event envelope with stable
event, source, ordering, normalized-input, and admission coordinates. Echo
admits and transports the envelope without inspecting Jim or Jedit fields.
Only `jim.core`, authored from `Jim.edict`, interprets editor meaning. See
[Jim: Components, Responsibilities, and Ownership](jim-component-ownership.md)
for the frozen ownership and causal-settlement contract.

```text
terminal bytes
-> Jedit emits one canonical event envelope
-> Echo realm admits and delivers it opaquely under an exact JimRelease
-> jim.core interprets the event and durably retains any command attempt
-> jim.core requests jedit.text TextWindow.edict
-> Echo returns a basis-bound Reading
-> jim.core composes jedit.text ReplaceRange.edict
-> Echo privately evaluates one combined Jim-and-buffer candidate
-> one realm and epoch atomically settles Jim, Buffer, result, and evidence
   or retains a distinct CandidateSettlementRejected outcome
-> Jedit renders one declared causal view basis
```

Echo never learns `ReplaceRange`, rope, `Buffer`, or `TextWindow` semantics.
Those are application-owned `jedit.text` law composed by `jim.core`. A direct
operation runner may exist as a test-only conformance harness, but it is not the
production editor.

## Current Truth

Direct file launch uses the [active observer](jim-component-ownership.md#direct-file-settlement).
The terminal sends an open request, then ordered physical events to
`jedit-echo-host --jim`. A single authority directory under the working
directory binds the canonical file path to its imported bytes. Only use a
trusted working directory. The log contains file data. The same source opened
in a different working directory starts a separate realm.

For the no-argument workspace, the following steps apply.

1. `npm run jim` builds and launches `jedit-echo-host` as a trusted native
   process.
2. The host initializes a real `WorldlineRuntime`, filesystem runtime WAL, and
   deterministic Echo engine.
3. The host admits the compiled ReplaceRange package and registers generated
   handlers for import, checkpoint declaration and text-window observation.
4. Mutations enter through Echo's WAL-acknowledged app capability, receive
   Echo-owned installed-operation admission evidence, and execute only during a
   scheduler-owned tick.
5. Text authority is an immutable graph rope in Echo's worldline graph.
6. TypeScript receives opaque receipt and reading identities over a JSONL
   process port and installs only bounded observed text as visible projection.

There is no TypeScript text authority, fake production transport, local receipt
builder, snapshot fallback, or optimistic settled-text mutation.

## Implemented Surface

The real corridor currently implements:

- create a buffer, or reopen one whose import anchor matches the file's current
  bytes (otherwise the open is a typed obstruction; see
  [How Jim sees source files](jim-component-ownership.md#how-jim-sees-source-files));
- insert text through single-range replacement;
- replace one UTF-8 byte range;
- delete one UTF-8 byte range;
- observe a bounded text window at an explicit rope head;
- recover the graph and receipts from Echo's filesystem WAL after restart;
- continue editing after recovery.

These operations remain typed obstructions:

- multi-range edits;
- causal-anchor association (checkpoint declaration itself is implemented);
- save and export;
- causal line-diff and gutter evidence;
- `:why` range explanation;
- undo and redo.

The product remains intentionally incomplete rather than implementing those
features through a second authority.

## Current Compatibility Ownership

| Concern | Owner |
| --- | --- |
| Modal UI, Vim syntax, cursor, viewport, settings | Transitional Jim TypeScript |
| Rope fact schema, text ranges, replacement semantics | Authored ReplaceRange with native import and projection adapters |
| GraphQL operation declaration | Jim |
| EINT codecs, operation ids, registry, host rule helpers | Echo Wesley generator |
| Package verification and registration | Echo trusted host |
| Submission admission, WAL, scheduling, ticks, receipts | Echo |
| Authoritative graph and restart reconstruction | Echo |
| Bounded query execution and reading evidence | Echo |
| JSONL process transport and UI mapping | Jim adapters |
| Future `Jim.edict` and application lawpacks | Jim-authored Ambyte source |
| Checking, lowering, packages, verification, generated codecs | Ambyte |
| Syntax and structural projections | Graft |
| Terminal loop and surfaces | Bijou |

This table describes what is running, not what should remain. In the target,
`Jim.edict` owns modal state and event interpretation; `jedit.text` lawpacks own
operations and optics, composed by `jim.core`; Jedit/Bijou/native adapters only decode events,
transport artifacts, and render projections. Jim treats Echo-issued head, tick,
commit, receipt, and reading identities as opaque.

## Build And Startup

```sh
npm run jim
```

The script first runs:

```sh
cargo build --manifest-path native/jedit-echo-host/Cargo.toml
```

The TypeScript adapter then launches:

```text
native/jedit-echo-host/target/debug/jedit-echo-host
```

Optional process-boundary configuration:

- `JEDIT_ECHO_HOST_BIN` selects a compatible host binary.
- `JEDIT_ECHO_WAL_DIR` selects the filesystem runtime-WAL directory.

If the binary is unavailable, emits invalid JSONL, or exits, pending and future
text requests become typed obstructions. No local fallback is selected.

## Package Construction

The authored compatibility contract is
`contracts/jedit/echo-text.graphql`. From an Echo checkout, generate against
the Jim checkout with:

```sh
cargo run -p echo-wesley-gen -- \
  --schema /path/to/jedit/contracts/jedit/echo-text.graphql \
  --contract-host \
  --out /path/to/jedit/native/jedit-echo-host/src/generated/contract.rs
rustfmt --edition 2021 \
  /path/to/jedit/native/jedit-echo-host/src/generated/contract.rs
```

The checked generated Rust binds:

- canonical EINT codecs;
- stable operation and query ids;
- package registry and compatibility evidence;
- generated contract rules and runtime-ingress footprints;
- the bounded text-window observer plan.

`native/jedit-echo-host/src/contract.rs` supplies transitional Rust operation
handlers for creation, checkpoint declaration and text windows. The legacy
edit decoder supports earlier receipts. New edits enter through `src/authored.rs`.

## Startup Sequence

```mermaid
sequenceDiagram
    autonumber
    participant CLI as Jim CLI
    participant Boot as Workspace Bootstrap
    participant TS as Process Adapter
    participant Host as Trusted Rust Host
    participant WAL as Echo Runtime WAL
    participant Echo as Echo Runtime + Engine
    participant App as Jim Workspace

    CLI->>Boot: runJeditWorkspace()
    Boot->>TS: createEchoTextContractHostProcess()
    TS->>Host: spawn jedit-echo-host
    Host->>Echo: initialize worldline + deterministic engine
    Host->>WAL: open and recover filesystem history
    Host->>Echo: restore witnessed runtime state
    Host->>Echo: register generated contract package
    Host->>Echo: admit and install compiled ReplaceRange
    TS-->>Boot: typed host port
    Boot->>App: createWorkspaceApp(options, productionText)
    App-->>CLI: Bijou app starts
```

## One Authored Replacement, End To End

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as Jim UI
    participant TS as TypeScript Adapter
    participant Host as Trusted Rust Host
    participant App as Echo App Capability
    participant WAL as Echo Runtime WAL
    participant S as Echo Scheduler
    participant Op as Authored ReplaceRange program
    participant G as Echo Worldline Graph
    participant Q as Generated TextWindow Observer

    User->>UI: insert text
    UI->>UI: derive UTF-8 range and current basis head
    UI->>TS: replaceRange(request)
    TS->>Host: JSONL replace request
    Host->>Host: refuse stale-basis unless the request's head is the buffer's head
    Host->>Host: build the edit schedule on the observed buffer
    Host->>Host: admit the authored invocation and pack an Action
    Host->>App: submit_intent_with_runtime_wal_ack(envelope)
    App->>WAL: commit witnessed submission + envelope
    WAL-->>App: durable acceptance
    Host->>S: tick_once
    S->>Op: evaluate authored program on the pinned basis
    Op->>G: emit persistent rope path-copy patch
    S->>WAL: commit graph delta + receipt + correlation
    WAL-->>S: durable tick commit
    Host->>App: observe_intent_outcome(id)
    App-->>Host: applied + opaque Echo receipt
    Host-->>TS: applied buffer basis
    TS-->>UI: admitted text basis
    UI->>TS: observeWindow(new basis, aperture)
    TS->>Host: JSONL bounded query
    Host->>Q: observe generated query at Echo frontier
    Q->>G: read requested rope leaves
    G-->>Q: bounded bytes + support identities
    Q-->>Host: reading artifact
    Host-->>TS: bounded projection + reading identity
    TS-->>UI: install visible text projection
```

If Echo admits an edit but observation fails, the workspace keeps the last
confirmed text and cursor on screen. It retains the planned cursor alongside
the commit receipt’s basis and retries the read at that head. A reading for a
different head or a partial window leaves recovery pending. The next editor
key requests recovery before motion, mode changes or edits resume. Both automatic
and manual retries request the full admitted extent. Only a complete read
at that head restores text and cursor together without another edit.

The [workspace recovery test](../tests/workspace-retry-cursor.spec.mjs) starts
with an empty buffer, inserts `x`, forces a failed observation and lets the
retry succeed. Inserting `y` then gives `xy` with one receipt per insertion.
Repeated refusals leave the old reading visible.

The local Vim planner shown here is transitional semantic authority. Final
production must deliver the canonical event to `Jim.edict`, which alone
interprets the command, derives the operation intent, and advances Jim state.

## Rope Authority

A mutable schema-2 buffer points to an immutable head. Branches reference
children and leaves hold UTF-8 bytes. A narrow edit splits the basis rope, creates replacement leaves, joins
the resulting roots, and updates the buffer's canonical head during the Echo
tick. Untouched subtrees retain identity.

Materialized strings exist only at boundaries:

- initial import bytes;
- replacement input;
- bounded text-window output;
- eventual save/export projection.

No retained full-string root is the authoritative edit history.

## Restart

The host starts from an empty runtime shell, opens Echo's filesystem WAL, and
asks Echo to reconstruct witnessed submissions, committed graph state,
provenance, and receipt correlations. Package registration then restores the
verified executable operation boundary.

The restart witness proves that recovered text can be observed and that a new
authored replacement can be admitted and committed afterward. A process-local
map is never the recovery authority.

## Test Policy

Tests may inject deterministic ports under `spec/` and native test targets.
Product source may not contain fake, fixture, in-memory, snapshot-authority,
Jim-owned admission-ticket, local receipt, or local scheduler implementations.

The policy is executable:

```sh
node scripts/jedit-production-cutover-guard.mjs
```

The guard scans `src/**/*.ts`, executable scripts, and
`native/jedit-echo-host/src/**/*.rs`. It also pins deleted authority files so
they cannot quietly return.

## Evidence

Run:

```sh
npm run echo:test
npm run build
JEDIT_DIST_PREBUILT=1 node --test spec/workspace-production-echo-wiring.spec.mjs
node scripts/jedit-production-cutover-guard.mjs
```

## Ambyte Migration

The compatibility corridor exists to apply product pressure now, not to become
permanent protocol law. The convergence order is:

1. Keep create, replace, and bounded read green through real Echo.
2. Rebuild the locked `ReplaceRange.edict` package through Ambyte's public application
   boundary.
3. Execute the exact compiler-produced package with only generic Echo runtime
   capabilities and compare it with the independent Jedit oracle.
4. Use the [bounded TextWindow package](design/0173-observer-lawpacks.md)
   exercised in Echo tests to build the smallest `Jim.edict` active observer.
5. Move production to canonical event delivery and disposable projection
   rendering.
6. Retire frontend operation orchestration once event delivery works.
7. Migrate buffer create/open, checkpoint, save/export, and inverse operations
   as `jedit.text` Ambyte lawpacks and bounded readings.
8. Delete the compatibility package and semantic process protocol.

No migration step may restore local text authority to make the editor appear
more complete.

## Bounded read

The host also exposes Jim's compiled bounded read (`jedit.text.replace_range@1`
as a read of a `jedit.text@1.FactBytes` atom) through five JSONL requests:
`bounded-read-open`, `bounded-read-submit`, `bounded-read-tick`,
`bounded-read-outcome` and `bounded-read-close`. They
install the pinned package and a grant, submit reads through Echo's public
admission path, run `tick_once` and return each outcome with its Ambyte
observation. `edict/bounded-read/README.md` states the requests, the cases and
what each is asserted against.

## Atom write

`native/jedit-echo-host/src/atom_write.rs` changes one atom through Echo's
scheduler. The write is Echo's fixed `AnchoredNodeAttachmentCompareAndSet`
operation: the host admits and installs its package, submits "replace
`before` with `after`" as an executable-operation Action with
`submit_intent_with_runtime_wal_ack`, and `tick_once` commits it. The
report reads the atom back and binds the receipt to the commit: its
`commit_id` is the tip of Echo's history for the worldline, its
`state_root_after` is the worldline's state root, its `state_root_before` is
the root before the write, and its `worldline_tick_after` is the worldline's
tick.

The `jim-atom-write` binary runs one process step over a filesystem WAL
directory. `tests/atom_write_recovery.rs` kills the writer with `abort()`
right after Echo acknowledged a durable WAL record, at two boundaries:

- after the Action's acceptance and before any tick: a fresh process recovers
  it as pending, one tick commits it, and the result, receipt bytes included,
  equals an uninterrupted write; a further process applies nothing more;
- after the tick: a fresh process recovers the commit and its receipt
  unchanged, and another tick applies nothing.

Repeating the write after its commit is obstructed (`PreconditionMismatch`)
and leaves the atom and state root unchanged.

This is Echo's fixed operation, not an Ambyte-compiled authored effect. Its
package's semantic closure names the write's labels, not compiled Jim source.
At that Echo pin authored-effect Actions could not commit yet
(flyingrobots/echo#1226, flyingrobots/echo#1227). From Echo `2801f9d9` they
commit and recover; see the ReplaceRange section below.

Run the atom write proof with `npm run echo:atom-write:prove` (first proven at Echo `1aac89b8f831047137cfc10c0c2dbba7ec8a0b18`).

## ReplaceRange through Echo's tick, with recovery

`native/jedit-echo-host/tests/replace_range_tick.rs` runs Jim's compiled
ReplaceRange as an authored-effect Action through `tick_once`, pinned to Echo
`60bc1f2e37bf5db40111622dd5666c53329574e5` and Ambyte `2bca3f16` (#820). The
package fixture (`tests/fixtures/replace-range-candidate`) is built through
Echo's provider path from Jim's source. Its program carries an
`effect_profile` (`ambyte-tariff/3`, constant bound 51,739,957,024 units) and a
`key_declaration`, and declares a 256 MiB allocation ceiling.
Its build is recorded in the fixture's `provenance.json`, with a sha256
sidecar. Since #460 it is built from the committed rope application with its
committed budget (no harness rewrite), and its refusals carry the deciding
check. `tests/replace-range-package-fixture.spec.mjs`
checks the digest, the pins and the program fields.

- A one-leaf edit (`middle-ascii-insert`) and an edit that crosses a leaf
  boundary and rebalances (`cross-leaf-rebalance`) both commit. Each receipt's
  commit id is the tip of Echo's history.
- Separately, the text read back from the committed rope equals a byte-splice
  reference model of the fixture's before text.
- The `recovery_*` tests abort a child writer on a filesystem WAL after
  durable acceptance and after the tick. A fresh host with no package
  installed recovers the same outcome, charge, state root, commit and text as
  an uninterrupted run, and its next tick applies nothing.

Charges are Echo's receipt charges in `ambyte-tariff/3` units: one-leaf
4,282,563; boundary 55,517,483; a warm one-byte insert 4,287,904 on a 6-byte
document and 24,730,671 on an 8,192-byte one (#473: every schedule row is
named in order).

Run the release proof with `cargo test --locked --release --manifest-path native/jedit-echo-host/Cargo.toml --test replace_range_tick -- --nocapture --test-threads=1`. The warpspace `prove`
workflow runs this release command at the selected pins. Jim CI exercises the same test target in its full debug host suite.
