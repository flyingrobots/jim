# Jim data model

## Current boundary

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
