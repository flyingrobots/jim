---
title: "DL-0159 - Edict-Authored Rope Representation"
legend: "DL"
lane: "design"
issue: "https://github.com/flyingrobots/jedit/issues/296"
status: "draft"
owners:
  - "@flyingrobots"
created: "2026-10-15"
updated: "2026-11-10"
---

# DL-0159 - Edict-Authored Rope Representation

## Linked Issue

- [#296 Author and prove Jim's first Edict operation: `ReplaceRange`](https://github.com/flyingrobots/jedit/issues/296)
- [#350 Reopening a file silently reuses a stale rope](https://github.com/flyingrobots/jedit/issues/350) (closed by #356)
- Echo design: [Authored Operation Effects](https://github.com/flyingrobots/echo/blob/main/docs/architecture/authored-operation-effects.md)
  (on main; its own status line says not implemented)
- Echo implementation: [echo#921 exact-parent authored graph effects](https://github.com/flyingrobots/echo/pull/921) (draft)

## Decision Summary

Review ruling (2026-10-20): **enhance**. The architectural direction is
approved; schema 2 is not frozen until the corrections below hold and the
representation gate passes. The filesystem save and recovery guarantees of the
previous revision are withdrawn and replaced by the file-crossing contract
below.

Jim's Edict-authored rope uses a new text schema, `jedit.text.schema@2`:

- Every structural relation is a typed Echo edge; atoms carry only scalar
  facts, encoded with Echo's exact canonical codec profile.
- Immutable nodes are content-addressed under Echo's generic bridge identity
  law `ContentAddressV1`, so unchanged subtrees keep their identity across
  edits and both Edict and Echo compute the same ids from the stored facts.
- The graph holds the **current** representation and its current obligations
  only. Echo's ticks and receipts are the causal history; Jim keeps no chain of
  predecessor heads.
- Four file facts stay apart: import provenance, the current logical content,
  the **accepted host basis** Jim works against, and the evidence of each
  export.

The design has two acceptance gates. The **representation gate** covers the
schema, identity, structural invariants, authored effects, resource behavior,
atomic publication, and recovery of edits. The **file-crossing gate** covers
observation evidence, the accepted host basis, the export lifecycle,
retention, interference guarantees, and reconciliation. Passing the first does
not imply anything about the second.

This replaces nothing in production yet. `jedit.text.schema@1` (DL-0158), the
native planner, and its oracle remain the current truth until the authored rope
passes the representation gate and cuts over; then the native law is deleted.

## Sponsored Human

A developer editing in Jim wants every edit to be explainable and recoverable
from Echo's own history, without trusting a native planner whose structure Echo
cannot see, and wants Jim never to claim more about their file than it knows.

## Sponsored Agent

An agent needs the current rope, and the identity of the file bytes it
descends from, to be reachable through typed graph structure from the worldline
root, and needs past edits explained by Echo's causal history, so it never
decodes application JSON. When it needs earlier bytes, it needs a named
retention contract that says whether they are still available.

## Hill

A reviewer can check, from this document and the draft source alone, which
node, edge, and atom an Edict-authored `ReplaceRange` reads and writes, how
every id is computed, which resource envelope it supports, and which claims
about the file are backed by which evidence.

## Current Truth

Schema 1 (DL-0158, `native/jedit-echo-host/src/records.rs`):

- Seven fact types (Buffer, Blob, Leaf, Branch, Head, Rewrite, Diff), each a
  node whose alpha atom is compact field-ordered UTF-8 JSON.
- Child links are node ids inside that JSON. The graph has no edges.
- Leaves reference a byte range inside a separate Blob.
- Per-node metrics include UTF-16 length, which only the native rope reads.
- `BufferFact` is the only mutable node; it names the canonical head by id.

Echo facts that constrain the choice:

- The state root walks outgoing edges from the worldline root. Nodes reachable
  only through ids inside atom bytes are excluded from it
  (`crates/warp-core/src/snapshot.rs`, `worldline_state.rs`).
- Echo's attachment law forbids hiding structural dependencies in payload bytes
  (`crates/warp-core/src/attachment.rs`; `docs/invariants/warp-two-plane-law.md`).
- The bridge design fixes `ContentAddressV1`: content node ids, content edge
  ids, and mutable slot edge ids, each BLAKE3 over its own domain
  (Authored Operation Effects, *Identity laws*). Echo recomputes every id a
  proposal creates and refuses a mismatch.
- The bridge refuses duplicate effect targets, including identical `ensure`s
  (*EffectProposal*), and caps one Action batch at 128 patch operations
  (*Current implementation*). Oversized proposals are refused, not split
  across Ticks (*Basis, budget, retries*).
- The bridge preserves keyed readability of unreachable records until a
  witnessed or versioned semantic mechanism changes it. Unreachable is not
  permission to reclaim.
- Continuum import dispatch is not wired and returns `NOT_SUPPORTED`
  (`continuum-transport.md`, *Import law*). Participant-history braids are an
  accepted design whose implementation does not yet provide separated
  Hold/Judge/Apply or conflict barriers.

So schema 1's current rope is invisible to the state root, and Edict would have
to parse JSON to follow a child.

## Problem

Jim's rope must be authored in Edict and realized by generic Echo machinery.
That needs a representation whose structure Echo can see, hash, and retain;
whose bytes have one canonical spelling; whose ids both implementations compute
identically; and whose relationship to the file is stated at exactly the
strength its evidence supports.

## Scope

- Representation gate: fact types, codec, identity law, edge types, metrics,
  reachability, text invariants, the resource envelope, and the authored
  `ReplaceRange`.
- File-crossing gate: observation evidence, the accepted host basis, the export
  lifecycle and its declared guarantees, recovery, retained material, path
  classification, and divergence handling.
- The generic Echo and Edict capabilities both gates require, each with an
  owner issue.

## Non-Goals

- Migrating schema 1 buffers. A witnessed migration is a later slice.
- Any change to Echo or Edict in this document; it names their gaps and owners.
- Reintroducing predecessor-head chains to compensate for an unspecified
  retention contract.
- Splitting one atomic `ReplaceRange` into several visible edits to fit a
  batch limit.
- Making the first authored rope wait for every part of distributed braiding.
  The first executable witness stays small and complete.

## Data / State Model

### Facts

Atoms use Echo's canonical codec profile exactly as `echo-edict-canonical`
defines it, with published vectors. "Canonical CBOR" alone is not a precise
interoperability label: RFC 8949 allows more than one deterministic profile.

| Node | Atom fields | Identity class |
| --- | --- | --- |
| `Buffer` | `bufferKey`, `version: U64` | mutable |
| `Head` | `byteLength: U64`, `lineCount: U64`, `sequence: U64` | content |
| `Branch` | `byteLength: U64`, `lineBreaks: U64`, `height: U8` | content |
| `Leaf` | `bytes: Bytes<max=4096>`, `lineBreaks: U64` | content |
| `Import` | `fileCoordinate`, `hostDigest: Bytes<exact=32>`, `observation: Bytes<exact=32>` | content |
| `HostBasis` | `fileCoordinate`, `hostDigest: Bytes<exact=32>`, `evidence: Bytes<exact=32>`, `generation: U64` | content |
| `Export` | `exportIntent: Bytes<exact=32>`, `fileCoordinate`, `logicalDigest: Bytes<exact=32>`, `hostDigest: Bytes<exact=32>`, `observation: Bytes<exact=32>` | content |

`observation`, `evidence`, and `exportIntent` name causal evidence that
already exists when the node is written: an admitted observation's occurrence
identity, or an admitted export intent's identity. None names the commit that
contains the node itself, so no identity is circular.

### Edges

| Edge type | From → to | Meaning |
| --- | --- | --- |
| `jedit.text.buffer` (conceptual; layout pending echo#927) | worldline root → Buffer | attaches each buffer to the committed state |
| `jedit.text.canonicalHead` | Buffer → Head | current head; retargeted by each edit |
| `jedit.text.acceptedHostBasis` | Buffer → HostBasis | the host version Jim currently works against; retargeted by the transitions below |
| `jedit.text.lastExport` | Buffer → Export | what Jim last exported; never the synchronization basis |
| `jedit.text.root` | Head → Branch or Leaf | the head's tree; absent for empty text |
| `jedit.text.anchor` | Head → Import | the import this head's lineage descends from (provenance only) |
| `jedit.text.left`, `jedit.text.right` | Branch → Branch or Leaf | ordered children |

"One edge per source and type" is enforced where Echo enforces it, not only by
Jim's constructor: a mutable source's slot edge id is fixed by its source and
type, and Echo scans a mutable source's outgoing bucket and refuses any alias
of the same type (`IdentityLawViolation`).

### Identity law

Every id is computed under `ContentAddressV1`, the bridge's generic law, never
an application-specific recipe:

- A content node's id commits to its type, the attachment digest of the atom it
  actually stores, and its complete outgoing edge set (each edge's type and
  target), exactly the edges its creating proposal gives it.
- A content node is created with every outgoing edge it will ever have, in one
  proposal, and is immutable afterwards.
- `Buffer` is mutable with a program-chosen id: `BufferId` is derived from
  `bufferKey` under a Jim domain, as in schema 1, and is not a content address.
- An edge from a content node has a content edge id; an edge from a mutable
  node has a slot edge id that stays the same when `ReplaceEdge` retargets it.

A `Head`'s id is therefore computed from its actual `HeadFact` and its actual
outgoing edges: `anchor`, plus `root` when the text is non-empty. The empty
head has no `root` edge and its id says so; nothing extra is hashed and nothing
stored is omitted.

Scope of "equal subtrees have equal ids": equal under `ContentAddressV1`
within one warp instance. Ids from different identity profiles or different
warps are not comparable.

Stated assumption: equal ids mean equal content, because ContentAddressV1
relies on BLAKE3 collision resistance. The authored proposal therefore
merges repeated ids without comparing atoms; a different atom under one id
would need a collision. Echo's identity law makes the same assumption. No test
can fail first here, because a correct program has no reachable failure.

Edict source computes ids from the inputs the bridge uses (edict#260). Both
implementations must match published, independent identity vectors, including
empty and non-empty heads.

### Effect normalization

Repeated text produces repeated content ids. The authored program normalizes
its proposal before emitting it, because the bridge rejects duplicate targets:

- identical target and identical intended content: emit one effect;
- identical target and different intended content: an integrity failure,
  never a silent choice;
- effects in canonical order.

The bridge's generic rejection stays; silent deduplication there would hide
mistakes in the proposal Echo is meant to witness.

### Rope law and text invariants

[Maintenance evidence](0208-rope-maintenance-evidence.md) specifies how to explain structural changes under these invariants.

- Leaves hold at most 4096 bytes, are valid UTF-8, and end on a character
  boundary.
- Branches are binary and AVL-balanced by `height`.
- Line breaks count `\n` only; `lineCount = lineBreaks + 1`.
- All length, line, and height arithmetic is checked; overflow is
  `ArithmeticOverflow`, never wraparound.
- `Head.sequence` is the predecessor head's `sequence + 1`.
  `Buffer.version` increases by one with every admitted change to the Buffer's
  atom or its outgoing edges.
- A replacement whose bytes equal the bytes it replaces is `NoOp` and writes
  nothing.
- Edits path-copy: only nodes on the affected paths, fresh leaves, and the new
  head are new.

The application-owned character-boundary predicate is defined for every bounded
byte input and U64 offset under left-to-right short-circuit evaluation: zero and the byte length are boundaries, offsets
beyond the end are false, and an interior offset is a boundary when its byte
is outside the continuation range 128 through 191. UTF-8 validity is a separate
check; this predicate does not make arbitrary octets valid text. Every byte
lookup is dominated by a strict in-range guard. This refines the boundary
check used by the rope law without moving text semantics into Echo. The
[authored module and conformance witness](../../edict/replace-range-probes/text-boundary/README.md)
exercise that helper separately with finite conformance cases; the complete
rope remains unproved. This predicate does not discharge callers' range
obligations: `boundaryAtOrBefore` still requires an offset at most the byte
length, even though an out-of-range predicate call returns false.

### Coordinates

Byte offsets into the UTF-8 text are the only authoritative coordinates.
UTF-16 offsets matter for interoperability, so schema 2 stores none and treats
them as a derived reading, cached by immutable subtree identity and conversion
version. Cold conversion cost is measured before any decision to store a
witnessed per-node metric.

### Reachability

A worldline holds many buffers, so the Buffer is not the worldline root. Each
Buffer must be reached from the worldline root, in the same proposal that
creates it. The relation is conceptual: its concrete layout is unresolved.
Under `ContentAddressV1` a mutable source has one slot edge per source and
type, so one fixed `jedit.text.buffer` type from the root admits only one
buffer. echo#927 owns the choice between a per-key slot type and a root-owned
index; the index is investigated first, because a derived per-buffer type id
must also satisfy the bridge's admitted schema and type allowlists. The
committed current state is then:
the Buffer, its canonical Head and rope, the Head's Import, the
`acceptedHostBasis` and `lastExport` targets, and declared current metadata,
with no edge from any head to the head it replaced.

The reachability fixture starts at the **actual worldline root**, never at a
conveniently chosen Buffer, and attaches at least two buffers: both stay
reachable and committed, and editing one neither replaces nor disconnects the
other. A one-buffer fixture would pass while missing the problem.

### History, current state, and retained material

| | Owner | What it guarantees |
| --- | --- | --- |
| Causal history | Echo ticks and receipts | what happened, in which causal context, with which outcome |
| Current state | this graph | current representation and current obligations |
| Retained material | named retention contracts | which bytes remain available, acquired before the operation that needs them |

After an edit, superseded nodes leave the reachable graph. Echo keeps them
keyed-readable until a witnessed mechanism changes that; Jim does not depend on
it without a retention contract. Undo and redo are forward operations whose
target derives from a past witnessed state, subject to retained material and
admission.

## Resource Envelope

The v1 operation supports an explicit envelope and refuses atomically outside
it. Each limit is a lawpack constant:

| Limit | Constant | Bounds |
| --- | --- | --- |
| Replacement bytes | `text.maxReplacementBytes` | fresh leaves and the equal-length no-op read |
| Traversed nodes and edges | `text.maxClosureNodes`, `text.maxTreeHeight` | the closure read |
| Decoded and hashed bytes | `text.maxDecodedBytes` | atom decoding and id computation |
| Generated nodes and effects | `text.maxCreatedLeaves`, `text.maxCreatedBranches`, `text.maxEffects` | the proposal |
| Evaluation work and allocation | `text.replaceRangeBudget` | the evaluator meter |

A proposal's construction is three parts, where `h ≤ 1.44 log2(leaves)`:

- **Replacement tree.** `fromBytes` produces K leaves for a non-empty
  replacement and K − 1 internal branches. K is the constructor's actual leaf
  count, not `ceil(replacement / 4096)`: it splits at character boundaries
  near the midpoint, so 8,194 ASCII bytes split into two 4,097-byte halves and
  then into four leaves and three branches, where `ceil(8194 / 4096) = 3`.
- **Boundary and join reconstruction.** Up to two split boundary leaves and
  the branches the splits and joins path-copy, about `O(h)` per boundary and
  per join spine.
- **Publication.** One head with its `root` and `anchor` edges and one Buffer
  update.

Each content node is one node, one atom, and up to two edges. Construction work
and emitted effects differ: normalization can merge equal-content targets, so
fewer effects may be emitted, but the work to build and recognize that content
is still spent and metered. The equal-length no-op check reads the replaced
range, so its reads grow with the replacement, not only with boundary paths and
spines; the replacement bound bounds it.

Under Echo's current 128 patch operations per Action batch, a 1 MiB replacement
(256 fresh leaves and 255 branches) is far outside any envelope. The v1 values
are chosen from a measurement fixture over generated trees, including sizes
just above split thresholds (4,097, 8,193, and 8,194 bytes, not only powers of
two), and recorded with their cost model before the representation gate; raising a cap without that
model is out of scope. Larger edits are a separate operation family (#382).

### Intermediate v1 envelope (#296 decision, 2026-11-18)

The first executable envelope is **tree height at most 14 and at most 4,201
inserted bytes per edit**. It is the only measured option that keeps all 40
retained oracle outcomes and fits all three of Echo's limits on one Action. It
applies to every edit; leaf-local edits get no larger allowance, because the
operation cannot tell them apart before it reads the closure.

| Echo limit | What it counts | Per edit (L fresh leaves, B fresh branches) | Code |
| --- | --- | --- | --- |
| 128 patch operations | one Action batch's derived `WarpOp`s | 2L + 4B + 6 | `ACTION_BATCH_OPERATION_LIMIT_V1`, warp-core `echo_operation.rs:99`, checked at `:6903-6905`; derivation `edict_effects/derive/checks.rs:516-542` |
| 256 writes | resolved write slots, range keys included | 2L + 6B + 9 | footprint law `max_writes`, Echo `authored-operation-effects.md` (Footprint law) |
| 1,024 effects | emitted effect intents | L + 3B + 5 | per-operation effect cap, Echo `GeneratedRules.md` (Buffered compiled mutation intents) |

These formulas assume every fresh node is new; an Ensure that Echo resolves as
already present adds nothing. The worst cases that chose the envelope are
**sampled, not proven**: the normative reconstruction over perfect and
Fibonacci AVL trees at sampled offsets. At height 14 and 4,201 inserted bytes
the sampled worst case is 122 patch operations, 179 writes and 90 effects.

Height conditions:

- The **input** tree's root height must be at most 14. It is checked after
  closure validation, so a malformed height claim stays `MalformedRope`.
- The **output** tree's root height must be at most 14. An accepted edit
  that would raise the height to 15 is refused, so every published tree stays
  inside the envelope for the next edit.
- Construction may hold intermediate trees one level taller, so its path
  stacks are sized for height 15.

Anything outside the envelope, including a published edit that would exceed
128 patch operations or 256 writes, is `ResourceLimitExceeded` with no
partial publication. The schema-2 additions that insert more than 4,201
bytes (`equal-content-new-leaves`, `constructor-8193-bytes`,
`constructor-8194-bytes`) now expect that refusal at the envelope check. The
retained 40 rows are unchanged.

**Input-decode boundary (#462 ruling, 2026-12-04, without counsel; codex
re-reviewed on #462, amended by #482).** The executable operation carries the replacement limit in
its input type: `type Replacement = Bytes<max=4201>` in
`rope/src/Build.edict`. Echo decodes the invocation input before any program
code runs, so a replacement above 4,201 bytes is refused there as
`BoundedRead(Evaluation(InvalidInput))`, with nothing read past the input and
nothing written. That refusal is the envelope's executable boundary, earlier
than the authored check order, like Echo admission.

The oversize refusal therefore has two layers (corrected after codex
re-review, #482):

- **Model layer.** The published fixtures keep the specified outcome,
  `ResourceLimitExceeded` at `envelope`. The specification model, and any
  program that decodes larger inputs, must report it.
- **Executable layer.** The pinned executable returns
  `BoundedRead(Evaluation(InvalidInput))` from input decode, with no authored
  payload: no `jedit.text@2` obstruction code and no deciding check.

Callers of the pinned executable observe the executable layer, and they can
tell it apart from an authored `ResourceLimitExceeded`. The fixture bytes do
not change. The Tick row runner accepts the decode refusal in place of the
model outcome for exactly those rows: a `ResourceLimitExceeded`/`envelope` row
whose replacement exceeds the type's bound, with the store, state root and WAL
recovery checked unchanged.

Consequence: an over-envelope replacement is refused at decode ahead
of every check before `envelope` (Buffer presence and decode, basis, range
order, replacement validity), so a stale basis or non-UTF-8 bytes are not
reported; the precedence order below applies to inputs that decode.
`an_over_envelope_replacement_on_a_stale_basis_refuses_at_input_decode`
runs that case through the Tick.

Rejected: widen the input type so the program decodes larger replacements and
refuses them itself. It needs a lawpack publication and a repin, and it raises
the decoded-input bound, and with it the static bound `U`, of every edit only
to refuse more of them (echo#1123). Taller trees and large files remain open
work (#382). This envelope does not support GiB-scale files.

### Flat cut bound (#296)

`rope/src/Flat.edict` runs a prefix or suffix and every join it needs in one
fold, one transition per round. The nested form (`Rope.edict`'s `cut`, a
join fold inside each cut round) stays for comparison. For an input tree of
height h the flat fold's literal bound is F(h) = 2h + 4(h + 1), which is 88
for h = 14. Every transition is a counted round:

| Transition | Rounds | Counted in |
| --- | --- | --- |
| Descent: one level per round, then one terminal round (leaf cut, empty side or whole node) | at most h | 2h |
| Pop: one frame per round, skipped, finished as a trivial join, or starting a join; then one round that finds no frame and finishes | at most h | 2h |
| Join descent: one spine level per round, then one base round | d + 1 for a join that descends d levels | 4(h + 1) |
| Join rebuild: one spine level per round, then one round that finishes the frame | d + 1 | 4(h + 1) |

Derivation sketch, not a proof. Lemma 1: a join is at most one level taller
than its taller input, because it descends the taller tree's spine to a node
within one level of the shorter tree, and each rebuild level adds at most one
level and rotates when it would add two. Lemma 2: a prefix or suffix of a tree
of height c has height at most c + 1, because it is a chain of joins of
subtrees no taller than c − 1 with a carry, and by Lemma 1 each join's result
is at most one level above the taller of the two. In a cut, the carry before
each join is no taller than the sibling's parent plus one, so a join descends
at most the height difference between its inputs. Those differences
telescope over the path, so the descents of all joins in one cut total at most
about h, and the joins number at most h. That gives at most 2h + 2 for the sum
of (d + 1), well inside 4(h + 1).

`tests/flat-cut.spec.mjs` challenges this, without proving it. It checks, over
perfect, Fibonacci and randomly grown AVL trees up to height 14 at sampled
offsets, that the flat machine (`tests/flat-cut-model.mts`) reproduces
`rope-build.mts`'s prefix and suffix exactly and finishes within F(h). It also
challenges both lemmas. The sampled worst case at h = 14 is 42 rounds. A fold
that ends before its machine finishes returns an incomplete fault, which the
plan refuses as `ResourceLimitExceeded` before anything is published.

The whole operation runs two flat cuts, plus two top-level joins of 2 · 15 + 2
rounds each, and no fold nested inside another construction fold.

Three failures stay distinct, and none accuses valid data of corruption:

| Failure | Meaning |
| --- | --- |
| `ResourceLimitExceeded` | a valid operation exceeds the declared envelope |
| `ClosureInsufficient` | the selector asked for too little closure; a defect in the law |
| `MalformedRope` | the stored rope violates its invariants |

## Runtime / API Contract

The authored `ReplaceRange`, in schema 2 terms:

1. Read the Buffer and its `canonicalHead`; require it equals the invocation
   basis, else `BasisNotCanonical`.
2. Check the request against the envelope, else `ResourceLimitExceeded`.
3. Read the bounded closure the edit touches in one witnessed read (echo#926),
   deduplicating material by node identity while preserving traversal meaning
   by edge path and interval: a leaf shared by both children of one branch is
   two positions.
4. Compute, purely, the new nodes and edges and their `ContentAddressV1` ids.
5. Normalize the proposal; `ensure` each new content node with all its edges,
   including the new head's `root` and `anchor`; retarget `canonicalHead` and
   bump `Buffer.version`. All or nothing.

Generic capabilities the representation gate needs:

| Need | Owner |
| --- | --- |
| Authored effects lowered, admitted, scheduled, and published atomically with receipts and WAL | echo#921 |
| Typed edge reads and a guided bounded closure read | echo#926 |
| Mutable nodes reachable from the worldline root | echo#927 |
| `ContentAddressV1` inputs in Edict source | edict#260 |
| Variant and `Option` types | edict#261 |
| Bounded recursion over depth-bounded variants | edict#262 |
| Checked arithmetic, `min`, `max`, division | edict#263 |
| Function preconditions for subtraction and slice | edict#264 |
| Typed failures in pure functions | edict#265 |
| Byte primitives (`at`, `count`, `isUtf8`) | edict#266 |
| Bounded effect-emitting loops lowered to Target IR | edict#267 |

### Edit schedule version 1: row naming (#432, #473)

Jim sends ReplaceRange a checked edit schedule; the intent reads no tree
(`edict/replace-range/rope/src/Closure.edict` states the full validation
scope). Since #473 the schedule's rows must also be named in order: row 0 is
the Head's and occurrence 0 names it; every later row is first named by an
edge row, in arena order. A schedule with a row no edge row names, or with
rows named out of that order, is refused as `ClosureInsufficient` at
`closure-validation`.

Decision (#473, ruled without counsel; codex re-reviewed on #473, amended by
#484): enforce this
canonical order rather than validate every listed row independently. The
version-1 contract already said every named row is validated (it said
nothing about row order), but the
verification fold reached only rows edges name, so an unreferenced row
escaped. Canonical order closes that with one comparison per edge row and a
count check; a second fold over all rows would add a content-address pass per
row. Both builders (`native/jedit-echo-host/src/rope/edit_schedule.rs`,
`tests/support/replace-range-schema-2/edit-schedule.mts`) already emit this
order, so no schedule they produce changes.

Compatibility (corrected after codex re-review, #484): first-reference row
order is a new acceptance constraint under schedule version 1, not something
version 1 already required. A schedule that version 1 accepted before #473
with the same rows in another order is now refused, and its producer must
canonicalize it (rename rows into first-reference order and remap every row
reference, both each edge row's `node` and each occurrence's `node`) before
resubmitting. The version stays 1 because both shipped
builders already emit that order; a third-party producer that relied on
another order must change.

Measurement (#473, attribution corrected in #484): the static bound rose from
62,392,239 to 62,456,867 steps and from 139,943,636 to 140,247,641 bytes, and
U rose by 1,210,291,657 units to 51,739,957,024. These increases belong to the
combined #473 patch, row-order enforcement together with the 4,096-byte
`bufferKey` limit. The byte-identical rebuild of the #460 sources at the same
Echo and Ambyte pins rules out the dependency pins as the cause, but it cannot
split the increase between the two fixes. The receipt charges recorded with it
are specific to their fixtures, and the static byte bound is not a peak RSS
measurement.

## File-Crossing Contract

This section is the file-crossing gate. None of it is part of the
representation gate.

### What a filesystem observation proves

A digest is a value witness, not a write receipt. Three claims stay distinct:

| Claim | Evidence required |
| --- | --- |
| "These bytes were observed at this path." | A validated observation of those bytes. |
| "This export performed the write." | Evidence attributable to that host operation. |
| "No intervening external update was overwritten." | A concurrency protocol that excludes or conditionally rejects such updates. |

Read-back cannot establish the third claim. If Jim reads B, another editor
writes X, and Jim writes L and reads L back, the read-back is correct and X is
gone; nothing in the final bytes shows X existed.

Export profiles declare which claims they make:

- **Best effort (v1).** Makes the first two claims only. It records an attempt
  and the observed result, and says it cannot exclude an overwritten update.
- **Exclusive.** Also makes the third claim; needs an adapter with a real
  exclusion or compare-and-replace protocol (#377). A caller that requires
  lost-update prevention obstructs with `ExportGuaranteeUnavailable` on an
  adapter that cannot provide it.

Durability is declared separately: a validated read, an atomically published
file, and a crash-durable save (file and containing directory flushed) are
different guarantees, and each export records which it obtained.

Digest comparability: host and logical digests are SHA-256 over raw bytes, and
v1 import and export apply no transformation (no newline or encoding change),
so equality between them is meaningful. A later transformation must declare
its mapping.

### The accepted host basis

`acceptedHostBasis` answers "which host version are we working against?";
`lastExport` answers only "what did Jim last export?". Its transitions:

| Operation | Accepted host basis afterward |
| --- | --- |
| Initial import | the imported host version |
| Hold a new observation | unchanged |
| Adopt external contents H | H |
| Accept observed agreement H = L | H, with no Export fabricated |
| Reconcile B, L, H into local result M | H; M stays locally dirty when M ≠ H |
| Confirm an applicable export of S | the witnessed exported host version S |

Each `HostBasis` names the evidence that made it current and a `generation`
that increases with every transition. The generation orders Jim's own
transitions; it does not make an observation newer. Adopting a delayed older
observation would advance the generation while the accepted external version
went backward, so applicability is a separate rule (requirement 5 under
Observation, holding, and adoption).

### Versions and conditions

| Version | Meaning |
| --- | --- |
| Base B | the accepted host basis |
| Local L | the current rope, including unsaved edits |
| Host H | the file contents in the latest validated observation |

| Condition | Jim's behavior |
| --- | --- |
| H = B, L = B | nothing changed |
| H = B, L ≠ B | local edits only; ordinary export |
| H ≠ B, L = B | external change only; Jim may adopt H as a forward transition |
| H = L, H ≠ B | accept agreement: the basis becomes H, no Export is recorded |
| H ≠ B, L ≠ B, H ≠ L | divergence; preserve both and require an explicit settlement |

### Export lifecycle

- **One unresolved export per file binding.** The binding is the file, not the
  buffer, so two buffers addressing one file share it. The effector serializes
  or fences writes per binding: each intent carries a fencing generation, and
  an effector holding a stale generation does not write.
- **Each export captures** its stable intent identity, the exact head
  exported, the file binding and its authorization, the observations and
  host-attempt evidence that belong to it, and two separate preconditions:
  - `expectedAcceptedBasis`: the identity and generation of the accepted host
    basis B when the export was admitted. It decides whether the outcome still
    applies to Jim's current state.
  - `expectedHostContents`: the host version the write expects to replace,
    enforced as far as the export profile allows. For an ordinary export it is
    B. Only Overwrite sets it to an observed H ≠ B, and then also carries
    `overwriteAuthority`, the authorization bound to H's observation.
- **Outcomes are evidence first.** An outcome advances the accepted host basis
  only if its intent is the binding's current one and its
  `expectedAcceptedBasis` is still accepted. Otherwise it is retained as historical evidence and changes
  no current state. A delayed older outcome never regresses a newer basis.
- **Observation identity.** The intent keeps one identity across retries. Each
  physical read is a new observation with a new identity; retransmitting an
  existing observation reuses its identity.
- **Edits during a save.** A save captures head h₁; the user edits to h₂ while
  the write runs. Completion records the export of h₁ and leaves h₂ canonical.
  h₂ is not synchronized unless its content equals what was exported.

### Recovery

An intent without an outcome is resolved by a new observation, classified:

| Classification | Meaning |
| --- | --- |
| `IntendedContentObserved` | the file now holds the intended bytes |
| `PriorContentObserved` | the file holds the expected prior bytes |
| `DifferentContentObserved` | the file holds something else |

Each classification also records whether the original write's occurrence is
witnessed or **unknown**. Another process may have produced the intended
bytes; Jim may have written and another process restored the prior bytes; a
no-op save makes the two indistinguishable. A recovered postcondition may
settle the pending workflow under a declared policy; it never invents an
`Export` event.

### Observation, holding, and adoption

The filesystem is another authority. Following AIΩN Paper VII ("WARP: Optics,
Holograms, and Worldlines over Shared Causal History"), transport precedes
judgment and a braid is not a merge: Jim holds an observed claim, judges B, L,
and H under its own Edict-authored law, and applies only a witnessed forward
commit. The adapter authors an honest local observation of bytes; it cannot
turn a snapshot into an external editor's witnessed causal history.

1. **Watchers are hints.** Every decision uses a validated observation: the
   file read with a stable result. A read whose result changes during the read
   decides nothing. An unobserved file is `Unknown`.
2. **Hold changes neither the canonical head nor the logical text.** It admits
   the observation as evidence through Continuum import (echo#928); evidence
   and status may change.
3. **Occurrence identity is the adapter's, and honest.** Re-delivering one
   observation returns the retained outcome; distinct observations stay
   distinct; identical bytes from two observations are two pieces of evidence,
   not two distinct external writes, unless the adapter can tell writes apart.
4. **Adoption is a separate admitted forward transition** that creates a head
   anchored to the new `Import` and sets the accepted host basis. Automatic
   adoption is allowed only under a declared policy, and is still witnessed.
5. **Observation ordering and applicability.** This concerns the order of
   Jim's own observations, not external writers' histories:
   - An observation names its file binding and the receiving basis it was
     captured against (the accepted host basis and its generation).
   - Where the adapter can establish the order of its observations, it records
     that order as epoch, sequence, or causal evidence.
   - Historical observations may still enter history as evidence.
   - An observation older than, or unordered with, the current host view
     cannot automatically replace the current host view, the canonical head, or
     a conflict judgment.
   - Adoption and settlement revalidate the receiving basis and the
     observation's applicability at admission. If applicability cannot be
     established, Jim obtains a fresh observation instead.

### Path classification

The adapter classifies observable mechanics first, then a declared policy
decides:

| Observed mechanics | v1 policy |
| --- | --- |
| same object, changed contents | modification |
| path names another ordinary file | modification of the path under the replacement policy; never claimed to continue the prior writer's history |
| path absent | deletion; a divergence-style decision, no implicit save recreates it |
| non-ordinary object (symlink, directory, special file) | refused |
| permissions forbid reading or writing | obstruction naming the permission |
| identity or observation stability unresolved | no decision; observe again |

Atomic-save replacement can give the path a different object identity, and a
final observation cannot tell an editor's atomic save from `git checkout`. The
policy supports ordinary-file replacement without claiming more.

### Divergence

The barrier follows the disputed dependency, not the buffer's origin:

| Operation during divergence | Treatment |
| --- | --- |
| Read or navigate current text | allowed |
| Edit current text on an admissible basis | allowed |
| Hold another host observation | allowed |
| Preserve material or perform an explicit settlement | allowed under its own preconditions |
| Ordinary export assuming host agreement | obstructed |
| Other work requiring an established host basis | obstructed while that dependency is unsatisfied |

Settlements, each an admitted forward operation:

- **Reload:** adopt H. L stays recoverable only if its material was retained
  before the Reload; that retention is acquired first, or Reload refuses.
- **Keep local:** keep editing L; export stays obstructed by the divergence.
- **Overwrite:** an explicit export whose `expectedAcceptedBasis` is B,
  whose `expectedHostContents` is the observed H, and whose
  `overwriteAuthority` is bound to H's observation, recorded as overwriting a
  known third-party change. H is never accepted just to satisfy the
  applicability check. A confirmed Overwrite of S advances the accepted host
  basis from B to S.
- **Reconcile:** build M from B, L, and H and submit it as a forward edit; the
  accepted host basis becomes H. The base may be an observed host version that
  was never a Jim head.

### Retained material

A recorded digest is not retained bytes. Each promise names its material and
acquires it before the operation that needs it (#378, echo#896):

| Material | Needed by | Acquired |
| --- | --- | --- |
| held host version H | Adopt, Reconcile, Overwrite comparison | at Hold |
| accepted base B | Reconcile | when it becomes the accepted host basis |
| displaced local version L | Reload's recoverability promise | before Reload applies |
| frozen bytes of a pending export | write, retry, recovery | at export intent |

Missing material is a precise `MaterialUnavailable` obstruction, never a
corrupt-rope classification. Without B's bytes, Reconcile refuses with
`MergeBaseUnavailable` and the other settlements still work.

Generic capabilities the file-crossing gate needs:

| Need | Owner |
| --- | --- |
| Continuum import dispatch for observations | echo#928 |
| Separate braid construction, judgement, and admission | echo#898 |
| Retention guarantees | echo#896, #378 |
| Exclusive export profile | #377 |

## Lower Modes

Not applicable: this is a storage and crossing representation, not a user
surface.

## Accessibility Posture

Not applicable.

## Localization / Directionality Posture

Text is stored as UTF-8 bytes without normalization. Line breaks count `\n`
only, as in schema 1.

## Agent Inspectability / Explainability Posture

Every relation in the current rope is a typed edge reachable from the
worldline root, so an agent traverses it without decoding application payloads.
Every claim about the file names its evidence class: observation, attempt,
exclusion, or durability.

## Linked Invariants

- Echo two-plane law: structure in the skeleton, not in payload bytes.
- Echo `ContentAddressV1`: one identity law for every authored content node.
- History Over State ch. 21 and 42: a rope head is the workspace coordinate,
  an anchored refinement of it, or the source of a witnessed crossing.
- DL-0158: codec or edge migration is a separately admitted operation.
- AIΩN Paper VII, as an architectural foundation, not as evidence that
  anything here is implemented: §3.3 (commitment, folding, and revelation are
  separate), §4.2 and §4.3 (braid plurality, transport before import), §6.2
  (the authored hot-text optic's `ropeRangeClosure` slice and single head
  retarget), §8 (app-authored optics and export semantics as open seams).

## Design Alternatives Considered

- **Child ids inside atoms (schema 1 shape).** Rejected: children fall outside
  the state root, and the shape breaks Echo's two-plane law.
- **Edges plus duplicated child ids in atoms.** Rejected: two sources of truth
  for one relation.
- **Keep JSON atoms.** Rejected: forces Edict source to parse JSON and admits
  several spellings.
- **Keep Blob slices.** Rejected: an indirection and a slice read per leaf;
  content-addressed leaves already deduplicate.
- **An application-specific id recipe.** Rejected: Echo recomputes ids under
  `ContentAddressV1` and refuses any other; two recipes would disagree.
- **Link each head to its basis head.** Rejected: every version would stay
  reachable, and it duplicates the history Echo's ticks already own.
- **Use `lastExport` as the synchronization basis.** Rejected: adoption and
  observed agreement change the basis without any export, so a later save would
  rediscover an already-accepted change as divergence.
- **Infer a write from the current digest.** Rejected: equal final bytes cannot
  establish which operation happened.
- **Store UTF-16 metrics now.** Deferred: derived readings first, measured.

## Decision

Approve schema 2's direction with the corrections above. Freeze the schema
only when the representation gate passes; accept the file crossing only when
its own gate passes.

## Implementation Slices

Representation gate:

1. Publish `jedit.text.schema@2` (machine-readable) with codec vectors and
   `ContentAddressV1` identity vectors, including empty and non-empty heads.
2. A deliberately simple Edict reference `ReplaceRange` (semantic target).
3. The persistent rope (persistence target), with effect normalization and
   the three failure classes.
4. The resource-envelope measurement fixture and its recorded v1 values.
5. The schema 2 oracle: reference and persistent rope agree on text semantics
   within their shared supported domain; each implementation's resource
   behavior is validated against its own declared profile, so a disagreement
   between resource limits is never reported as an editing disagreement.
   Representation invariants and admission/effect behavior are validated
   separately. Stored-buffer size and the complete encoded invocation size are
   separate limits. The [40-case obligation register](#replacerange-acceptance-across-representations)
   is part of this slice; #296 tracks its counterpart decisions, executable
   fixtures, and acceptance-wording reconciliation.
6. Cutover, then deletion of the native schema 1 law.

File-crossing gate:

7. Observation evidence and the accepted host basis.
8. The best-effort export lifecycle with fencing, recovery classification, and
   retained material.
9. Divergence settlements.

## ReplaceRange acceptance across representations

This section owns the reconciliation between #296 and the approved schema-2
representation. It does not freeze schema 2, change the retained schema-1
oracle, or certify any execution. #296 proves the authored operation; final
`Jim.edict` observer cutover, deletion of the transitional host, and the
file-crossing gate remain later work. The full representation gate above is
broader than that operation proof.

The retained [schema-1 oracle](../../contracts/jedit/lawpacks/replace-range-v1/replace-range-v1.oracle.json)
has 40 cases: six committable and 34 obstructed. Its concrete node ids, JSON
atoms, patches, footprints, Rewrite/Diff facts, and stored UTF-16 metrics are
schema-1 expectations. They remain frozen evidence for that representation;
they are not executable input and must not be rewritten to match a new
implementation. Schema 2 cannot satisfy those physical expectations literally.

A schema-2 conformance result therefore needs two independent comparisons:

1. Preserve each retained case's invocation intent, valid text outcome or
   fault condition, and absence of mutation on obstruction. Define the
   schema-2 fixture explicitly; do not feed schema-1 JSON facts into the new
   operation or use the native planner to compute its expected behavior.
2. Validate the schema-2 consequence against separately specified physical
   expectations: canonical facts and typed edges, ContentAddressV1 identity,
   reachability, path-copy sharing, exact observed footprint, normalized
   effects, checked counters, atomic admission, and receipt/WAL/restart
   evidence. Agreement on text or a generic refusal is insufficient.

This register binds the persistent-rope target. The simple Reference target
supplies differential text/outcome evidence only in its shared supported
semantic domain; it cannot discharge branch, leaf, or sharing obligations for
the persistent target. A Reference-only pass never closes a persistent row.

The mapping below is an obligation register, not a result table. Its 27 `carry`
and 13 `counterpart` rows were all **unproved** when the register was written;
the Tick evidence below records what now matches, and the rejecting boundary of
obstructed rows stays open until #460. `carry` means the fault or operation has a direct
schema-2 obligation; it does not assert the fixture or runner exists.
`counterpart` means the old representation-specific fixture cannot be copied
literally and its replacement still needs an explicit decision and independent
expected result. Such a row cannot be dropped, called inapplicable, or counted
passing merely because the old field no longer exists.

| Retained case id | Mapping | Required schema-2 obligation |
| --- | --- | --- |
| empty-unicode-insert | carry | Empty root to Unicode text; head/root edges and line metrics |
| middle-ascii-insert | carry | Exact insertion position; unaffected subtrees retain identity |
| whole-buffer-delete | carry | Empty text, absent root edge, correct head metrics and counters |
| unicode-replacement | carry | Exact UTF-8 replacement and unaffected content/sharing |
| cross-leaf-rebalance | carry | Cross-leaf edit, AVL invariants, path-copy sharing |
| replacement-larger-than-leaf | carry | Character-aligned leaf partition and branch metrics within a measured envelope |
| reversed-range | carry | Range-order obstruction; no graph mutation |
| out-of-bounds-range | carry | Out-of-bounds obstruction; no graph mutation |
| start-inside-codepoint | carry | Reject a start offset inside a code point |
| end-inside-codepoint | carry | Reject an end offset inside a code point |
| empty-range-inside-codepoint | carry | Reject even an empty range inside a code point |
| empty-no-op | carry | NoOp; no graph mutation or successful edit receipt |
| identical-no-op | carry | Byte-identical replacement is NoOp, not an edit |
| stale-basis | carry | Canonical-head comparison rejects a stale basis atomically |
| foreign-basis | carry | Reject a basis id unequal to the named Buffer's canonical target; use a distinct-id foreign fixture |
| head-sequence-overflow | carry | Checked head sequence; no partial effects on overflow |
| buffer-version-overflow | carry | Checked buffer version; no partial effects on overflow |
| missing-buffer | carry | Missing required Buffer fact is a typed obstruction |
| malformed-buffer | counterpart | Malformed canonical atom/type fixture, replacing JSON parse failure |
| bad-blob-content-hash | counterpart | Corrupt content identity on a schema-2 content node; no Blob type exists |
| branch-extent-mismatch-at-zero | carry | Validate branch/children extent before a zero-offset edit |
| branch-extent-mismatch-at-exact-end | carry | Validate branch/children extent at the end boundary |
| branch-extent-mismatch-at-internal-boundary | carry | Validate branch/children extent at a child boundary |
| branch-truncated-no-op-mask | carry | Malformed materialization must not be hidden by NoOp |
| cyclic-right-endpoint | counterpart | Cyclic structural edges: define admission-versus-read rejection and prove non-acceptance |
| empty-root-nonzero-length-no-op-mask | carry | Missing root with nonzero head length cannot become NoOp |
| empty-root-nonzero-length-zero-insert | carry | Reject inconsistent empty-root metrics before insertion |
| leaf-ends-inside-codepoint-at-exact-end | counterpart | Invalid UTF-8 leaf bytes replacing a partial Blob slice; specify fault precedence |
| leaf-exceeds-blob-at-zero | counterpart | Define equivalent malformed-leaf extent coverage without Blob ranges |
| leaf-exceeds-blob-at-exact-end | counterpart | Preserve exact-end validation coverage without Blob ranges |
| leaf-exceeds-blob-at-internal-boundary | counterpart | Preserve internal-boundary validation coverage without Blob ranges |
| coordinate-above-graphql-int | carry | Preserve U64 coordinates and reject inconsistent head/root metrics without narrowing |
| leaf-range-start-overflow | counterpart | Blob offset addition is removed; specify the surviving arithmetic obligation |
| leaf-range-end-overflow | counterpart | Blob range-end addition is removed; specify the surviving arithmetic obligation |
| rope-node-end-overflow | carry | Checked traversal position plus subtree extent |
| leaf-extent-u64-max-at-zero | counterpart | Bounded inline leaves cannot carry that Blob extent; specify malformed-extent rejection coverage |
| rope-utf16-length-overflow | counterpart | Reject the obsolete stored field at closure validation and check arithmetic on the derived reading (#405) |
| rope-line-break-count-overflow | carry | Checked aggregate line-break count |
| branch-height-u32-max-at-zero | counterpart | Height is bounded U8, not U32; specify malformed height/codec and child consistency checks |
| head-line-count-overflow | counterpart | Checked line-break count plus one; unreachable on a consistent rope (decision below, #453) |

Content-identical Heads may be shared by two Buffers under ContentAddressV1.
The foreign-basis fixture must therefore use a different head id; sharing the
same canonical node is not itself a basis fault. Add a positive shared-Head
case to prevent accidental buffer-ownership constraints on content identity.

For every obstructed row, including `carry`, the executable oracle must name
the retained `semanticCode`, its schema-2 typed outcome, and the rejecting
boundary. NoOp remains an obstruction rather than a successful edit. An
invocation precondition refusal is not automatically a typed semantic outcome.
The same requirement applies when several checks could reject the fixture;
the oracle must specify their observable precedence.

#296 owns the counterpart decisions under slice 5. Record each decision here
and in its executable fixture/expected result, and review them in that change.
If a `carry` fixture proves representation-specific, reclassify it explicitly
with a reason; never count it passing by relabelling it. Moving an obligation
to another surface, such as a UTF-16 derived reading, requires a reviewed
record of that surface and its evidence; the row remains a gap until that
obligation is discharged.

An impossible malformed state under normal schema-2 admission still needs a
negative admission witness and a stated boundary. Rejecting the fixture before
execution is not evidence that the authored operation produced the old typed
obstruction. Where identity, codec, structure, and arithmetic checks overlap,
the counterpart must specify which boundary rejects first; a different generic
failure does not silently satisfy the original case.

For every row when it becomes executable, retain the schema-2 fixture, independent expected
result, exact compiler package/verification identities, selected runtime, and
execution evidence. Record resource-domain membership separately: outside the
measured envelope or lacking a counterpart is a gap, never a pass. A resource
refusal does not satisfy an expected edit or semantic obstruction. The mapping
must cover all 40 ids exactly once before the full-operation gate can close;
new schema-2-specific cases supplement it rather than replacing retained cases.

#296 must not be closed by reinterpreting “all retained oracle cases agree” as
text-only agreement. Its acceptance wording and the executable schema-2 oracle
must adopt this representation-specific comparison explicitly, with the
counterpart decisions reviewed before any affected row can pass. Until then,
full oracle acceptance remains unresolved, even if individual source helpers
compile or some graph edits succeed.

### Echo carries no text intrinsic

The obligation that Echo production has no ReplaceRange, rope,
split/join/balance, Buffer or TextWindow branch or intrinsic is checked, by
name only, in jedit CI by `scripts/ci/echo-no-text-intrinsic.mjs` (job `echo / no text
intrinsic`). It reads every Echo commit that a jedit `Cargo.lock` or the
replace-range toolchain lock pins, so a repin cannot skip it. In Rust, a name
in a comment or a `#[cfg(test)]` item is not production code, but a name in a
string literal is, because an intrinsic is named by a string. JavaScript and
TypeScript package sources are scanned whole, comments included, so no lexing
gap can hide code from the scan. "Production sources"
means every Rust file outside a crate root's own `tests/`, `benches/` or
`examples/` target directory (so `build.rs`, nested crates, `xtask/` and module
folders under `src` count), and `packages/*/src/**` minus test paths
(`__tests__/`, `*.spec|test.*` and the like). Harness crates nested under
Echo's top-level `tests/` are test tooling and excluded; a target-directory
file that production code names in `#[path]` or `include!` is scanned. Any other Rust file is
skipped only when its parent module declares it and every declaration is
`#[cfg(test)]` or sits in a test-only parent, and no `#[path]` or `include!`
names it; a file loaded by an ungated `mod` is scanned (#455). The check is
lexical: it shows the names are absent from the scanned sources, not that no
code computes rope structure under another name. It complements, and does not replace, the package
evidence that the edit runs as an authored package.

### Executable fixtures and counterpart decisions

[#389](https://github.com/flyingrobots/jedit/issues/389) publishes the register as
data: [`replace-range-schema-2.fixtures.json`](../../contracts/jedit/acceptance/replace-range-schema-2/replace-range-schema-2.fixtures.json),
designed in [DL-0163](0163-schema-2-rope-fixtures.md). Every row is
`unexecuted`; the count of passing rows stays 0/40. All 40 retained
invocations keep their exact start, end and replacement bytes; Buffer and head
ids are schema-2 ids. No `carry` row is reclassified. Three carry rows
(`middle-ascii-insert`, `unicode-replacement`, `cross-leaf-rebalance`) store
the same text as a different leaf shape, so that an untouched subtree exists
whose identity the edit must keep. Three carry rows
(`branch-extent-mismatch-*`) keep their obligation but change outcome category:
schema 1 called the inconsistent branch a malformed fact, while schema 2 decodes
it and rejects the broken rope invariant as MalformedRope. Each such departure
carries a written decision in the artifact.

A row's recorded `readSet` is a lower bound on the observed footprint, not
an exact match (#296 ruling, 2026-11-17). One closure read has to over-read
the join spines, because how deep a join descends depends on the height of a
prefix or suffix built below it. The observed reads must include every
recorded node and edge range. They must also stay within the closure
envelope: at most the Buffer plus `text.maxClosureNodes` nodes, at a closure
depth of at most `text.maxTreeHeight` plus the Head. Exact equality would
fail a correct program, and an unbounded superset would hide over-reading.

Obstructed rows whose input decodes are decided by the first failing check
in this order: Buffer
presence, Buffer decode, basis, range order, replacement validity, envelope,
Head decode, range bounds against the Head's claimed length, closure
validation, character boundaries, no-op, counters. Closure validation covers
every node the operation resolves, including nodes read by the reconstruction
or the no-op comparison, and completes before any endpoint is classified. Echo
admission is a separate boundary.

| Counterpart | Schema-2 fixture | Outcome at check |
| --- | --- | --- |
| malformed-buffer | Buffer atom with well-typed fields in non-canonical order | FactMalformed at buffer decode |
| bad-blob-content-hash | Root leaf stored under an id that is not its address; Echo refuses it (IdentityLawViolation) | ContentIdentityMismatch at closure validation |
| cyclic-right-endpoint | Branch whose right edge targets itself; no admitted id can do that (IdentityLawViolation) | ContentIdentityMismatch at closure validation; identity precedes structure |
| leaf-ends-inside-codepoint-at-exact-end | Leaf holding the lone byte 0xC3 | MalformedRope at closure validation, before the boundary check |
| leaf-exceeds-blob-at-zero | Head claims 4 bytes over a 3-byte leaf; edit at 0 | MalformedRope at closure validation |
| leaf-exceeds-blob-at-exact-end | Same state; edit at the claimed end, which passes the bounds check | MalformedRope at closure validation |
| leaf-exceeds-blob-at-internal-boundary | Root claims 4,097 bytes over 4,095 + 1; edit at 4,096 | MalformedRope at closure validation |
| leaf-range-start-overflow | Child extent sum overflows below the root, on the descent path | ArithmeticOverflow at closure validation |
| leaf-range-end-overflow | Child extent sum overflows at the root, with the huge claim as right operand | ArithmeticOverflow at closure validation |
| leaf-extent-u64-max-at-zero | Head claims U64::MAX bytes over a 1-byte leaf | MalformedRope at closure validation |
| rope-utf16-length-overflow | Leaf atom that still carries `utf16Length` | FactMalformed at closure validation |
| branch-height-u32-max-at-zero | Branch claims height 255 (a valid U8) over two leaves | MalformedRope at closure validation |

Moved and removed representations:

- **UTF-16.** [The derived reading for #405](0405-derived-utf16.md) covers
  seven retained obligations. Each row points to its `derived UTF-16: <id>`
  witness in the [schema-2 fixture suite](../../tests/replace-range-schema-2-fixtures.spec.mjs).
  For `empty-unicode-insert`, `middle-ascii-insert`, `whole-buffer-delete`,
  `unicode-replacement`, `cross-leaf-rebalance` and `replacement-larger-than-leaf`,
  the witness derives the length from the resulting rope and compares it with
  the frozen oracle's `utf16Length`. For `rope-utf16-length-overflow`, it
  checks addition at the U64 limit and requires `arithmetic-overflow` one
  unit beyond it. The separate `FactMalformed` case above checks the obsolete
  stored field. These fixtures establish no production cache or runtime proof.
- **Rewrite and Diff.** [DL-0406](0406-rewrite-diff.md) restores both facts
  as schema-2 expectations for the six committable cases above. The
  [edit evidence witnesses](../../tests/support/replace-range-schema-2/edit-fact-tests.mjs)
  check that the judge requires both observations even when text and effects
  match. They also check each field against the retained invocation and
  schema-2 head identities.
- **Blob.** Blob slices and offsets no longer exist. Their extent and arithmetic
  coverage moves to ancestor extent claims and checked child sums, as above.
- **Height.** The U32 height becomes a U8 codec bound. The child-consistency
  half is the row above; the codec half is the addition `branch-height-exceeds-u8`.
- **NoOp masks.** The two retained no-op-mask rows cannot reach NoOp in schema 2
  (their lengths differ). Their precedence obligation moves to the additions
  `malformed-closure-masks-no-op` and `empty-root-masks-no-op`, which declare
  `no-op` as a verified competing check.
The artifact also carries schema-2 additions: the positive shared Head, equal
leaves, constructor leaf counts, invalid replacement bytes, malformed edges, and two
malformed closures that would otherwise be NoOp, which pin closure validation
before the no-op check, overflow of the edit's own new head, and lawfully
addressed nodes carrying an unexpected edge type (`ContentIdentityMismatch`
under schedule v1, #461).

The remaining operation gates are unchanged: exact public Core/Target/package,
manifest and codecs with separate verification; generic Echo consumption with
no application-specific dispatch; a runtime path sharing no native planner;
negative gates for handwritten packages, caller graph patches, MutationPlan,
native callbacks, fake transports and fallback; basis/budget/footprint/Tick,
WAL, receipt, reading and recovery evidence; and test scaffolding unreachable
from the final production composition.

### Row discharge through the Tick (candidate pins)

`native/jedit-echo-host/tests/replace_range_rows.rs` runs all 40 retained
rows as authored-effect Actions through `tick_once` on a filesystem-WAL host,
with the compiler-produced package and Jim's edit schedule. The pins are
listed below.

A committed row passes only when the receipt commits at the history tip;
the canonical head is the expected Head; the Buffer version is bumped;
every expected node exists with its type, atom and edges; the store
difference from the basis is exactly the expected write set; reachability
from the Buffer is the expected set and keeps the shared subtrees; the
read-back text matches; and a fresh host on the same WAL recovers the same
state, which an idle Tick leaves alone. An obstructed row passes only when
the receipt is an evaluation refusal whose authored reason kind is the
row's typed outcome, the store is the basis node for node and edge for
edge, the state root has not moved, and a restarted host agrees.

Pins: Echo main `2801f9d9`, Ambyte `bdf320bb`, and the package
`tests/fixtures/replace-range-candidate/executable-operation-package.cbor`
(sha256 `b8315f0c…`), the same pins as #438. Since #460 the pins are Echo
main `0c25cd73`, Ambyte `4805882c` and package sha256 `5f6e137c…`; since
#473, Echo main `6c02bc5e`, Ambyte `1f46a521` and package sha256 `5d1bacbd…`;
since #475, Echo main `d1701c13` with the same Ambyte and package.

Result: all 40 rows match the current checks (6 committed, 34 obstructed),
and the test's gap register is empty. Matching these checks does not
discharge a row's rejecting boundary; see the boundary ruling below.

- `malformed-buffer` now gives `FactMalformed`. Before echo#1286 and the
  256 MiB package declaration it was reported as
  `BoundedRead(Evaluation(StepBudgetExceeded))` (#452).
- `missing-buffer` matched once the host configuration was corrected: the
  effect host policy named an absent-node type
  (`jim.replace-range.absent`) that the footprint law does not permit, so
  Echo refused the absent Buffer read with `Read(FootprintLawViolation)`.
  The host now types an absent node as the Buffer, the only node the
  program reads by id (#451).

#### Counterpart decision: `head-line-count-overflow` (#453)

Decided without counsel; codex re-review queued. The row moves from `carry`
to `counterpart`. The original expectation was "`ArithmeticOverflow` at
`counters`" for the obligation "Checked line-break count plus one".

- That obligation is unreachable on a consistent schema-2 rope: a root with
  `u64::MAX` line breaks would need that many newline bytes.
- The retained fixture is kept. Its Branch claims `u64::MAX` line breaks
  over two leaves with none. The shape check (`Plan.edict`, `!shape`) decides
  it as `MalformedRope` at `closure-validation`. The specification model now
  applies the same precedence: a root whose line breaks plus one leave U64
  cannot match the Head's stored line count, so the Head is malformed. No
  later check fails, so the row records no competing check.
- The overflow is discharged by direct tests of the checked
  `lineBreaks + 1` at `u64::MAX`, where the new root holds exactly
  `u64::MAX` line breaks: in the authored source through Echo's Tick
  (`the_head_line_count_counter_overflows_at_u64_max`, on the
  `new-head-line-count-overflow` fixture) and in the specification model's
  counters check (`replace-range-model.mts`, tested in
  `tests/replace-range-schema-2-builder.spec.mjs`). Both require
  `ArithmeticOverflow` at `counters`. The rope reader (`rope-reader.mts`)
  performs no head line-count addition; it rejects the retained fixture's
  Branch as `MalformedRope` at `closure-validation`.
- The direct test reaches the counter only through an inconsistent subtree
  the edit never visits: its sibling claims `u64::MAX - 1` line breaks over
  leaves with none, and closure validation checks only the nodes on the
  edit's path. A consistent rope cannot reach it.
- The model now compares the exact `lineBreaks + 1` with the stored line
  count instead of a checked addition. The comparison can't overflow
  (BigInt), so only the shape check guards that path, as in `Plan.edict`.

#### Rejecting-boundary evidence (#454)

Decided without counsel; codex re-review queued.

The refusal receipt carries the reason kind with an empty payload (`0xa0`).
Its failed observation carries only a digest of the read footprint. A frame
with the Tick's own aperture, range edge types, budget and limits shows what
that footprint can say: the program reads only the Buffer and, past the
early checks, the basis Head. The rope comes in the input, so the read set
is the same for every check after `range-bounds`.

Two designs were weighed:

- (a) The operation names its deciding check in the obstruction payload.
  This is observable in the production receipt, but it changes the
  `jedit.text` outcome types and the authored source, so it needs a new
  lawpack publication and a rebuilt, re-pinned package.
- (b) Read-set evidence. A frame export can show only one boundary: whether
  evaluation stopped before it read the Head.

Ruling: adopt (b) now, as conformance evidence for that one boundary, and
route (a) as the change that names every check. The row runner
(`every_obstructed_row_stops_at_its_boundary_stage`) runs each obstructed
row in that frame. It requires that the frame refuses with the row's typed
outcome, that the program reads no node outside the row's recorded read
set, and that the Head is read exactly when the deciding check comes after
`head-decode`. The calibration test turns a row red when its deciding check
is moved to the other side of the Head. Checks that share a stage, such as
`closure-validation`, `character-boundary`, `no-op` and `counters`, stay
unnamed until (a) lands (#460).

The negative gates are in `tests/replace_range_negative.rs`: altered or
re-encoded packages are refused at package admission; an invocation
carrying a patch and an input carrying caller effects commit nothing; with
no package installed the same invocation commits nothing (no fallback); and
the authored-path sources name no `MutationPlan`, transitional planner,
native rule or fake transport. The Echo no-text-intrinsic gate is the CI job
`echo / no text intrinsic`.

#### Structural-edge additions under schedule v1 (#461)

Decided without counsel; codex re-review queued.

Five additions store a lawfully addressed node whose outgoing edge set is not
the rope shape: `branch-missing-right-edge`, `branch-duplicate-left-edge`,
`branch-wrong-type-edge`, `branch-extra-edge-type` and `leaf-with-edge`.
Each id is the content address over the node's complete edge set, so Echo
admits it. The fixtures expected `MalformedRope`; the program refuses with
`ContentIdentityMismatch`. Both are at `closure-validation`.

The fixture model checked the complete stored edge set, then identity over
it. That reader no longer exists. Since #432 the program reads no tree: the
version-1 schedule states each row, a branch as one left and one right child
id (the zero id where the builder found not exactly one) and a leaf as none,
and `Closure.edict` authenticates the row over that statement. A node whose
stored edges differ cannot be stated truthfully, so its statement fails
identity. "Identity precedes structure" (`cyclic-right-endpoint`) then
decides it before any shape check.

Ruling: the program is right for schedule v1, and the fixtures and the
specification model change. The model computes identity over the stated
edge set before it checks edge counts; the five rows expect
`ContentIdentityMismatch` at `closure-validation` and cite this decision.
The obligation still holds: a non-rope edge set is refused at closure
validation and writes nothing. That rests on Echo admission, which hashes
the complete edge set. The program sees only the statement, so a node whose
id covered only one left and one right edge, with an extra edge stored
beside them, would pass it; admission makes that node unreachable, and the
specification model would refuse it as `MalformedRope`.

Rejected: carry each row's complete outgoing edge set in the schedule so the
program can report `MalformedRope`. It changes the schedule format, the
lawpack and the package pin, and adds input bytes and hashing to every edit,
to rename a refusal that Echo admission and the schedule builder already
make unreachable for ropes Jim writes.

The row runner now also runs every addition through the Tick
(`every_addition_discharges_through_tick_once`). Three over-envelope rows
refuse at input decode instead of at `envelope`; under the #462 ruling (see
*Input-decode boundary*) that is their executable boundary, and all 27
additions discharge with an empty gap register.

#### The deciding check in the refusal payload (#460)

Decided without counsel; codex re-review queued.

Every `jedit.text@2` obstruction carries one payload type,
`jedit.text@2.Decided = Record<check: Bytes<max=24>>`. `check` holds the
ASCII name of the deciding check, in the precedence order above
(`buffer-presence` through `counters`), exactly as a row's `decidingCheck`
spells it. For example, a refusal at the counters check is
`text.ArithmeticOverflow({ check: b"counters" })`, encoded as
`{"check": h'636f756e74657273'}`. `Plan.edict` returns the check with its
code, so every `else if` arm names its check once, and `ReplaceRange.edict`
passes it through.

- It replaces `Detail = String<max=256>`. No refusal ever carried a string:
  every refusal encodes the empty record `0xa0`, and no tool checks a payload
  against its declared schema.
- A name, not a number: the receipt reads without a table, and a reordered
  precedence can't silently renumber old receipts.
- Coordinates and authority classes are unchanged. Only the payload schema
  changes, which is a new `jedit.text@2` publication, a new lawpack digest
  and a rebuilt, re-pinned package.

Dependencies:

- Ambyte refuses payloads in failure-mapping arms. `text.FactMissing`,
  `text.FactMalformed` and `text.ResourceLimitExceeded` are raised from
  arms, so the single schema needs amblicit#448. That issue also asks the
  compiler to check every payload against `payloadSchema`.
- Echo's provider lowerer refused any arm with a payload, so Echo did change:
  echo#1312 lowers, prices and runs arm payloads. Terminal `require ... else`
  payloads needed only echo#1307's pricing.
- The rebuild changes the package digest, so the warpspace `prove` pins
  follow (jim#11).

Which check each refusal names follows the precedence: the Buffer read's
`missing` arm is `buffer-presence` and its other arms and the decode are
`buffer-decode`; the canonicalHead read and the basis comparison are
`basis`; the anchor read, the schedule version, a malformed Head and every
fault found loading the stated closure are `closure-validation`. After
loading, a construction, no-op or proposal fault is `envelope` when the fold
ran out of rounds or capacity, `counters` on an overflow, and
`closure-validation` otherwise.

The test is `every_obstructed_row_names_its_deciding_check` in
`tests/replace_range_rows.rs`. It requires each obstructed row's payload to
be the encoded `{ check }` of its `decidingCheck`. Before the change it
failed on all 47 obstructed rows, each with the empty payload `0xa0`. The
three over-envelope rows refused at input decode (see *Input-decode
boundary*) run no program, so they carry no payload; the test skips them
with the same predicate the row runner uses (ruled without counsel; codex
re-review queued). The other 47 of the 50 obstructed rows pass. The plan's `{ code, check }` record
adds 52 units to each committed edit's runtime charge.

## Tests To Write First

Representation gate:

| Fixture | Required result |
| --- | --- |
| Shared Head across two Buffers | Shared identity remains valid; a distinct non-canonical basis is refused |
| Invalid UTF-8 replacement bytes | Typed outcome and rejection boundary match the declared oracle |
| Missing, duplicate or wrong-type structural edges | Declared typed rejection, no partial effects; intentional subtree aliasing remains valid |
| Replacement beyond the measured envelope | ResourceLimitExceeded at its declared boundary; not counted as an oracle edit pass |
| Codec vectors for every fact type | canonical bytes; non-canonical encodings rejected |
| Empty and non-empty Head identity vectors | authored source and bridge compute identical ids from the actual stored fact and edges |
| Identity | equal subtrees have equal ids within one warp; any atom or child change changes the id |
| Two equal-content leaves | the proposal has no duplicate targets; both text positions still exist |
| `aa` as one shared leaf, edit the second `a` | the edit addresses the second position |
| Exhaust a closure or effect budget, or fail the final effect | correctly classified outcome; no partial application |
| Traverse from the actual worldline root with two buffers attached | both reachable and committed; editing one leaves the other attached; no historical-head chain |
| Replacements of 4,097, 8,193, and 8,194 bytes | leaf and branch counts match the constructor, not `ceil(n / 4096)` |
| Restart after edits | recovered state equals the pre-restart state |

File-crossing gate:

| Fixture | Required result |
| --- | --- |
| Read B → external write X → Jim writes L → read L | no claim that interference was detected or prevented |
| Crash with final bytes equal to the intended or the prior bytes | recovery preserves uncertainty about the original write |
| Adopt an external version after an earlier export | the next save uses the newly accepted basis |
| B ≠ H; authorize Overwrite against H; export S | the accepted basis advances to S; the next ordinary save does not rediscover the settled divergence |
| Two observations captured against the same B, delivered in reverse order | the older one cannot be adopted over the newer; adoption revalidates applicability or asks for a fresh observation |
| H = L ≠ B | agreement accepted; no Export fabricated |
| Reconcile to M, then save | the accepted basis is H; the same divergence is not rediscovered |
| An older export outcome arrives after a newer one | evidence retained; current basis not regressed |
| An earlier effector resumes late | fencing prevents stale publication |
| Edit while an earlier head is being saved | the newer canonical head is preserved |
| Release or fail to acquire required material | a precise availability obstruction |
| Each path classification | the declared policy, never an invented history |

## Acceptance Criteria

- Representation gate: slices 1–6 green, with identity vectors matched by both
  implementations and the envelope recorded with its cost model. Slice 5 must
  also discharge every row of the 40-case obligation register, including its
  reviewed counterpart decisions and representation-specific evidence.
- File-crossing gate: slices 7–9 green, with every claim recorded at the
  strength its evidence supports.
- Every needed generic capability has an owner issue (listed above and in the
  draft README), or the first witness stops needing it. This stays a gate
  criterion until the mapping is complete.

## Validation Plan

Codec and identity vectors in this repository; reachability, atomicity,
receipts, WAL, and restart through the Echo bridge (echo#921) once it exists.
The file-crossing gate validates against a deterministic hostile-schedule
adapter (#380).

## Playback / Witness

None yet.

## Risks

- **State-root cost.** Echo recomputes the root by walking the reachable graph
  on every commit, so an edit costs in proportion to the current rope. An
  incremental root is Echo's open decision (echo#845).
- **Unreclaimed nodes.** Superseded nodes stay keyed-readable; reclaiming them
  is Echo's retention policy.
- **Envelope.** Under the current batch cap the supported replacement size may
  be small; the measurement decides it, and #382 covers larger edits.

## Follow-On Debt

- The [Rewrite and Diff fixtures](0406-rewrite-diff.md) specify the six
  retained edits. Execution evidence remains open under #296.
- The [UTF-16 fixtures](0405-derived-utf16.md) cover the retained length and
  overflow cases. The production reading and its cache remain open.
- Ideas: settlement offers that carry their prerequisites (#379), inspectable
  edit costs (#381).

## Retrospective

The acceptance reconciliation now enumerates all 40 retained cases without
changing the frozen oracle. It exposes representation-specific counterpart
choices instead of treating text equality, absent fields, or early admission
refusals as full conformance. This is a design refinement only: counterparts,
executable fixtures, and complete authored-rope evidence remain unfinished.

The recovered boundary-helper slice has a public compiler/runtime conformance
witness and authenticated transitive module pins. Its historical evidence is
kept at exact identities; the compiler-inventory handoff now rejects missing or
conflicting checkout provenance. Independent review found that handoff bug and
prompted clearer evidence scope. This is a completed helper slice only: neither
the representation gate nor the file-crossing gate has passed, and the full
cycle remains open under #296.
