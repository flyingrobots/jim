# Hosting Jim

The [native process](../native/jedit-echo-host/src/main.rs) serves the Jim
event protocol. [Admission](../native/jedit-echo-host/src/jim/release.rs)
checks six compiled components before dispatch. A client can open a file
projection and submit a physical key. It cannot submit a replacement or
choose its own package.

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
