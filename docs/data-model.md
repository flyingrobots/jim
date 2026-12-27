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

## Rope posture and operating rule

One leaf holds at most 4,096 bytes. General range replacement is exercised
by the [independent proof](../edict/replace-range/README.md). The terminal
has no direct access to it. Keep operation selection in Jim's verified
program and graph settlement in Echo. See [component ownership](jim-component-ownership.md).
