# Verify Jim and Echo

## Build and startup

Follow the [terminal walkthrough](../GUIDE.md). The native host accepts
only `--jim` and requires a recovery directory for admission. The terminal
sets that directory per file. The old workspace and generated dispatcher
are absent.

## Evidence

Run these checks from the root of a trusted checkout after `npm ci`.

```sh
npm run build
node --test spec/jim-*.spec.mjs spec/workspace-retirement.spec.mjs
npm run witness:echo
npm run echo:test
```

The terminal tests cover the import limit, user interruption, rejection
and recovery. The witness sends a direct replacement and a key carrying
a patch. Both must fail. A plain physical key at the initial basis must
still succeed. The witness opens a new process against the same durable
state and compares the recovered projection and receipt.

[Gate E](method/ci.md#reproduce-gate-e) also rebuilds the packages from
pinned checkouts and verifies the compiler and runtime inputs. For the
release evidence format see [CI](method/ci.md#verify-authority-evidence).

## Verify refusal of older recovery logs

For the case-toggle release, build the previous host at
[the observer-only base](https://github.com/flyingrobots/jim/commit/a6644634c4cde741c91d28705c32a9ca76cb53ba)
in a separate checkout. Set `PREVIOUS_HOST` to that executable's absolute
path and build this checkout as above. The following check uses a temporary
realm with synthetic text.

```sh
node edict/jim/check-upgrade.mts "${PREVIOUS_HOST:?set the previous host path}" native/jedit-echo-host/target/debug/jedit-echo-host
```

The previous host commits a deletion. The new host must refuse the old
release and preserve the log bytes. The previous host must then recover
the exact committed projection and receipt.

## Independent proofs

The [bounded-read tests](../edict/bounded-read/tests/package-chain.mjs)
build a separate Cargo example. The [rope proofs](../edict/replace-range/)
retain a frozen reference corpus and exercise the compiled operation.
Neither proof provides a second editor entry point.
