# Bounded-read Ambyte application

This directory holds Jim's authored bounded read
`jedit.text.replace_range@1.replaceRange`: one `text.readFact` of a
`jedit.text@1.FactBytes` atom and one equality requirement on what it read.
Echo retains the package this source compiles to as its bounded-read fixture.

- `src/ReplaceRange.edict` is the source. It is byte-identical to the file Jim
  authored at `edict/replace-range-probes/buffer-decoder/control/src/` (added in
  `ac2c93d`, deleted unchanged in `9ee2435`; Git blob `1031dfc9…`) and to Echo's
  `crates/echo-edict-provider-lowerer/tests/fixtures/node-atom-read/source/ReplaceRange.edict`.
  Its line 2 imports `jedit.text@1` at `sha256:2ea16429…`, the manifest of the
  bounded-read lawpack in `vendor/atom-read/`. Jim's earlier probe
  `edict/replace-range-probes/node-atom-read/` (`f694a74`) has the same program
  but imports `sha256:add46dc1…`, the manifest of a lawpack that selected
  `compiler-produced-bounded-pure/v1` on purpose; that line is its only
  difference, and it is not the file restored here.
- `edict.application.json` is the one manifest the compiler receives, and the
  root of every other input: every file the compiler reads is a file the chain
  has verified, by path identity, not by content equality.
  `tests/application-inputs.mjs` requires the build lock to name this manifest
  and each manifest field to resolve to the path the chain checks or stages:
  `sources` to `src/ReplaceRange.edict`; `lawpacks[0].manifest`, `exports`,
  `adapter` and `targetConfiguration` to the closure files in the authoring
  document's `outputDirectory`, which the lawpack check-only build validates;
  `target.providerPackage` to the staged `.build/echo-provider`; and
  `outputDirectory` to `.build/application`. The manifest must also equal
  Echo's fixture manifest byte for byte (fixing `schema`, `coordinate` and
  `target.profile`), and the directory may hold no symbolic link.
- `edict.lawpack.json` authors `jedit.text@1` with the target configuration
  `compiler-produced-bounded-read/v1`, `maxReadBytes` 1,048,576, `maxReads` 64
  and no `graphReads`; `vendor/atom-read/` is its published closure.
- `edict.build-lock.json` records the expected package identities, copied from
  Echo's `crates/warp-core/tests/fixtures/ambyte-node-atom-read/MANIFEST.json`:
  SHA-256 `a38f1b6694a577d71ce7ff89903a8a014fd8670ab2367bc1f75b93a4d72c0e84`
  and `echo.operation-package/v1` digest
  `sha256:8daf204e17c3dfd695043d009f15222aea2b3063164f867b9b5a22003ad7e4ed`.
  It is Echo's eleven-field package: it carries the compiler's
  `semantic_bound`, `ambyte-tariff/2` and `U = 1,048,584` (read `5 + 1,048,576`,
  comparison 2, guard 1), which the chain decodes from the package and asserts.

The compiler and Echo pins are those of
`../replace-range/edict.toolchain-lock.json`, so a relock moves both
applications.

## Package chain

`tests/package-chain.mjs` builds in a private temporary tree (a copy of this
directory without `.build`, removed on exit), so it never deletes, reuses or
follows anything under the checkout's `.build` and leaves no output there; its
result is the comparison with Echo's package. Requirements on the two repositories differ:

- Echo: every Echo input (the provider package, the fixture manifest and
  source, and the retained package hex) is extracted with `git archive` from
  Git objects at the pinned commit, so the Echo clone need only contain that
  commit; its HEAD and working tree are never read.
- Compiler: it is built from its checkout, which must be clean and at its
  pinned commit immediately before and after the build (residual: an edit
  made and reverted within the build window is not seen).
- Every git command the chain runs sets `GIT_NO_REPLACE_OBJECTS=1`, so a local
  replacement ref cannot substitute a pinned object; grafts and alternates
  cannot change the content of an object named by its hash.
- The CI job additionally checks that the Jim, compiler and Echo worktrees are
  unchanged after the run.

The chain checks that the source equals Echo's fixture source, checks the vendored
lawpack against `edict.lawpack.json`, builds the application with the pinned
compiler and Echo's provider, and fails unless the package SHA-256, its
operation-package digest and its bytes equal Echo's retained package at the
pinned Echo commit, and asserts that the package's own `semantic_bound` is
`ambyte-tariff/2` 1,048,584. It then runs Jim's bounded read through the product host on that package.
`tests/package-chain.spec.mjs` runs it on disposable copies,
including a one-byte source change and a one-byte lawpack configuration change,
both of which must fail. The lawpack check fails on a configuration change
that alters the published closure; a change the compiler normalises away
(such as added whitespace) does not. The required CI job
`edict / bounded-read package chain` runs the spec, and
`tests/ci-wiring.spec.mjs`, run by the separate `quality` job, checks that the
step exists, runs the chain with no condition, tolerance or shell override,
and that both jobs are in the `check` aggregate's `needs`.

```bash
EDICT_REPO=/path/to/compiler ECHO_REPO=/path/to/echo \
  node --test edict/bounded-read/tests/package-chain.spec.mjs
```

## Through Jim's product host

Jim's bounded read is a capability of the product host, `native/jedit-echo-host`,
reached through the interface the editor uses: the host's JSON-lines protocol
over stdin and stdout, spoken by the TypeScript adapter
`src/adapters/echo-text-contract-host-process.ts` (port
`src/ports/echo-bounded-read-host.ts`). The wire contract: every request is one
line of JSON that begins exactly `{"requestId":<digits>,` (no whitespace, the
id first; the adapter always writes it so). The host answers a line that does
not begin so as `invalid-protocol-request` with request id 0, which the adapter
hands to its oldest pending request. An oversized line is answered
`frame-too-large` with its own `requestId` when its retained prefix (the first
512 bytes) begins as the contract requires, and with id 0 only when it does
not; a line that begins correctly but does not decode (a negative
budget, say) is answered with its own id. The adapter refuses a semantic budget
that is not a non-negative safe integer before sending. Five requests:

- `bounded-read-open` installs a package the client pinned by SHA-256 and a
  grant over a session's worldline of facts (atoms, a non-atom attachment, or
  nothing at a coordinate). The grant may omit `ReadAtoms` or authorize only
  some nodes. The session key is 1 to 64 bytes of `A-Z a-z 0-9 . _ -`; any
  other key, or a request over a ceiling below, is a correlated
  `invalid-request` before any WAL is opened.
- `bounded-read-submit` validates and encodes the whole batch first; only then
  does it submit each read durably and run one `tick_once`. A batch that fails
  validation, or that would leave more than Echo's admission window (64 per
  head) pending, is refused whole and writes nothing. If storage or the tick
  fails after writing began, the response is not an obstruction: it lists every
  accepted read, pending, with a `halted` reason, and `bounded-read-tick`
  advances them. Each result's posture is `committed`, `failed`,
  `refused-stale`, `read-outside-aperture`, `violated`, `admission-obstructed`
  or `unsettled`, with its commit and its Ambyte observation (value or failure,
  reads, charge, canonical bytes and their SHA-256).
- `bounded-read-tick` runs one tick over the session's pending work and reports
  it. On open, the pending work is initialized from Echo's recovered witnessed
  submissions that have no decision, so a reopened session's tick advances them
  and the 64-read bound counts them. Pending work is the reads that stayed `unsettled` and the reads refused at
  admission (`admission-obstructed`, for example `SemanticBudgetExceeded`),
  which Echo evaluates again on each tick. Both count against the 64-read
  window until they settle or the session's WAL is abandoned, so a session
  whose window fills with obstructed reads must be opened under a new key.
- `bounded-read-outcome` answers a submission's outcome. An id Echo never
  witnessed is `unknown-submission` and is never tracked; a witnessed id that
  is not terminal is remembered as pending. After the host process is restarted over the
  same WAL directory and the session is opened again, a committed or failed
  read returns the same commit and observation. An admission obstruction is
  transient: Echo restores undecided work as pending on recovery, so the same
  id is `unsettled` until `bounded-read-tick` publishes the obstruction again.
- `bounded-read-close` frees a session. Its WAL stays, so opening the key again
  recovers its settled outcomes.

The host's ceilings are constants in `native/jedit-echo-host/src/bounded_read/limits.rs`:
a request line of 8 MiB (read in bounded chunks and discarded past the limit,
answered `frame-too-large` with the request's id), a package of 65,536 bytes
(Echo's retained host limit), an atom of 1,048,577 bytes (`M + 1`, so that
`too_large` is testable) and 2,097,154 atom bytes per session, 64 facts, 8
open sessions, 16 nodes per aperture, 64 reads per request and pending, and
Echo's retained execution ceilings (1,048,576 steps, 16,777,216 allocated
bytes, 8,388,608 output bytes, 64 reads, 1,048,576 read bytes).

The host calls only Echo's public entry points: package admission and
installation, `install_bounded_read_admission_v1`, the Action envelope,
`submit_intent_with_runtime_wal_ack`, `tick_once`, `echo_operation_action_outcome_v1`
and `echo_operation_bounded_read_observation_v1`. Each session has its own
worldline and filesystem WAL under the host's WAL directory.

After the chain has checked the package it builds the host and the adapter and
runs `tests/bounded-read-host-{cases,bounds,recovery}.spec.mjs` through that adapter. Each W9 case below
is asserted against the Ambyte specification (Appendix A.1, Table 15) and
`ambyte-tariff/2`, with `U = 1,048,584`:

| Case | Posture | Charge | Observation (specification vector) |
| ---- | ------- | ------ | ---------------------------------- |
| five bytes, `alpha` | committed; a restarted host finds the same commit and observation | 13 | T1 |
| empty | committed | 8 | T2 |
| missing slot | failed, `missing` | 5 | T3 |
| atom of another type, and a non-atom | failed, `wrong_type` | 5 | T4 |
| one byte over `M` | failed, `too_large` | 5 | T5 |
| `B = U`, `B = U - 1` | committed; `SemanticBudgetExceeded`, no outcome | 13; none | T1; none |
| no `ReadAtoms` | `CapabilityNotGranted` | 0 | none (a violation has no observation) |
| old basis beside a fresh peer | `RefusedStale`; the peer commits | none; 13 | none; T1 |
| outside the authorized aperture | `ReadOutsideAperture` at the address read | none | none |

The low-`U` violation is the labelled mutation run of flyingrobots/echo#1085
option 3, below.

## W9 low-`U` mutation run (echo#1085 option 3)

MUTATION RUN, not conformance. Echo runs it on its own tree
(`scripts/ambyte-w9-low-u-mutation.sh`); Jim runs the same mutation through the
product host, in a separate CI step that never touches the normal build or the
normal specs. `low-u/mutation.sh`:

- verifies `low-u/low-u-guard-unpriced.patch`, a vendored copy of Echo's
  `tests/ambyte-w9-conformance/mutations/low-u-guard-unpriced.patch`, against
  `low-u/mutation.lock.json`, which records that source path, the Echo commit
  (see `echo.commit` in that lock) and the SHA-256
  `e17380d8aa3b2bb56231dccfc56e7605b626db19dbe4f9d11db0972c8f5cc1b7`, and
  against Echo's object at that commit (Echo never edits Jim's copy, and Jim
  never edits Echo: a pin move re-vendors the patch);
- extracts the pinned commit from Git objects into a scratch directory and
  applies the patch there. It removes the guard's price from the one bound
  calculation the lowerer, verifier and installation share
  (`echo-edict-semantic-bound`), so `U' = M + 7 = 1,048,583`;
- builds, in its own scratch `CARGO_TARGET_DIR`, Jim's host and
  `low-u/package` against that scratch Echo (a Cargo `[patch]` in a scratch
  copy of each crate; neither Jim's manifests nor locks change);
- compiles the application from Jim's own source through the ordinary chain
  (the package still equals Echo's retained one), then `low-u/package` asks the
  mutated calculation for that package's bound, sets both carried bound fields
  to it and recomputes the Core, target IR and closure identities. With the
  guard priced, the same program returns the package unchanged, byte for byte,
  so no byte is edited by hand;
- requires the calculated bound to be `M + 7` (any other value fails; see the
  calibration below), runs the host crate's session-level check
  `w9_low_u_violation_retains_nothing` (ignored in the ordinary suite, which the
  chain skips) with `--ignored`, then runs
  `tests/bounded-read-host-low-u.spec.mjs` through the product host and the
  adapter the editor uses. The package installs, and the read, whose budget is
  `M + 7`, settles `violated`: `ChargeExceedsBound { charge: M + 8 = 1,048,584,
  bound: M + 7 = 1,048,583 }`, the fields of the Ambyte oracle's violation for
  the same plan (Echo's `w9_typed_read_conformance`, `low_u_violation`), with no
  observation, so no reads, and no commit, so no proposal. The host publishes
  it as `code: "charge-exceeds-bound"` with `charge` and `bound`.

`low-u/calibration.sh` runs `mutation.sh` with `low-u/calibration/guard-price-intact.patch`,
which changes the source of the guard's price and not the price. The run must
fail with `W9-LOW-U-RED` and nothing else: that line is emitted only when the
calculated bound is exactly `M + 8 = 1,048,584` and the rewritten package is
byte-identical to the compiled one. Any other value, a missing or malformed
calculation marker, or a changed package fails an assertion without the
marker, and the script fails. The line reads
`W9-LOW-U-RED calculated=1048584 unchanged=true: mutation mode, but the
calculated bound is the unmutated U = M + 8, not M + 7 = 1048583: the guard's
price is intact`; the script fails if the run passes or lacks that prefix.

`scripts/deps/echo-edict-relock.mjs` moves `low-u/mutation.lock.json`'s Echo
commit, re-vendors the patch from the new commit (checking its SHA-256 against
Echo's), and runs both steps as part of the relock.

```bash
EDICT_REPO=/path/to/compiler ECHO_REPO=/path/to/echo edict/bounded-read/low-u/mutation.sh
EDICT_REPO=/path/to/compiler ECHO_REPO=/path/to/echo edict/bounded-read/low-u/calibration.sh
```

This is a product-level witness for Ambyte witness W9 and the Jim part of it.
It does not replace Echo's conformance test (flyingrobots/echo#1056): it has no
oracle comparison. The compiler and Echo commits are those of
`../replace-range/edict.toolchain-lock.json`.
