# Echo Application Hosting Guide

This guide records the executable GraphQL/Wesley compatibility corridor and the
target Ambyte-native boundary. The compatibility walkthrough is implementation
evidence, not the final application composition.

Identity rules are governed by
[`docs/design/echo-identity-doctrine.md`](design/echo-identity-doctrine.md).

## Hard Rule

`Jim.edict` is the application and proposes work. Echo owns generic admission,
scheduling, ticks, receipts, witnessed causal history, recovery, bounded
program interpretation, and basis-pinned observation. `jedit.text` Ambyte
lawpacks own text semantics, composed by `jim.core`. Jedit/Bijou/native code owns terminal and process I/O plus
rendering. A TypeScript map, queue, runtime, or ledger may neither impersonate
Echo authority nor interpret Jim commands and choose application operations.

Test doubles are allowed only below `spec/` or `tests/`, must be injected
explicitly, and must use test-only identities. They are evidence fixtures, not
an alternate application mode.

## Current State

The production workspace now performs this narrow path:

1. Launch `native/jedit-echo-host`, a trusted Rust process linked to Echo.
2. Register the package generated from
   `contracts/jedit/echo-text.graphql` by Echo's Wesley contract-host
   extension.
3. Pack a generated EINT envelope for buffer creation or single-range
   replacement.
4. Submit it through Echo's WAL-acknowledged app capability.
5. Ask Echo's trusted host to admit the witnessed installed-package
   submission; Jim does not construct admission tickets or Echo identities.
6. Let Echo schedule and tick the registered operation.
7. Consume Echo's opaque receipt and query a basis-pinned bounded text window.
8. Recover the graph and continue editing from Echo's runtime WAL after
   process restart.

Create/open, single-range insert/replace/delete, checkpoint declaration, and
bounded text-window reads and native snapshot export are implemented. Multi-range editing,
undo/redo, causal gutter readings, and range `:why` fail closed with typed
obstructions.

The prior raw WASM facade is deleted. It was not the product text path and no
longer has a runnable side lane.

## Target Ownership

Echo owns:

- proposal admission and durable admission evidence;
- scheduler basis selection and deterministic tick selection;
- installed-package verification and invocation authority;
- receipts, obstructions, and causal parentage;
- witnessed graph history and restart recovery;
- basis-pinned observation execution;
- generic retention and causal-anchor admission.

`Jim.edict` owns:

- editor state, modes, operators, motions, cursor, selection, registers, and
  pending actions;
- canonical event interpretation, observation requests, operation intents,
  and outcome or obstruction handling.

`jedit.text` Ambyte lawpacks own:

- rope, buffer, checkpoint, range, and editor semantics;
- application fact schemas, identities, results, and typed obstructions;
- `ReplaceRange`, `CreateBuffer`, `DeclareCheckpoint`, and `TextWindow`.

Jedit/Bijou/native adapters own:

- canonical event decoding and raw process transport;
- package bootstrap and addressing;
- typed artifact codecs with no application decision logic;
- disposable line indexes, materialization caches, UI surfaces, and rendering.

The Wesley compatibility package currently supplies:

- canonical EINT codecs and operation ids generated from GraphQL;
- package registry and artifact evidence;
- generated mutation-rule and query-observer host helpers;
- a typed Rust binding around the transitional operation law.

Ambyte owns the generated semantic boundary:

- source checking, Core IR, and authority/lawpack closure;
- target lowering and compiler-produced package construction;
- structurally separate verification;
- request and outcome codecs;
- installed-operation metadata and transport stubs;
- schema and version compatibility checks.

Jim must not copy Echo identity, receipt, admission, scheduler, WAL, or support
policy algorithms into application code.

Echo production code must not implement or branch on `ReplaceRange`, rope,
`Buffer`, `TextWindow`, or any other Jim/Jedit vocabulary. A schema and oracle
are conformance resources, not executable semantics; only a compiler-produced,
independently verified generic package may supply runtime meaning.

## Current Compatibility Boundary

```mermaid
flowchart LR
    U[Jim UI]
    P[Typed process adapter]
    H[Trusted native Echo host]
    W[Wesley-generated package]
    E[Echo admission and scheduler]
    G[Witnessed Echo graph]
    R[Basis-pinned reading]

    U -->|validated Jim request| P
    P -->|JSONL request| H
    H -->|generated EINT| W
    W -->|registered operation| E
    E -->|committed tick| G
    G -->|bounded query| R
    R -->|opaque evidence| P
    P -->|typed outcome| U
```

The process adapter correlates requests and responses only. It is not text,
receipt, graph, or recovery authority.

In current compatibility code, TypeScript and native Rust still derive a Jim
request before Echo admission. That is migration debt. It must not be widened
or described as the final Ambyte design.

## Target Active-Observer Boundary

Jedit normalizes physical input into one canonical event envelope with stable
event, source, ordering, normalized-input, and admission coordinates. Echo
admits and transports the envelope without inspecting Jim or Jedit fields.
Only `jim.core`, authored from `Jim.edict`, interprets editor meaning. The
complete authority and settlement contract is frozen in
[Jim: Components, Responsibilities, and Ownership](jim-component-ownership.md).

```mermaid
sequenceDiagram
    participant T as Terminal adapter
    participant E as Echo authority realm
    participant J as jim.core
    participant W as TextWindow.edict
    participant R as ReplaceRange.edict

    T->>E: canonical event envelope
    E->>J: deliver opaquely under exact JimRelease
    J->>E: request bounded TextWindow
    E->>W: interpret compiler-produced generic program
    W-->>E: basis-bound Reading
    E-->>J: resume durable command attempt
    J->>R: compose jedit.text ReplaceRange law
    R-->>J: typed Buffer consequence or obstruction
    J-->>E: combined Jim-and-Buffer candidate
    E->>E: atomically settle candidate or retain conflict outcome
    E-->>T: projection for one declared causal view basis
```

A generated client in this boundary is a codec and transport stub. It may not
decide what a key means, derive a `ReplaceRange`, calculate a rope patch, or
advance cursor, mode, register, or operator state.

## Current Intent Lifecycle

```mermaid
sequenceDiagram
    participant J as Jim
    participant H as Native Echo host
    participant W as Generated Wesley package
    participant E as Echo runtime
    participant G as Echo graph history

    J->>J: Validate Jim coordinates and semantics
    J->>H: Request single-range replacement
    H->>W: Pack generated EINT
    H->>E: Submit with runtime WAL acknowledgement
    E->>G: Commit witnessed submission
    H->>E: Request installed-package admission
    E->>E: Derive admission from package evidence
    E->>W: Schedule registered operation at pinned basis
    W-->>E: Jim graph-rope patch
    E->>G: Commit facts, settlement, receipt, and frontier
    E-->>H: Opaque Echo outcome receipt
    H->>E: Execute bounded query observer
    E-->>H: Basis-pinned reading and support evidence
    H-->>J: Typed applied outcome and text projection
```

No Jim-owned code may mint an Echo receipt, derive an Echo admission identity,
advance a frontier, stage scheduler work directly, or publish an independent
graph and call it Echo history.

## Projection Rule

Line indexes, text windows, rendered lines, syntax spans, and materialized
exports are readings. Each reading must name its basis and coverage. Cache
entries are disposable and must be rejected when basis, policy, schema,
observer, or materializer versions disagree.

Deleting a projection must never delete causal history. Recovering a
projection must begin from witnessed Echo history, not from a Jim-owned replay
ledger.

## Checkpoints And Anchors

A Jim checkpoint declaration and an Echo causal anchor are separate facts:

- Jim may declare that rope head `H` is meaningful for reason `R`.
- Jim may request that Echo anchor a subject and retained roots under Echo
  policy.
- Echo decides whether to admit that anchor and returns opaque identities.
- Jim may associate the checkpoint with the admitted anchor without claiming
  to own the anchor.

Ordinary navigation markers and temporary checkpoints do not automatically
require a causal anchor.

## Failure Posture

An edit request names the head the caller observed when it chose its offsets
(`basisHeadId`). A host refuses a request whose head is not the one it holds
with the `stale-basis` obstruction, before any durable edit.

Missing Echo, a failed package registration, stale basis, invalid coordinates,
or unsupported operations produce typed obstructions. The application must
not:

- install an in-process replacement;
- construct fake Echo receipts;
- decode or reproduce Echo identity algorithms;
- treat a WAL registry as a second semantic authority;
- mutate a local graph and label it Echo-backed;
- continue with degraded causal evidence.

## Executable Evidence

From a clean checkout:

```bash
npm run build
npm run echo:test
node scripts/jedit-production-cutover-guard.mjs
JEDIT_DIST_PREBUILT=1 node --test spec/workspace-production-echo-wiring.spec.mjs
npm run witness:echo
```

`npm run witness:echo` performs a real create, replace, bounded observation,
and clean host shutdown. Its report carries the Echo receipt, admitted tick,
package artifact, observer plan, reading identity, commit hash, and rope support
count.

## Scoped History qualification

The [native SDK tests](../native/jedit-echo-host/tests/history_qualification.rs)
use `warp-core` 0.1.1 with `trusted_runtime` at
[Echo 240b201744d09c4ef638315aeeefc52c01836d8f](https://github.com/flyingrobots/echo/blob/240b201744d09c4ef638315aeeefc52c01836d8f/crates/warp-core/src/scoped_history.rs).
The [native lockfile](../native/jedit-echo-host/Cargo.lock) records the Git
revision. At the former pin `d1701c135ee8eec577303408483317de3867d9c0`,
the same test failed to compile with E0432 because `warp_core::scoped_history`
was absent. Run the following from the repository root to exercise the
public reader without Node or WebAssembly.

```bash
cargo test --locked --manifest-path native/jedit-echo-host/Cargo.toml --test history_qualification
```

Expect six tests to pass, including a native process reading tied submissions after recovery. The fixture binds the observer, buffer, head,
worldline, frontier, direction and disclosure policy to a live grant.
A trusted provider decodes installed Jim replacement intents and discloses
only matching receipt coordinates, operations and decisions. Denial carries
no rows or continuation. Only a complete traversal can establish absence.
Page boundaries remain observable. The byte limit covers canonical rows
and excludes transport framing.

The tests cover two observers and two buffers, decisions sharing a tick,
grant expiry, revocation and reissue, and a fresh host recovering from the same
write-ahead log in one process. A controlled epoch drives expiry. The fixture
does not establish commit binding.

The [opt-in caller comparison](../prototypes/history-qualification/README.md)
adds a real Jim edit and matches its receipt and tick through native Rust,
WebAssembly and a TypeScript agent using a test transport. This qualifies
the SDK under the fixture's law. The production [History port](design/0166-history-provider.md#runtime--api-contract) uses the same reader under the native host’s retained-edit law. Its grant lasts for one active opening. The wire protocol and production tests are separate from this comparison.

## Ambyte Convergence

The compatibility corridor is deliberately narrow. Do not restore feature
parity by widening handwritten Rust operation APIs.

The planned migration is:

1. Author the persistent-rope `ReplaceRange.edict` in `jedit.text`; the
   flat-text reference is already authored, built, and verified.
2. Build it through Ambyte's public application-build boundary.
3. Add only the generic Ambyte or Echo capabilities that the honest build proves
   missing; execute the exact verified package against the retained oracle.
4. Use the [bounded TextWindow package](design/0173-observer-lawpacks.md)
   exercised in Echo tests to build the smallest `Jim.edict` active observer.
5. Move production input to canonical event delivery and projection rendering.
6. Make direct frontend operation orchestration and the bespoke Wesley/Rust
   replacement path unreachable, then delete them.
7. Migrate buffer creation, checkpoint, save/export, undo/redo, and historical
   explanation as `jedit.text` lawpacks and bounded observations.
8. Delete semantic JSONL operation glue once only the event/artifact membrane
   remains.

The acceptance bar is not an Echo-shaped interface. Every user-visible text
transition and authoritative reading must be supported by first-class
witnessed Echo history.

## Native snapshot export

The native process supplies `observeSnapshot` through the logged host. The
session asks Echo for the requested buffer and head from byte zero to the
requested end. A historical head can still be read after a later edit.
The session checks the Echo-issued reading ID, buffer, head, returned range,
total extent and UTF-8 byte count. A partial window, an unavailable head or
a host without the capability returns a typed export obstruction before
the workspace writes anything.

Save takes the complete byte extent from the projection for the selected
head, even if only a prefix is visible. It waits for a successful read of
an admitted edit before allowing another save request.

The native loader opens a file read-only when its normalized text cannot
reproduce the original bytes. This covers invalid UTF-8 and CRLF or lone
carriage returns in the source file. Binary projections also stay read-only.
If the current session exported carriage returns or NUL bytes, a subsequent
save can replace those bytes only with a prior export reading and a matching
destination fingerprint. Reopening a lossy projection still protects it.
The snapshot query keeps its end at the selected byte extent. Its larger
payload allowance covers serialized line and support metadata, including
documents made entirely of newlines. The workspace checks the destination
fingerprint and writes the admitted text, retaining carriage returns and
trailing newlines. An export records
the reading ID and basis. A subsequent checkpoint is a separate operation.
The [filesystem policy](jim-component-ownership.md) describes the remaining
limitations on concurrent writers, recovery and reopening a changed path.

After `npm run build`, run `node --test spec/workspace-production-export*.spec.mjs`
with the repository's locked native dependencies. The witness compares the
file bytes, receipt log, head, tick and commit around export. It also requests
an earlier head and checks refusal of an unheld head.

## Browser host authority

Pass a logged Echo host as `echoAuthority` to both browser composition entry
points. Missing sessions fail before mounting. The in-memory simulator lives
only in test support. Browser storage cannot override seed bytes or receive
exports. The bundled WASM host provides host-local observations and does
not offer snapshot export. Configuring `onSave` alone cannot enable it.

The [demo](browser-demo.md) uses a limited WASM edit provider. Injection alone
does not establish [Universal Kitten Symmetry](jim-component-ownership.md#universal-kitten-symmetry).
