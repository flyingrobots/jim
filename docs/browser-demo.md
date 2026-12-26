# Browser demo

The Pages site is Jim itself. `web-demo/index.html` is a bare full-viewport
canvas host and `src/web/demo.ts` mounts Jim's browser host in it. The page has
no top bar, status bar, links, badge or focus frame of its own: everything on
screen is drawn by Jim, so the native terminal and the page show the same
features. `npm run build:site` assembles `dist/site` (the bundled entry and its lazy
chunks, the page, `welcome.rs`, the vendored Echo module, the pinned `wasm/` files and `.nojekyll`); it needs no `cargo`.

## Mount and input

After the host supplies a logged Echo session, `mountJimBrowser` paints
synchronously and returns a handle with `paint()`, `refreshFile()` and `stop()`. A hidden
container can be stopped before the first resize. Jim drives Bijou's Canvas2D
presenter directly because the asynchronous Bijou mount waits for a nonempty box.
The grid uses CSS pixels. An 840 × 340 box holds 100 × 20 cells at both 1×
and 2× display scale.

Focusing the canvas sends keyboard input to a hidden textarea. Bijou delivers
committed IME text to Jim as a single input. Jim handles plain text paste before
the terminal input filter so tabs and line breaks survive. In insert mode both use the
same Echo proposal path as typing. Calling `stop()` releases the input and
layout listeners and removes the textarea.

### Refresh a file from the embedding page

For generated output, call
`await handle.refreshFile('/workspace/build/models.rs', source, { readOnly: true })`.
Use an absolute, normalized file path. The optional flag defaults to the existing
setting for a replacement and to writable for a new file. The browser Echo WASM
host supports this import even when local editing is disabled. Custom hosts
must implement `refreshBuffer` to accept imports.

The promise resolves to one of the following results.

- `applied` means the file is available and any open buffer has been read back.
  A new file appears in the current directory listing when it belongs there.
- `conflict` keeps pending or unsaved edits. Resolve them before retrying.
- `busy` means a file is opening or the target editor has an unfinished
  command or is in insert mode. Retry after opening completes or the editor
  returns to normal mode with no pending command.
- `refused` leaves the existing file in place. Check the path, host capability
  and Echo receipts for stale heads or rejected proposals.
- `unobserved` means Echo accepted the update but reading it back failed.
  Jim drops the stale projection. Retry with the same bytes to read it again.
- `stopped` means the mount stopped before processing the request.

The handle processes concurrent refreshes in order and holds input until they
settle. Importing a generated artifact does not call the export sink or report
a local edit.

## Live changes for embedding hosts

Pass `onChange(filePath, content)` to `mountJimBrowser` to compile a schema as
it changes. Jim calls the handler synchronously once Echo admits a local edit
and Jim reads the complete file at the admitted head. It does not wait for a
save. With this option Jim requests the entire byte range from Echo, even
when the file exceeds the usual 1 MiB reading window. The host must support
the file size. Queued typing resumes after the callback receives the full
text. A partial or failed reading cannot supply the callback. A successful
retry at that head can.

With this option, Jim queues up to 256 input events while an edit is pending.
On overflow Jim drops the queued batch, ignores further input until settlement
and calls `reportError` where available. A refusal, a
read-back failure or a thrown handler discards queued keys. Opening a file,
refreshing from the host, reading a read-only file and repainting stay silent.
Calling `stop()` discards pending notifications and queued input. Without the
option, Jim uses its existing input path.

## What Jim shows, native and web

- **The status line.** Jim's footer carries `jim.`, the authority badge
  (`Preview`, or `Echo` with an Echo host), `Ln x, Col y`, `UTF-8`, the language
  and the authority state: `local` with no host, or `echo · tick N` with one,
  where `N` is the worldline tick of the host's last reading.
- **Commands.** `:about` lists the links, the stage and, only with Echo behind
  the editor, the tagline. `:docs` and `:github` show their URL in the inline
  panel and, where the platform can open a link, open it: the browser uses
  `window.open`, the terminal only shows the URL. `:receipts` lists one row per
  receipt, newest first: `tick 5  3862407…fd4502  applied` (the admitted tick,
  a shortened receipt id; an edit, a checkpoint, or an open that returns one), and
  `refused  stale-basis  host` for a refusal, with its code and whether Echo or
  the host adapter issued it. `:receipts full` lists recent IDs. Use `:receipts full N` for one retained entry, counting from 1 (newest).
  Edit the buffer first so the opening head becomes stale.
  `:try-stale` and `:try-unknown` ask the host to read at an old head and at a
  head never held; it refuses both, and the refusal and its issuer show in
  `:receipts`. Every value comes from the host's own outcome. With no Echo host these
  commands say so instead of inventing an answer.

## The document is the tutorial

The editor opens on `web-demo/welcome.rs`, a small editable file whose comments
are the tour: `j`, `w`, `}`, `gg`, `dw`, `i` then Esc, and the commands above.
`src/web/tutorial.ts` is pure logic that checks each step against the keys
pressed and the text the host reports; the page no longer shows it, since the
page draws nothing of its own. Undo, redo and history are not available in the
browser, so the tour does not teach them.

## What the page claims

With the vendored Echo module loaded (stage 2), `src/web/demo.ts` passes
`echoAuthority: withEchoReceiptLog(createEchoWasmHost(module))` to
`mountJimBrowser`. Echo admits and commits every edit with a receipt; the page
holds no text, and Jim's footer shows `Echo` and `echo · tick N` from the
runtime. `:about` then shows the tagline "An editor with a memory." and
`:receipts` lists the receipts Echo returned. Its refusal rows are not all Echo's: the host adapter makes its own refusals (`stale-basis` on a read, `missing-buffer`, `checkpoint-unsupported`, `invalid-request`) and the log lists them alongside Echo's. `:try-stale` and `:try-unknown` read
at an old head and at a head never held; Echo's read takes no basis, so the host
adapter compares the requested head with Echo's current head and refuses both as
`stale-basis` (Echo's own `unknown_basis` comes only from a proposal).

If the module cannot load, the page reports that editing is unavailable.
[DX-0167](design/0167-browser-authority.md) requires an explicit logged
session. The mount no longer accepts storage or change callbacks and no
longer exposes direct file access. Supply initial files and an explicit
synchronous export sink through `onSave`. Return `undefined` after exporting or throw on failure. A returned promise fails the save and preserves the prior fingerprint.

The module is `web-demo/vendor/echo/`, pinned by `manifest.json` (Echo commit,
build command, sha256 of the four files and the CI run id);
`tests/web-demo-echo-vendor.spec.mjs` checks the digests. It is a trusted-host
demo build, not an app-safe package, with an in-memory WAL: no durability or
crash recovery. Basis values are objects (`{digest, worldlineTick}`); the adapter
always takes the next basis from Echo's result and never reuses the one it sent.
Echo's edit is the fixed anchored-atom compare-and-set, not the Ambyte provider
path.

The editor includes its observed `basisHeadId` with each replacement. The host refuses stale heads before submitting an edit to Echo. Echo checks the corresponding basis during settlement. A file over 256 KiB is refused by Echo before editing.

## Syntax highlighting

The browser host highlights Rust through the same `SourceHighlighter` port the
native editor uses. `src/adapters/web/web-rust-highlighter.ts` loads
`web-tree-sitter` and the Rust grammar only when a `.rs` file is first
highlighted, so the page draws plain text first and colours it once the parser
is ready. A failed load leaves plain text and a notice; it never stops the
editor. The classifier's classes map to roles through the table shared with the
native Graft adapter (`src/adapters/syntax-class-roles.ts`). The two `.wasm`
files are copied to `wasm/` in the site and pinned by SHA-256 in
`web-demo/highlight-wasm.json`; `npm run build:site` fails if an installed
package no longer matches.

## Theme

The page sets one background colour, matching the canvas. The editor canvas is
drawn by Jim's presenter in its own graphite palette in both modes, so a
full-viewport canvas editor has no component surface to build from.

## Deployment

`.github/workflows/pages.yml` builds the site (`npm ci --ignore-scripts`,
`npm run build:site`) and publishes `dist/site` to GitHub Pages on a push to
`main` or a manual run. The Pages source is set to GitHub Actions in the
repository settings; the workflow does not change settings. Its token reads
repository contents, and only the `deploy` job also gets `pages: write` and
`id-token: write`. `spec/pages-workflow-hardening.spec.mjs` holds that line and
keeps every other workflow and job on the read-only rules of #533, except the changelog ledger's `record` job (`contents: write`, jim-editor#665).

## Provenance Echo does not issue

Echo's edit read returns the text and a `{digest, worldlineTick}` basis only. It
issues no worldline, reading, observer or policy identity. The host therefore
reports those four values prefixed `host-local:` (the worldline and reading carry
the buffer id, so two buffers never share one), sets `provenance: host-local`
on the observation (the commit coordinate carries the prefix too; every producer states `echo-issued` or `host-local`, and a missing value is treated as not Echo-issued), and the workspace session copies that into the
materialization as `identitySource: host-local`. Receipts, ticks and text come
from Echo unchanged. Echo-issued provenance needs a new `warp-wasm` export; the
port-wide change is tracked separately from #578, which covers caller bases only (decision task #672).
