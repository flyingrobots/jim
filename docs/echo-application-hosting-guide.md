# Hosting Jim

## Choose the native protocol

The [native process](../native/jedit-echo-host/src/main.rs) selects one
protocol before reading input. With no arguments it serves the workspace
contract. The [workspace adapter](../src/adapters/echo-text-contract-host-process.ts)
starts that process and binds requests to responses. Use the default
`.jedit/echo-wal` or set `JEDIT_ECHO_WAL_DIR` to a dedicated workspace
log directory. Keep workspace and observer histories separate. The
[session lifecycle](../src/adapters/workspace-production-text-dependencies.ts)
closes the history reader and child process on exit.

With `--jim` alone the host serves the direct-file event protocol. [Admission](../native/jedit-echo-host/src/jim/release.rs)
checks six compiled components before dispatch. A client can open a file
projection and submit a physical key. It cannot submit a replacement or
choose its own package.

## Toggle two selected letters

The native Rust session accepts
`session.selected_key(1, &prior.basis, "~", [1, 7])` on the first
projection of `!aéaéa.`. It returns `!AéaéA.` with one receipt.

For both ordinary and selected keys, the whole buffer must fit in one
leaf of at most 4096 UTF-8 bytes. Jim reads the entire buffer, so moving
both positions into the same leaf cannot make a larger buffer eligible.

Each position must point to an ASCII letter. Leave at least one byte
between the two letters. Jim derives both replacements and publishes
neither on refusal. A stale projection returns `stale-basis`. Invalid
positions, unsupported keys and sessions with a retained macro return
`key-obstructed`. Keep the original view on refusal.

The [native witness](../native/jedit-echo-host/tests/jim_selected.rs)
uses the library directly. The terminal JSON protocol has no selection
field and rejects extra fields. Earlier hosts and the browser have no
selected-key entry point. Do not emulate it by sending two keys.
Keep existing realms with the release that created them.

## Explain a range

Use `jimHost(file).explainRange(view, start, end)` on the **same open host**
that issued the projection. The native request carries the projection basis
and a nonempty half-open UTF-8 byte interval. A stale basis returns
`stale-basis`. An empty, reversed, split-scalar or out-of-bounds interval
returns `invalid-range` for unsigned offsets. The request advances no
editor sequence and accepts no caller-supplied receipt or buffer identity.

The reply names the buffer, basis and head. Its ordered fragments cover
exactly the selection. An import points to the original head and byte
interval. An edit carries the verified projection evidence. On a second
or later transition, bytes outside the latest replacement need older
evidence. Those fragments say `history-unavailable`. Coverage is
`partial` when only some bytes have an origin and `unavailable` when
none do. Only a fully supported answer says `complete`.

For example, toggle the first letter of `aAé` and reopen the same realm.
In `AAé`, [0, 1) has an edit receipt and [1, 4) still maps to the import.
[2, 3) cuts through the last character and fails. This operation requires
the native direct-file host. Older hosts refuse the request. There is no
browser provider or selection UI.

See [the host walkthrough](jedit-echo-end-to-end.md), the
[ownership map](jim-component-ownership.md) and the
[identity rules](design/echo-identity-doctrine.md).
