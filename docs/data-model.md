# Jim data model

## Workspace projections

The interactive workspace holds the visible editor projection in
[EditorState](../src/app/workspace/editor/model.ts). Rendering and Graft can
read that projection. The workspace sends operations to its Echo text
session and uses the response to reconcile the view. Its file writes and
its committed text history have distinct lifetimes. See the
[workspace host boundary](jim-component-ownership.md#workspace-and-browser-sessions)
for the terminal and browser adapters.

## Current boundary

The following model describes a direct-file session.

The [terminal](../src/adapters/jim-terminal.ts) imports one short UTF-8
file. The resolved path identifies the recovery directory under the working directory. With npm this is the
package root. The original bytes seed the graph. The terminal neither
edits that file nor holds an independent writable buffer.

The [adapter](../src/adapters/jim-host-process.ts) launches the package's
native binary with `--jim`. It sends the initial text or a physical key.
A key names the observed basis and the next sequence. The adapter
cannot select a replacement operation.

## Readings and durability

The [native session](../native/jedit-echo-host/src/jim.rs) acquires the
writer and opens or recovers the Echo realm. The verified Jim packages
interpret input. Echo admits the invocation, schedules it and retains
the decision. The projection includes the basis, sequence, text, cursor,
register, mode and pending input. Committed keys also carry the release,
attempt, reading, observation, order and receipt.

A fresh process can recover the committed projection from the same
unchanged import and durable state. The request identifier starts over.
The basis and receipt remain the same. A refused key cannot advance
the projection. See [the witness](../scripts/ci/native-observer.ts).

## Register history

Use [History](../native/jedit-echo-host/src/jim/registers.rs) for a
caller-held witness of the unnamed register. Start with
`History::new(&session)`, then route physical input through
`history.key(&mut session, sequence, basis, key, modifiers, composing)`.
It delegates to the same session as the terminal. Each fresh committed
write adds one entry. Refusals and duplicate delivery leave the ring alone.

For example, deleting from `abc` leaves `a` at the head of the ring.
Repeating the deletion adds `b` with its own attempt and receipt. Calling
`history.cycle().take(3)` now visits `b`, `a`, `b`. The unnamed head
stays `b`. Use `entries()` for one pass or `head()` for the latest write.
Both iterators are empty before the first write at a fresh import.

To copy without editing, call `history.yank(&session, basis, start..end)`.
The range must be nonempty and both ends must be UTF-8 scalar boundaries.
This changes the caller's unnamed head only. The session still projects
the last settled register. A retry of that edit cannot displace the copy.

Each characterwise entry includes its complete text, lowercase SHA-256,
source rope head, half-open byte range and TextWindow basis. This basis
binds the source buffer, head and support. It equals the edit's `reading`
and differs in purpose from the projection token passed to the next key.

- A settled entry identifies the producing attempt, receipt and Echo order.
  Dot has its own receipt even when it reuses a previous command.
- A yank identifies the observed projection and has no write receipt.
  Its local command id binds that projection, ring sequence and range.
  Two independent witnesses can identify the same copy. The id conveys
  no authority to paste.

The ring retains eight entries, each bounded by one 4,096-byte leaf.
The ninth write evicts the oldest. Sequence numbers start at one per
witness and keep increasing through eviction. Keep the witness across
a reopen to retain its contents. If another writer advances the session,
start a fresh witness. It can recover only the latest settled register
from the verified projection. Earlier entries and copies are absent.

Run the [native session witness](../native/jedit-echo-host/tests/jim_registers.rs)
with `cargo test --locked --manifest-path native/jedit-echo-host/Cargo.toml --test jim_registers`.
[WF-0185](design/0185-register-history.md) covers this API.
[Register detail](https://github.com/flyingrobots/jim/issues/139) covers
the paste comparison and [historical yank](https://github.com/flyingrobots/jim/issues/133)
links historical material to the destination receipt.

## Retained file material

The [native material API](../native/jedit-echo-host/src/jim/material.rs)
prepares inputs for file operations. A client keeps each returned
`Material` with the relevant observation or intent. Reopen the same
realm and use `recover_material` to verify the bytes again. A reference
alone cannot recover content. The session never reconstructs missing
material from a file path or the latest projection.

| Acquire | Role tag | Origin | Use |
| --- | ---: | --- | --- |
| `hold` | 1 | Host observation supplied by the adapter | Preserve H before comparison |
| `comparison_base` | 2 | Same observation as the checked H | Preserve B before accepting a comparison basis |
| `prepare_reload` | 3 | Committed local head | Keep displaced L before exposing the replacement |
| `freeze_export` | 4 | Committed local head | Return the original bytes through `export_bytes` after later edits |

The caller supplies the expected local basis for reload, reconciliation
and export capture. `prepare_reconcile` returns B, current L and H.
It reports `MergeBaseUnavailable` if B cannot be verified. Reload does
not depend on B. Other unavailable objects report `MaterialUnavailable`
with their role. A mismatched role, stale basis, oversized observation
or invalid local evidence has its own error.

### Version 1 storage and recovery

Under the trusted local realm directory, each `jim-material-v1-<address>`
file holds exactly zero to 4096 UTF-8 bytes. Keep the files private along
with the WAL. The filename prefix identifies the format. The lowercase
hex address is BLAKE3 over the following concatenation in order.

1. The ASCII domain `jim:file-material:v1` and one zero byte.
2. The payload length as an unsigned 64-bit little-endian integer.
3. The payload, comprising 32 realm bytes, one role byte, 32 origin bytes
   and the text verbatim.

The exclusive session writes a scratch file beside the destination,
syncs it, publishes without overwriting, syncs the directory and reads
back the object before returning a reference. The filesystem must support
these operations. A process exit before publication can leave an unused
scratch file. After publication a complete file can remain even if the
caller received no response. Retrying the acquisition checks the same
address. A conflicting file refuses the operation. Directory sync failure
also refuses the acquisition. This protocol assumes a trusted directory
with no concurrent external writer and makes no power-loss guarantee
for filesystems that ignore synchronization.

Reads require a regular file, a bounded UTF-8 read and a matching address.
No directory scan, automatic migration, deletion or compaction runs.
Keep the references until their consumers have finished. The client must
verify host freshness and settlement authority separately. See
[the decision](design/0378-reconciliation-material.md).

## Editor anchors

A native [session client](../native/jedit-echo-host/src/jim/anchors.rs)
can capture a selection, comment, diagnostic or agent target. Pass the
current projection basis to `Session::anchor` with a consumer and a
left-biased point, right-biased point or nonempty half-open interval.
All coordinates count bytes at UTF-8 scalar boundaries.

For a [character mark](design/0137-causal-marks.md), call
`Session::mark(&basis, offset)` at the first byte of a UTF-8 scalar.
`Consumer::Mark` requires an interval covering exactly that scalar.
Use the resolved interval start as the destination. If the character
was consumed, report `Swallowed` and leave the cursor alone.

Keep `Anchor::id()` independently of `Anchor::bytes()`. The version-one
descriptor uses compact JSON in declaration order. It records Echo's
realm, buffer and head ids, the consumer and the location. The placement
id is Echo's content address in that realm for a `jim.Anchor/v1` node
with a `jim.AnchorFact/v1` atom containing these bytes and no edges.
Computing the address does not insert a graph node. Two comments at
the same placement share its id. Keep their comment ids separately.
The id checks integrity. It conveys no edit permission.

After reopening the same realm, call `Anchor::restore` with the retained
id and bytes. Call `Session::resolve_anchor` to check the placement. At
the original head, the answer needs no edit evidence. At the successor
head, the answer keeps the placement id and includes the verified edit
and receipt. Capture the resulting location at the returned basis before
another edit. Each capture identifies a new placement at that head.
Older links return `MissingHistory`. A fully replaced interval returns
`Swallowed`. Neither case selects nearby text.

The [restart test](../native/jedit-echo-host/tests/jim_anchors.rs) follows
[1, 4) in `aéb` to [0, 3) in `éb` for all four consumers. Run it with

```sh
cargo test --locked --manifest-path native/jedit-echo-host/Cargo.toml --test jim_anchors
```

This read-only library API uses the existing one-edit observation. The
terminal keys and JSON process protocol stay unchanged. The
[transform rules](design/text-edit-algebra.md) also cover insertions
and interior edits exercised by the compiled tests.

## Rope posture and operating rule

One leaf holds at most 4,096 bytes. General range replacement is exercised
by the [independent proof](../edict/replace-range/README.md). The terminal
has no direct access to it. Keep operation selection in Jim's verified
program and graph settlement in Echo. See [component ownership](jim-component-ownership.md).
