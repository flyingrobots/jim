# Replaying the bounded text trial

[Jim #763](https://github.com/flyingrobots/jim/issues/763) compares synthetic traces for [the portability decision](https://github.com/flyingrobots/jim/issues/760). **The portable profile remains open.** Only two selection refusals agreed across targets. The other 41 schedules stopped at Echo selection. No deployment or identifier changes follow from this run.

## What ran

| Evidence | Result for corpus revision 2 |
| --- | --- |
| Journal | All 292 steps across 43 fresh stores matched the independent answers. The largest step reconstructed 4,096 text bytes. |
| Echo | The selector reported `portable-lowering-unavailable` before submitting work. The separate [Echo investigation](https://github.com/flyingrobots/jim/issues/764) covers actual package settlement. |
| Comparator | Colliding revisions, a leaked cursor, a repeated effect and two matching wrong refusals each failed at the corrupted step. |
| First difference | `shortening`, step 0. The answer requires an import and Echo returned `Unsupported`. |

_Table 1. The adapters received only the input half of each fixture. A single-target match cannot prove portability._

The original [fixture run](https://github.com/flyingrobots/jim/commit/9f0d2b5c) exposed two mistakes. M5 keys decisions by principal and invocation, so two principals reusing an invocation ID need distinct decision aliases. In the activation trace the checkpoint at step 1 precedes the committed edit at step 2. Pinning step 1 tests staleness instead of L2 success. [Revision 2](https://github.com/flyingrobots/jim/commit/001fd46a) corrects those two cases. Keep the original capture with the original comparator.

## Running it

Use Node 26.13.1 and trusted, reviewed checkouts of the [portable build](https://github.com/flyingrobots/jim/issues/765), the Echo selector and the standalone [journal](https://github.com/ambyte-lang/ambyte-text-journal). The runner executes local code. Its file pins detect drift and confer no trust. Set the three directories to the corresponding checkouts.

```sh
set -euo pipefail
cli=contracts/jedit/portability-trial/trial.mjs
export TRIAL_PORTABLE="$build_checkout/contracts/jedit/portable-build"
export TRIAL_ECHO="$echo_checkout/contracts/jedit/echo-trial"
export TRIAL_JOURNAL="$journal_checkout"
export TRIAL_PORTABLE_DIGEST=sha256:4b79fc725aa8ccb555e4ef2690f81a29d2957083e4a871a94fa69b818e61a188
out="$(mktemp -d)/capture"
node "$cli" pin "$out"
```

_Listing 1. Pin the program, both providers and the portable closure before execution. Use a new directory for each run._

Check the printed selection pin against the approved inputs. Set `pin` to that value. The runner reads the checked-in corpus, copies the selected programs into the private capture, runs each target in a separate process per schedule and retains raw evidence. It never passes reference answers to the programs. The directory can contain private source code and must stay local.

```sh
set -euo pipefail
node "$cli" run "$out" "${pin:?supply the selection pin}" || test "$?" -eq 1
node "$cli" input shortening 1
node "$cli" replay "$out" "${archive:?supply the returned archive digest}" shortening 1
```

_Listing 2. Replay the first failing prefix offline. Read the archive digest from the run result. Exit 1 reports an open trial or divergent replay. Exit 2 indicates an input or evidence problem._

The portable lock accepts only `profile`, `artifacts` and `digest`. The runner copies and validates every file in `artifacts`.

Each driver emits one compact `JSON.stringify` response with an optional trailing LF. The runner discards driver stderr so diagnostics consume none of the response budget. Each row can occupy 4,096 bytes. The envelope, commas and trailing newline have a separate allowance. Re-encoding must reproduce the exact response, so duplicate fields cannot obscure a leaked cursor.

The run used the portable build at `277e077d`, the selector at `ab0b1425` and the journal at `d27275b2`. The selection and capture for the recorded run are pinned in [witness.json](witness.json). Replaying the stored comparison verifies the archive and reads raw evidence without executing either provider. A fresh run can produce different physical IDs, executable locks and archive bytes. Run the independent controls with `node --test tests/text-portability.spec.mjs tests/text-trial-cli.spec.mjs`.

## How to inspect a trace

[The manifest](manifest.json) sets the domain and physical limits. [Schedules](schedules.json) give the precise order. [Answers](answers.json) give public results. Array indices start at zero. Each `basis` or `cursor` index names the step that supplied that reference. A repeated public ID must map to the same occurrence within its kind. A provider cannot merge two identities or add an undisclosed field.

The capture pairs each schedule's `record.json` with raw paths under `echo/` and `journal/`. The archive pins every file, including SQLite histories. A public mismatch is distinct from a missing evidence file. Inspect the observed cost on the individual step. The physical ceilings differ, so cross-provider cost equality would answer the wrong question.

## Unproved obligations

| Contract | Remaining evidence |
| --- | --- |
| M1, M2 | A verified lowering of the same Core program to Echo, with a predeclared history, refusal retention and recovery budget. |
| M3–M5 | Both orders and live revocation at Echo settlement, scoped historical retries and decision equality on both targets. |
| M6, D1 | Rendered disclosure parity and disconnect tests on native, WASM and both library compositions. The wire exercises observation only. |
| M7, D4 | Target enforcement for resolved touches, including support and evidence, with independent permission and cost impact reports. |
| M8, M9 | Cold historical execution and both sides of activation on each target, including the matching loose file and representation-only rebalance. Offline comparison alone cannot establish this. |
| M10 | Full peer traces for the 41 missing schedules. A second reviewer did not independently author a separate answer sheet before these runs. |
| D2, D3 | The two-winner control excludes double success. No git-warp provider was exercised. A combined request stopped as unsupported. Full before-and-after evidence for both domains remains open. |

_Table 2. Remaining gates stay with [Jim #760](https://github.com/flyingrobots/jim/issues/760). Keep L1 active until transition evidence supports an upgrade._

## Echo application selection

The [Echo driver](../echo-trial/run.mjs) checks the runner's portable digest against the release in Listing 1 and verifies the recipe and Core bytes. The [selector tests](../echo-trial/run.test.mjs) exercise an import of `hello world` followed by an edit of [6, 11) to `Jim`. The driver returns `Unsupported` before import with zero requests and a null executable. The Core field identifies the file bytes. [Compiler identities](../portable-build/identities.json) use separate digest domains.

The missing operation must obtain live authority and the scoped head inside Echo, supply the [checked decision](../portable-build/replace.edict) with that head and its content, and settle the verdict atomically. The [existing harness](../../../native/jedit-echo-host/tests/support/replace_range_tick_harness.rs) supplies a fixed grant. The [terminal release](../../../native/jedit-echo-host/src/jim/release.rs) derives one in the host. Neither supplies the required authority for this trial.

The [compiler linker](https://github.com/ambyte-lang/ambyte/blob/2bca3f16c885b120cf1798507e41ef4dc6997322/crates/amblicit-syntax/src/source_linker.rs#L451-L458) rejects imported intents. The [Echo pure adapter](https://github.com/flyingrobots/echo/blob/60bc1f2e37bf5db40111622dd5666c53329574e5/crates/echo-edict-provider-lowerer/src/executable_operation.rs#L449-L460) rejects semantic effects. These restrictions rule out directly importing the intent and adding writes to its pure profile. A separately verified application lowering remains open under [Jim #769](https://github.com/flyingrobots/jim/issues/769). [Echo #1891](https://github.com/flyingrobots/echo/issues/1891) tracks commit-time authority evidence. No executable lock, graph schema or physical mapping has been established for this release.


## Colophon

2026-12-20. OpenAI Codex (GPT-6) prepared the schedules, answer sheet and comparison report from the accepted RFC and recorded local runs.
