# Workspace file and symbol search feasibility

**Start with explicit path search and partial symbol coverage.** A bounded
inventory can find files outside an expanded tree. Only offer symbol jumps
where Jim can validate the exact reading used by Graft. Leave the explorer
filter local and defer semantic ranking and persistent storage.

[Jim #341](https://github.com/flyingrobots/jim/issues/341) · 2026-12-26 ·
Study of TRAIN at `b2d4b4c55a3e5d4512470457b8d786b69cc3aca5`.
These are proposals for evaluation. No search command ships with this study.

## What Jim can establish today

- Jim opens the [workspace](../../GUIDE.md#interactive-workspace) without a
  file argument. Workspace search still needs an explicit root and a separate
  inventory source. Typing in the filter must never start
  directory traversal.
- [The wire reading](../../src/adapters/jim-wire.ts#L30-L34) carries text,
  basis, sequence and request ID. [The host](../../src/adapters/jim-host-process.ts#L109-L127)
  holds one latest reading. Its projection handle checks object identity on
  every call to `current()`. Obstruction or closure clears that reading.
  A detached symbol list loses this protection.
- [The client spec](../../spec/jim-range-client.spec.mjs#L154-L179) holds a
  provider reply across an edit and restores the original text. It expects
  both older handles to stay invalid. This is evidence of the intended
  contract from source inspection. I did not run a parser or native session.

## Proposed sources and bounds

Treat the numbers below as trial budgets. One measurement motivates trying
memory first. Running `git ls-tree -rz --name-only b2d4b4c5 | wc -c` returned
40,268 bytes including separators for 903 tracked paths (counted with
`git ls-tree -r --name-only b2d4b4c5 | wc -l`). That sample excludes untracked
files, object overhead and symbol data. It cannot predict latency.

| Source | What identifies a result | Limit per request |
| --- | --- | --- |
| File | Root identity, inventory generation, inclusion rules, relative path and observed file identity | Visit 4,096 entries or consume 1 MiB of path bytes, whichever comes first. Return up to 100 paths. |
| Graft declaration | File identity plus exact reading, covered byte range, language and parser version, declaration kind, name and span | Project at most 16 complete readings of up to 64 KiB each, one at a time. Return up to 100 declarations total. |
| Semantic candidate | Would require the same reading and range plus model, chunking and corpus versions | Zero requests and zero rows initially. Similarity alone cannot justify a jump. |

For paths, stream entries below the selected root, count directories and
excluded entries against the visit limit, skip links and ignored subtrees,
and include eligible untracked regular files. Record unreadable directories.
Match a literal substring of the relative path and sort matches by path.
A refresh, rename or change in rules expires the inventory. Recheck file
identity within the root before opening because changes can escape observation.

For symbols, prefer the current unsaved reading. Suppress disk results for
that file. Search declaration names within the eligible readings, including
text outside the viewport. A closed file needs an independently validated
reading before it can contribute. Until that exists, report only live
coverage. Reject spans outside the reading. Keep same-named declarations
distinct by file and span. Missing parsers, oversized readings and provider
errors reduce symbol coverage while leaving valid paths usable.

Give the whole request a 500 ms deadline. Stop scheduling at the deadline,
close admission to late replies and retain only validated rows. Show counts
and reasons per source, for example “12 files searched, 2 skipped, symbols
partial”. Reserve “no matches” for completed coverage. A source with no
eligible readings is unavailable. Discard indexes on invalidation or eviction.
Consider SQLite only if measured rebuild costs repeatedly exceed the budget.
Evaluate semantic ranking only against a named set of queries where literal
search misses relevant declarations.

## When a row may appear or open

Allocate a new request ID even for repeated text. On cancellation retire it
before signalling providers, clear its rows and stop queued work. On each
reply check the active ID, root, inventory and view. Check the source basis
again at display and activation, including the live handle's `current()` for
a symbol. Remove a stale row and offer refresh. Never reuse its offset.

Entering time travel retires live requests. Require an inventory captured at
the selected strand and tick for historical paths and a retained reading at
that same selection for each symbol. Open only a read-only historical view.
If only a buffer reading survives, label results as buffer-only. If neither
survives, show history unavailable. Never fill gaps from today's disk.

## Counterexample and result

A five-case in-memory comparison used path `a`, query `parse`, request 2,
inventory 3, reading 4 and live view. Each row below changes one field of
the returning candidate. The expected result was to show only the control.

| Candidate | Compare path and query | Also compare request, inventory, reading and view |
| --- | --- | --- |
| Current control | Show | Show |
| Cancelled request 1 completes after reissue | Show | Hide |
| Reading 2 arrives after undo restores identical bytes | Show | Hide |
| Inventory 1 predates a rename and path reuse | Show | Hide |
| Tick 7 reply arrives after return to live | Show | Hide |

The first comparison failed four cases. The second passed all five. For
example, cancelling request 1 and typing `parse` again leaves the query
unchanged. Its late reply cannot populate request 2 even if the provider
ignores cancellation. If reading 4 changes after display, the activation
check must still refuse the jump.

This experiment checks equality rules only. Before committing to a runtime
design, measure cold traversal and parser cost on larger trees and exercise
cancellation between display and activation with a real host.
