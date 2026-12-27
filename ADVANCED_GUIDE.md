# How an edit survives restart

The terminal resolves the input path and reads at most one leaf. The
[host adapter](src/adapters/jim-host-process.ts) uses a digest of the
resolved path to select a directory under `.jedit/jim`. Working from
another package root selects a different store. Copying a file to a
different path also changes its identity.

The [terminal](src/adapters/jim-terminal.ts) waits for the opening
projection. It pairs a physical key with that projection's basis and the
next sequence number. Only the [observer](edict/jim/src/Jim.edict)
chooses the operation. The [native session](native/jedit-echo-host/src/jim.rs)
submits the invocation and reads the resulting graph. The terminal
displays the returned text. A refusal ends the interaction without a
speculative edit.

For a concrete trace, run `npm run witness:echo`. Compare the committed
and recovered basis, sequence, register and receipt. Request IDs belong
to a process and restart from one. A replayed receipt proves recovery of
the decision. It makes no claim about exporting bytes to disk.

See the [ownership map](docs/jim-component-ownership.md) and
[verification guide](docs/jedit-echo-end-to-end.md).
