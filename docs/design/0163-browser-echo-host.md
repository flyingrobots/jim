# ADR 0163: Browser Echo Host Strategy (`jedit#423`)

- **Status** Superseded for all embeddings by [DX-0167](0167-browser-authority.md). The simulator survives only in test support.
- **Date:** 2026-12-02
- **Issue:** `flyingrobots/jedit#423` (unblocks `flyingrobots/jedit#424`, `flyingrobots/jedit#425`, `flyingrobots/wesley#965`)

## Context

`jedit` (`jim`) interacts with text buffers through `EchoTextContractHostPort` (`src/ports/echo-text-contract-host.ts`). In the native CLI, `createEchoTextContractHostProcess()` spawns the compiled Rust `native/jedit-echo-host` binary over stdio pipes. Browser runtimes cannot spawn child processes.

## Decision

Implement a pure-TypeScript in-memory `EchoTextContractHostPort` adapter (`src/adapters/web/web-echo-host.ts`) for browser embeddings (`mountJimBrowser`) rather than compiling `native/jedit-echo-host` to `wasm32-unknown-unknown` in the first browser milestone.

## Rationale

- `native/jedit-echo-host` depends on Tokio/WAL/filesystem crates that would require a separate `wasm32` feature profile and WebWorker host.
- A pure-TS `EchoTextContractHostPort` over UTF-8 byte-indexed buffer strings satisfies the exact `openBuffer`, `replaceRange`, `declareCheckpoint`, and `observeWindow` contract with zero extra WASM payload and zero Node.js imports.
- Downstream `ProductionTextSession` and `createWorkspaceRuntime` remain identical between native CLI and browser.

## Contract parity

The browser host follows the native host's reopen rule (`native/jedit-echo-host/src/import_anchor.rs`). Opening a key that already has a buffer reuses that buffer, with its current text, head and version, when the request's host basis equals the buffer's import anchor. When the basis differs, the open is refused with `file-changed-since-import` or, if the buffer has edits since import, `file-and-buffer-changed-since-import`. The buffer is left unchanged (#505). A reopen from a different projection path is refused with `invalid-request`, where the native host returns an invalid-request error.

`mountJimBrowser` opens `initialFile` at startup through the workspace's normal file-open path, and only when the mount's file map contains that file (#490). When a persisted-storage read throws, the browser file system uses the seed content for that file (#524).

## Update, 2026-12-07 (#618)

The demo page now takes its text authority from Echo's trusted-host edit export (`warp-wasm` built with `trusted-edit-host`, vendored from a promoted Echo commit; see `web-demo/vendor/echo/manifest.json`). `src/adapters/web/echo-wasm-host.ts` implements `EchoTextContractHostPort` over that export and keeps no text: each observation reads the text back from Echo, and each edit is a proposal Echo commits with a receipt. The pure-TypeScript host above stays as the preview fallback when the WebAssembly module cannot load, and the page then keeps its preview label. Echo's state is in memory only (an in-memory WAL); nothing is durable. Echo's edit is the fixed anchored-atom compare-and-set, not the Ambyte provider path.

## Single writer, no caller basis

The port's replace request carries no basis, so the host proposes against the head it last took from Echo, and Echo's compare-and-set cannot refuse a page-originated edit as stale. The host is the single writer for its buffers; offsets computed against older text apply to the current text. `observeWindow` adopts Echo's current basis before it compares the requested head, so a refused stale read still moves the head that a later edit proposes against. Binding edits to the observed head is #578.
