# Continuous Integration

This document owns how Jedit CI decides what to run. The executable rules live in `scripts/ci/` and `.github/workflows/ci.yml`; when this page and those files disagree, the scripts are right and this page is wrong.

## What runs where

| When | Runs |
| --- | --- |
| `git commit` | The quality gate and the typecheck, on the staged tree. |
| `git push` | The same two, on each pushed commit. No tests. |
| Pull request | What the plan selects (see [Planning rules](#planning-rules)). Any base branch counts, so each pull request in a stack is tested against its own base. |
| Push to `main`, a `release/*` pull request, the `full-ci` label, or a manual run with `full` | Everything. |

## Choose a local check

Use `npm run check:sharded` for feedback across all Node shards. After one build, two workers run the CI inventory against the same prebuilt dist. Child output can interleave. Read the final PASS or FAIL lines for shard names and elapsed milliseconds. A build failure stops the command. A shard failure lets the remaining shards finish and returns a nonzero status. Rerun a failing shard with `JEDIT_DIST_PREBUILT=1 npm run ci:shard -- misc-fast` (replace the example name and rebuild first if sources changed). Add `JIM_TEST_CONCURRENCY=4` to run that many of its spec files at once.

To see what CI would run for a branch, use `npm run ci:plan -- --base origin/main --head HEAD --summary`.

Use `npm run check` for full validation. It adds the native Echo tests, the Edict rope tests and the quality gate to the sharded Node tests.

## Jobs

`.github/workflows/ci.yml` runs these jobs:

| Job | Runs |
| --- | --- |
| `plan` | `scripts/ci/changed-shards.mjs` chooses the specs, their shards, and whether the build, the release gate and the heavy jobs run (its `code`, `release_gate` and `heavy` outputs). |
| `static / build` | `npm ci`, the TypeScript build, and the native Echo host; uploads `dist` and the host binary. Skipped when only documentation changed. |
| `test / <shard>` | One job per planned shard, running that shard's selected specs, four files at a time, against the uploaded `dist` with `JEDIT_DIST_PREBUILT=1`. |
| `quality` | `scripts/quality-gate.mjs`, the locale catalog check (`node scripts/gen-i18n.mjs --check`: `src/generated/i18n.ts` must equal what `scripts/gen-i18n.mjs` generates from `translations.json`; regenerate with `node scripts/gen-i18n.mjs`, #541), the bounded-read CI wiring check (`edict/bounded-read/tests/ci-wiring.spec.mjs`), then `scripts/ci/shellcheck.sh` (see [ShellCheck](#shellcheck)). |
| `release-gate / jedit-echo` | The Echo host witness, when the plan requires it. |
| `edict / replace-range package and pure runtime chain` | The pinned Ambyte and Echo package chain for `edict/replace-range`: the authored draft module-pin and inventory-provenance checks, the compiled pure runtime host, the proof harness (`proof-harness.spec.mjs`, with its adversarial regressions) and the rope source, lawpack and runtime cases. Runs on every heavy change. |
| `edict / bounded-read package chain` | The bounded-read chain for `edict/bounded-read` (`package-chain.spec.mjs`): the authored read builds to Echo's retained package and runs through Jim's host and Echo's tick. Split from the job above so the two run in parallel (#670); every command is unchanged. |
| `edict / rope runtime and W9 low-U mutation` | The rope vendor rebuild with the static-bound check, the [observer package](../design/0173-observer-lawpacks.md) verifier reports and byte comparisons, the rope runtime consumer (`cargo test --locked --test consumer` in `edict/replace-range/rope/runtime`, whose committed packages must stay admissible on the pinned Echo), plus two parallel checks, `W9 low-U mutation run (echo#1085 option 3)` (`edict/bounded-read/low-u/mutation.sh`) and its calibration (`calibration.sh`). The mutation run builds the host against a mutated scratch copy of Echo in its own target directory and passes only when the host publishes `ChargeExceedsBound`. The calibration applies a patch that leaves the guard's price intact: its inner run stops after it reads the intact bound `M + 8`, before building the host, and the wrapper exits 0 only on that outcome. Neither touches the normal build or run. |
| `echo / no text intrinsic` | `scripts/ci/echo-no-text-intrinsic.mjs` (#296). For every Echo commit a jedit `Cargo.lock` or the toolchain lock pins, it scans Echo's production sources (every Rust file outside a crate root's own `tests/`, `benches/` or `examples/` target directory, so `build.rs`, nested crates, `xtask/` and module folders under `src` are included, and `packages/*/src` minus test paths; harness crates nested under Echo's top-level `tests/` are test tooling and excluded, but a target-directory file that production code names in `#[path]` or `include!` is scanned; Rust comments and `#[cfg(test)]` items are skipped, while package sources are scanned whole, comments included) and fails on any ReplaceRange, rope, split/join/balance, `Buffer`, TextWindow or `jedit.text` name, including in string literals, where an intrinsic would be named. Zero files scanned also fails. Lexical and path-filtered: it shows the names are absent from the scanned files only. Any other Rust file is skipped only when its parent module declares it and every declaration is `#[cfg(test)]` or sits in a test-only parent, no `#[path]` or `include!` in a scanned file can reach it, and it is not a library, binary or build-script target (#455). A crate whose kept production text invokes a macro (function-like, attribute or derive; string literals excluded) that could declare a module keeps every production-path file scanned, under either proof (#480). A macro is ruled out only when it is a built-in attribute or derive or a standard macro no Echo `macro_rules!` shadows; when it is an Echo `macro_rules!` (bare and not imported from another crate, or through `crate`, `self`, `super`, `$crate` or a workspace package the file does not rebind with a same-name `mod`, an `as` binding or a `use` importing that name from elsewhere (#498)) and no body, following nested calls eight deep, emits `mod`, a `path` attribute or `include!`; or when `scripts/ci/echo-macro-catalogue.json` lists it with a verified reason for every version of its crate the invoking package's own `Cargo.lock` entry depends on and every locked version of the proc-macro crates that expand it. A glob import from another crate (grouped globs included) or an `extern crate` of another crate can shadow a standard macro unless the catalogue lists that crate's complete exports; a derive helper attribute passes only beside its derive and when no `use` imports that name. A built-in derive name counts only when no glob from another crate is in scope and every `use` naming it comes from std, or from this crate or workspace while no `pub use` in the tree re-exports that name (or a glob) from another crate; an external glob is checked before a same-name Echo `macro_rules!` is trusted; a call whose arguments hold `mod`, a `path` attribute or `include!` counts as declaring; string contents cannot open a `macro_rules!`; macro names follow Rust's Unicode identifier rules. Another crate is a root `Cargo.lock` or a manifest dependency key names, or any name bound with `as`; a local path, named or glob, to a name some `pub use` takes from another crate proves nothing. Bare names resolve through the file's `use` items and, via `use super::`, its parents'. An uncatalogued version keeps the crate scanned. A gated `#[path]` module counts as test-only evidence only for the file Rust would load: outside inline modules the path is relative to the declaring file's directory, inside them it adds the inline module names (under the file stem for a file that is not `mod.rs`, a Cargo target root, or `src/lib.rs`, `src/main.rs`, `src/bin/*.rs` or `src/bin/*/main.rs` at its own package's root), and one inside a comment, a string literal, a macro token body or a function body, on an inline module, under an inline module with its own `path` (in its head or as an inner `#![path]`, read with bracket nesting), behind a module head the scan cannot read whole, or written as `cfg_attr(..., path = ...)` (its predicate is not evaluated), proves nothing; a `mod` carrying a `path = ...` attribute (directly or through `cfg_attr`) does not declare the default file; the declaration's attributes are read back from `mod` over its visibility with delimiters balanced, so spacing and order do not matter, and a declaration whose attributes cannot be read does not count, nor does one inside a nested block comment (comments nest) or inside macro tokens (#614), while commented-out attributes and other attributes that merely contain the word `path` do not matter (#527). A rebound workspace package name never matches a catalogue entry by name, including through a glob import that could supply a bare call (#498). A file such a `#[path]` or `include!` reaches is scanned with the files under its module directory, and a crate with an argument the scan cannot resolve (`concat!`) is scanned whole. |
| `echo / jedit-echo-host tests` | `cargo test --locked --no-fail-fast` for `native/jedit-echo-host` at the toolchain lock's Rust (#469), split over four runners by `scripts/ci/host-tests.mjs` because Cargo runs test binaries one after another; `spec/ci-host-tests.spec.mjs` checks the parts cover every target once: the ReplaceRange charge pins (`replace_range_tick`), the schema-2 row runner (`replace_range_rows`), the negative cases and the rest of the host's tests. Tests marked `#[ignore]` need a package another job builds and stay there. Registry and target are cached by `Cargo.lock`; a cold run takes a few minutes. |
| `check` | The aggregate. It fails if plan or quality did not succeed, if the build was neither successful nor skipped under a plan whose `code` output is exactly `false`, if shards or the release gate failed rather than being skipped, or if any of the three Ambyte chain jobs, the Echo no-text-intrinsic gate or the jedit-echo-host tests (the heavy jobs) did not succeed. A heavy job may be skipped only when the plan's `heavy` output is exactly `false`; skipped under any other value, or with no value, fails. |

## Verify authority evidence

Open the workflow run and find the **check** summary. When the planner
selects Node test shards, the job publishes `jim-authority-evidence-<attempt>`.
The artifact contains `authority.json` and its JSON Schema
`authority.schema.json`. The [manifest collector](../../scripts/ci/authority-manifest.ts)
generates that schema from the same runtime definitions it uses to verify
the file. Counts come from runner events.

### What the manifest proves

`jim.authority-evidence/v3` identifies the Git commit that CI checked out.
On pull requests that is normally the proposed merge commit. The build
also records the workflow run and attempt. Inputs identify the pinned
compiler and runtime revisions, Jim source and verifier component digests.
The verifier checks the workspace package against `workspacePackageSha256`. Each planned gate records its
command, outcome, counts and required witnesses. The summary uses
`testTotals` from the saved manifest. These are Node test counts across
the selected shards. The standalone native witness has a separate result.
Rust, compiler and quality jobs still have their own checks.

- The [Node reporter](../../scripts/ci/authority-reporter.ts) takes the
  runner's final summary once. It checks the named Echo tests against the
  witness spec. Ordinary test skips remain in the totals. An absent,
  skipped or failed required witness blocks the evidence check.
- The [native observation](../../scripts/ci/authority-observation.ts) binds
  the six compiler packages and the release to the observer's committed
  basis and evidence. A second process must return the same projection,
  register and evidence. Only opaque identifiers and refusal codes go into
  the manifest. File contents and machine paths stay out. The separate
  `workspace` result binds `bufferId`, `initialHeadId`, `headId`,
  `receiptId`, `commitId`, `packageSha256` and `readingId`. The verifier
  also requires `isolated: true`.
- Missing gate output appears as skipped. Invalid or stale observations
  appear as failed. Both keep the other results visible. The verifier
  rejects unexpected gates, mismatched attempts and incorrect totals.
  Rerun **all jobs** to collect one consistent attempt.

### Check a downloaded report

Use the exact tested checkout with `npm ci` and Node 22.23.1. Supply
`GITHUB_SHA`, `GITHUB_RUN_ID` and `GITHUB_RUN_ATTEMPT` from the trusted
workflow run. Set `JIM_TEST_SHARDS` to the plan's JSON array of shard names
in order and `JIM_RELEASE_GATE` to its `true` or `false` output. Keep the
expected plan independent of the report. With the downloaded manifest
in the repository root, run the following commands.

```sh
node scripts/ci/authority-manifest.ts schema
node scripts/ci/authority-manifest.ts verify authority.json
```

The verifier prints the summary and exits zero only for a matching build
with all required observations passing. Trust the workflow artifact's
origin separately. A schema and consistency check cannot authenticate
a hand-edited report.

### Reproduce Gate E

Gate E runs the [observer witness](../../scripts/ci/native-observer.ts)
against the native host. The standalone proof also rebuilds Jim's six
packages and checks the independent rope program's static budget.

Use a clean Jim checkout with `npm ci`, Node 22.23.1 and rustup. Install
the [locked Rust toolchain](../../edict/replace-range/edict.toolchain-lock.json).
Set `EDICT_REPO` and `ECHO_REPO` to the roots of clean compiler and
runtime checkouts at the commits in that file. Follow the
[local provider check](#check-the-local-jim-provider) for custody and
build output. Run from Jim's root.

```sh
node scripts/ci/native-proof.ts
```

A passing report uses `jim.native-observer-proof/v2`. Without arguments
the native workspace host must open a buffer, replace text and observe the
new head after restart. The observer requires `--jim` alone. Extra arguments
must fail before opening a log. The observer must reject a workspace
operation and a key carrying a patch, then accept the physical key `x` at the original
basis. The projection changes from `abc` to `bc` and the register contains
`a`. Reopening the same realm must recover sequence 1 with the same
basis and evidence. The trace digest is SHA-256 over the UTF-8 encoding
of `JSON.stringify(report.trace)` in emitted key order.
Use the digest to compare reports from trusted runs. A failure exits
nonzero, identifies the failing stage and writes diagnostic details
to standard error. Check the pins and clean
checkout status first, then rerun the named stage.

### Other gate consumers

[The architecture regression suite](https://github.com/flyingrobots/jim/issues/254)
can verify the full plan and consume its named witness outcomes and
`testTotals`. A partial plan cannot stand in for a full release run.
Use the run artifact for counts when review changes the tested commit.

## Shards

`scripts/ci/test-shards.mjs` assigns every spec under `spec/` and `tests/` to exactly one shard by file-name pattern:

| Shard | Scope |
| --- | --- |
| `contract-api` | Contract, codec, observer, operation, and generated API specs. |
| `cycle-proofs` | Cycle proof specs under `tests/`. |
| `echo-authority` | Echo hosting, production text, restart, and release-authority specs. |
| `misc-fast` | Small specs no narrower shard owns. |
| `title-rendering` | Title scene, title screen, mesh, camera, and theme-rendering specs. |
| `workspace-ui` | Workspace launch, editing, browser integration and UI behavior. |

`scripts/ci/shard-partition.mjs` checks that the shards partition the discovered specs: no empty or unknown shard, no spec assigned twice, none assigned but not discovered, none discovered but unassigned. `npm run ci:verify-shards` reports it, and `ci:shard` and `ci:profile` refuse to launch any phase when it fails (#517).

Specs that import compiled modules load them through `spec/dist-helpers.mjs`, so shard jobs never rebuild TypeScript.

## Workflow hardening

The workflow token has `contents: read` only, set once at the top; no job in `ci.yml` widens it. Only the Pages deploy job has a write exception. Every action is pinned to a full commit SHA with its release in a trailing comment (`actions/checkout@<sha> # v6.0.2`), and every checkout sets `persist-credentials: false`, because no later step needs git credentials (#533). `spec/ci-workflow-hardening.spec.mjs` enforces all three. The exception is `.github/workflows/pages.yml` (owner decision, 2026-12-07, #617): its `deploy` job alone also holds `pages: write` and `id-token: write`, the top level stays `contents: read`, and `spec/pages-workflow-hardening.spec.mjs` checks every workflow against the same pin, credential and permission rules. To bump an action, resolve the release tag's commit (`git ls-remote https://github.com/actions/<name>.git 'refs/tags/<tag>^{}'`) and update the SHA and comment together.

## Planning rules

- `main` requires `check` on an up-to-date branch.
- Pushes, `release/*` pull requests, `full-ci` and manual `full` runs run everything: every spec, the release gate and the heavy jobs. The heavy jobs are the three `edict /` chain jobs, `echo / no text intrinsic` and `echo / jedit-echo-host tests`.
- Documentation alone (`docs/`, `LICENSE`, and Markdown outside `.github/`, `native/`, `edict/` and `contracts/`) runs `plan`, `quality` and `check`. No build and no tests, because tests never read documentation.
- Inputs of the heavy jobs and the CI rules themselves run everything: `native/`, `edict/`, `contracts/`, `scripts/ci/`, `ci.yml`, `tsconfig.json`, the package files, and any file the Edict chains load from elsewhere (such as `src/adapters/bounded-read-proof.ts`). A package change that only bumps Bijou runs the heavy jobs and four shards.
- Any other change runs the specs that can reach it. `scripts/ci/blast-radius.mjs` reads every tracked script for the names of other files (imports, `importDist` calls, joined paths, script arguments), then walks from the changed files to the specs that load them. The release gate runs when the host witness loads a changed file.
- A deleted file runs the specs that reached it in the base commit.
- A path that no spec reaches, an ambiguous spelling and an empty or unreadable diff run everything. The graph may select too much; it must not select too little. If a spec loads a file in a way the graph cannot see, name the file in the spec.
- A plan that uses the `echo-authority` shard always includes its required witness spec.
- `plan` and `quality` always run. `edict/bounded-read/tests/ci-wiring.spec.mjs` runs the aggregate step under every combination of result, `heavy` and `code`, so a skip the plan did not order fails the `quality` job.
- Local `npm run check` runs the build, the full test suite, and the quality gate. ShellCheck runs in CI; run `scripts/ci/shellcheck.sh` locally when ShellCheck is installed.

## ShellCheck

`scripts/ci/shellcheck.sh` runs ShellCheck over every tracked shell script and
over the `pre-commit` and `pre-push` launchers that `scripts/install-hooks.sh`
generates, installed into a throwaway repository. A tracked file counts as a
shell script when it ends in `.sh` or its shebang names `bash` or `sh` (Markdown
files are never read, so they are never shell scripts), either
directly (`#!/bin/sh`) or through a plain `env` (`#!/usr/bin/env bash`, with
optional `NAME=value` assignments). An `env` shebang that uses options, quotes,
or escapes (such as `#!/usr/bin/env -S bash -e`) fails the check with a message
naming the file: use a plain shebang or a `.sh` extension. The classifier is
`scripts/ci/lib/shebang.sh`, pinned by `spec/ci-shellcheck-shebang.spec.mjs`.

## Title-scene freeze

Pull requests that change frozen title-scene paths fail in `plan` unless they carry the `title-unfreeze` label. `scripts/ci/frozen-paths.mjs` defines the frozen patterns, and [title-scene-freeze.md](title-scene-freeze.md) records why the surface is frozen and how the freeze ends.

The authored draft checks run the canonical digest vector, transitive repinning,
current/historical inventory provenance regressions, and `draft-modules.mjs
--check`. The standalone historical character-boundary runtime replay is a
manual guarded Docker witness: its retained compiler/provider inputs are not
part of the CI checkout. It is not counted as full ReplaceRange acceptance.

## Check the local Jim provider

Before running `node edict/jim/verify.mts`, run `node scripts/ci/jim-pin.ts`
from a clean Jim checkout. The verifier repeats this preflight before
starting the compiler. Its JSON receipt identifies the three commits and
the Rust toolchain without recording checkout paths.

Use a private bare or no-checkout clone of Echo. Set `JIM_ECHO_ADMIN` to
that clone and `ECHO_REPO` to its only linked worktree, detached at the
Echo commit from `edict/replace-range/edict.toolchain-lock.json`. Keep the
clone's primary checkout unused. Set `EDICT_REPO` to a clean Ambyte checkout
at the lock's Edict commit and `RUST_TOOLCHAIN` to its Rust version. Use
the rustup proxies on PATH. In each Jim worktree create a separate
directory directly under `.build` and set `CARGO_TARGET_DIR` to its
absolute physical path. The preflight checks the manifest bytes,
provider identity, declared Echo dependencies and locked resolutions.
Local Cargo metadata uses the cached dependencies with `--locked --offline`.
If dependencies are missing, provision them before retrying the check.

When provisioning a new private clone, its conductor records custody
once from the Jim root. Never register an existing shared checkout.

```sh
git -C "$JIM_ECHO_ADMIN" config --local --add jim.owner "$(git rev-parse --path-format=absolute --git-common-dir)"
```

The isolated flag covers the registered project, checkout layout and
worker output location. Git cannot detect an unregistered external reader.
The conductor retains the JSON receipt with a separate local record of
the assigned worktree, output directory, remaining budget and final
disposition. Check disk headroom before building and release only owned
outputs after all workers finish. Leave shared checkouts untouched.
GitHub Actions uses the clean, pinned `echo` checkout under its workspace.

## Parallel package checks

Each PR update supersedes earlier CI for that PR. The replacement run reads
the current labels, including full-ci and title-unfreeze. Manual runs and
pushes to main or enhancements have independent concurrency groups.

ReplaceRange and bounded read each use four runners. The proof suites register
each test in one partition. Unassigned cases run in base. Leave JIM_PROOF_PART
unset to run the whole suite locally. The CI registration test compares the
combined names with the local suite, including duplicates. The rope runtime,
mutation, calibration and Jim rebuild each have a separate runner.
The [Jim rebuild](../../edict/jim/verify.mts) verifies the six observer
programs and separately compiles the [anchor law](../../edict/anchors/Transform.edict).
It checks the verifier outcome, exact anchor package bytes and pin. The
native tests run the bounded pure evaluator and reopen a real session.

Every runner verifies its submitted head, uses pinned repositories and checks
all three checkouts for changes. A failed runner fails its matrix. Other
runners finish to report independent failures. The required check still needs
all three matrix results on a heavy plan.

Each job caches `~/.cargo/registry`, `~/.cargo/git` and the shared `runtime-target`. The key holds the runner OS, the toolchain, the exact Ambyte and Echo commits from `edict.toolchain-lock.json` and the hash of every Cargo lock the chain uses; the fallback key keeps the commits and toolchain. The cache only decides what cargo does not have to rebuild: Cargo's own fingerprints still rebuild anything that changed, and no step is skipped on a hit. The W9 mutation scratch target is deliberately outside the cache. `CARGO_INCREMENTAL=0` keeps the cache small.
