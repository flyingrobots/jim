# Verify Jim and Echo

## Build and startup

Follow the [terminal walkthrough](../GUIDE.md). The workspace starts the native
host without arguments. A direct-file launch starts it with `--jim` and
selects a recovery directory per file. The [hosting guide](echo-application-hosting-guide.md)
explains the protocol boundary.

## Evidence

Run these checks from the root of a trusted checkout after `npm ci`.

```sh
npm run build
node --test spec/jim-*.spec.mjs spec/jedit-startup-cli.spec.mjs spec/workspace-app-echo-cutover.spec.mjs
npm run witness:echo
npm run echo:test
```

The native witness also opens a workspace buffer, replaces text and checks
the result after reopening its log. Workspace requests must fail on the
observer protocol. Starting the host with `--jim` and another argument
must fail before opening a log.

The direct-file tests cover the import limit, user interruption, rejection
and recovery. The witness sends the workspace replacement to the observer and a key carrying
a patch. Both must fail. A plain physical key at the initial basis must
still succeed. The witness opens a new process against the same durable
state and compares the recovered projection and receipt.

[Gate E](method/ci.md#reproduce-gate-e) also rebuilds the packages from
pinned checkouts and verifies the compiler and runtime inputs. For the
release evidence format see [CI](method/ci.md#verify-authority-evidence).

## Verify refusal of older recovery logs

For the dot-repeat release, build the previous host at
[the case-toggle base](https://github.com/flyingrobots/jim/commit/8c975f0ec21dadded5f53abf1529c750da11c6e2)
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
