---
title: Compare History results across three callers
summary: Replay the opt-in scoped History qualification against the locked native Echo host.
type: how-to
created: 2026-12-25
---

# Compare History results across three callers

Run this [Jim #758](https://github.com/flyingrobots/jim/issues/758) experiment
to check whether native Rust, a Rust WebAssembly client and a TypeScript agent
receive the same authorized History result. It uses a test-only transport.
See the [hosting guide](../../docs/echo-application-hosting-guide.md#scoped-history-qualification)
for the provider revision and limits of the evidence.

## Run the comparison

Start at the Jim repository root with Bash, Cargo, Node and Rustup on the path.
The verified run used Cargo 1.100.1, Node 22.23.1 and Rustup stable Rust 1.100.1
with the `wasm32-unknown-unknown` target. The first build may fetch locked
dependencies. The commands create a temporary copy of the host and remove
only that copy and its build output on exit. The source checkout stays intact.

```bash
(
  set -euo pipefail
  host=native/jedit-echo-host
  clients=prototypes/history-qualification
  scratch=$(mktemp -d)
  trap 'rm -rf -- "$scratch"' EXIT
  cp "$host/Cargo.toml" "$host/Cargo.lock" "$scratch/"
  cp -R "$host/src" "$scratch/"
  mkdir -p "$scratch/tests/history_qualification" "$scratch/tests/support"
  cp "$host/tests/history_qualification/native.rs" "$scratch/tests/history_qualification/"
  cp "$host/tests/support/history.rs" "$scratch/tests/support/"
  cp "$clients"/{caller.rs,callers.rs,client.mts} "$scratch/tests/history_qualification/"
  test_file="$scratch/tests/history_qualification.rs"
  cp "$host/tests/history_qualification.rs" "$test_file"
  printf '\n#[path = "history_qualification/callers.rs"]\nmod callers;\n' >> "$test_file"
  cd "$scratch"
  CARGO_TARGET_DIR="$PWD/target" CARGO_PROFILE_DEV_DEBUG=0 CARGO_INCREMENTAL=0 \
    cargo test --locked -j 2 --test history_qualification -- --test-threads=2
)
```

Expect **seven passed**, including
`callers::jim_receipt_round_trips_through_native_wasm_and_agent_clients`.
The test exits after comparing eight one-request child processes against
the native results. Six passes alone omit the three-caller comparison. If Rust
cannot find the WebAssembly standard library, check
`rustup target list --installed --toolchain stable`. Node must support
`--experimental-strip-types` for the agent and WebAssembly loader.

## Interpret the result

[The host fixture](callers.rs) opens two buffers with identical seeds and
submits the same edit to each using Jim's public `HostRequest::Replace`.
It drops Jim, reopens the write-ahead log through Echo and checks the selected
row against Jim's returned receipt ID and admitted tick ID. The provider
binds the observer and law before reading the client's request.

[The agent](client.mts) and [the WebAssembly caller](caller.rs) each build
a request and decode the entire returned page. Both must reproduce the
native receipt coordinates, operation and decision. A denied caller gets
only the denial tag. An incomplete page with no visible edits has more work.
A complete empty page at the earlier frontier establishes absence under the
fixture's edits-only law.

This checks one page per request. The provider retains its own continuation.
The separate native cases test resume, including revocation and a tied tick.
No browser, network service or production agent binding runs here.
