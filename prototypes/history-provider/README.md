---
title: Native History reader probe
summary: Replay three native experiments for the bounded History provider.
type: how-to
created: 2026-12-20T12:21:00-08:00
---

# Native History reader probe

[Jim #744](https://github.com/flyingrobots/jim/issues/744) needs a way to tell which edits belong to the active buffer. This prototype recovers two identical edits on different buffers and distinguishes competing submissions at a single tick. It uses the private Rust host in a disposable copy. It adds no production request.

## Replay the experiments

Run from the repository root with Bash, Git, Cargo and rustfmt. The archive pins Jim at the host revision that requires an edit basis and the lockfile pins Echo at `d1701c13`. Each experiment uses a fresh temporary write-ahead log. Cargo may fetch dependencies on the first run.

```bash
set -euo pipefail
scratch=$(mktemp -d)
git archive 7c6ecad9e2e2294f44aa7430447822dc026b751b:native/jedit-echo-host | tar -xf - -C "$scratch"
mkdir -p "$scratch/src/host"
cp prototypes/history-provider/history_probe.rs "$scratch/src/host/"
cd "$scratch"
printf '\n#[cfg(test)]\nmod history_probe;\n' >> src/host.rs
cargo fmt --all --check
cargo test --locked --lib -j 3 history_probe -- --test-threads=1
```

_Listing 1. Run all three experiments in a separate copy of the native crate._

Expect three passing tests. Add `--nocapture` after the final `--` to inspect synthetic requests and responses. Keep the full payloads out of production logs. The temporary directory holds the extracted crate and build output.

## What the reader can establish

The probe requests the host worldline at a fixed frontier, newest first, with an eight-entry limit and no initial cursor. The first experiment opens two buffers containing `hello`, inserts ` world` at byte five in each and declares a checkpoint. It compares a read pinned after the first edit against a later read, then reopens the same log in the same process.

| Observation | Source and limit |
| --- | --- |
| Five entries at the later frontier | Two opens, two edits and a checkpoint. An invalid range refused before submission adds no row. The reader cannot enumerate every refusal. |
| Buffer and prior head | Decode the witnessed invocation after checking its operation against the installed contract. The worldline alone includes both buffers. |
| Receipt and decision | Query the outcome by submission ID and match its receipt reference to the row. An attempted edit alone cannot establish admission. |
| Two entries at one tick | The second experiment drains two competing requests together. One is applied and one rejected. Their submission IDs and full receipt references differ and survive reopening. Both belong to one tick with a shared receipt content digest. |
| Continuation | Two-entry pages reproduce the first experiment's full order. A one-entry page splits the second experiment's shared tick without dropping its sibling. |
| Resume after unrelated edits | The third experiment reads four single-entry pages for a different buffer. Another edit advances the worldline. Changing the cursor’s frontier or direction fails. Resuming at the original frontier crosses the fifth unrelated edit and reaches the expected receipt. |

_Table 1. Evidence from the [native probe](history_probe.rs) and the limits of each observation._

Use the full receipt reference within the queried worldline to distinguish retained submissions. A tick identifies neither a unique row nor a buffer. This experiment establishes stability for these fixtures across reopening only. A display label or row offset cannot substitute for the reference.

## Evidence limits

Keep commit binding unverified even when enumeration reports `Established` until the pinned reader passes positive and negative binding checks. Undo and redo eligibility remain unknown. This probe does not exercise the public protocol, stale cursors, aggregate scan budgets, retention gaps or TypeScript. See [DX-0166](../../docs/design/0166-history-provider.md) for the production contract and its separate evidence.
