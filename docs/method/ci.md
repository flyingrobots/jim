# Continuous Integration

This document owns how Jedit CI decides what to run. The executable rules live in `scripts/ci/` and `.github/workflows/ci.yml`; when this page and those files disagree, the scripts are right and this page is wrong.

## Jobs

`.github/workflows/ci.yml` runs these jobs:

| Job | Runs |
| --- | --- |
| `plan` | `scripts/ci/changed-shards.mjs` chooses the test shards, whether the release gate runs and whether the heavy jobs run (its `heavy` output, from `scripts/ci/heavy-paths.mjs`). |
| `static / build` | `npm ci`, the TypeScript build, and the native Echo host; uploads `dist` and the host binary. |
| `test / <shard>` | One job per planned shard, using the uploaded `dist` with `JEDIT_DIST_PREBUILT=1`. |
| `quality` | `scripts/quality-gate.mjs`, the locale catalog check (`node scripts/gen-i18n.mjs --check`: `src/generated/i18n.ts` must equal what `scripts/gen-i18n.mjs` generates from `translations.json`; regenerate with `node scripts/gen-i18n.mjs`, #541), the bounded-read CI wiring check (`edict/bounded-read/tests/ci-wiring.spec.mjs`), then `scripts/ci/shellcheck.sh` (see [ShellCheck](#shellcheck)). |
| `release-gate / jedit-echo` | The Echo host witness, when the plan requires it. |
| `edict / replace-range package and pure runtime chain` | The pinned Ambyte and Echo package chain for `edict/replace-range`: the authored draft module-pin and inventory-provenance checks, the compiled pure runtime host, the proof harness (`proof-harness.spec.mjs`, with its adversarial regressions) and the rope source, lawpack and runtime cases. Runs on every heavy change. |
| `edict / bounded-read package chain` | The bounded-read chain for `edict/bounded-read` (`package-chain.spec.mjs`): the authored read builds to Echo's retained package and runs through Jim's host and Echo's tick. Split from the job above so the two run in parallel (#670); every command is unchanged. |
| `edict / rope runtime and W9 low-U mutation` | The rope vendor rebuild with the static-bound check, the rope runtime consumer (`cargo test --locked --test consumer` in `edict/replace-range/rope/runtime`, whose committed packages must stay admissible on the pinned Echo), then two labelled steps, `W9 low-U mutation run (echo#1085 option 3)` (`edict/bounded-read/low-u/mutation.sh`) and its calibration (`calibration.sh`). The mutation run builds the host against a mutated scratch copy of Echo in its own target directory and passes only when the host publishes `ChargeExceedsBound`. The calibration applies a patch that leaves the guard's price intact: its inner run stops after it reads the intact bound `M + 8`, before building the host, and the wrapper exits 0 only on that outcome. Neither touches the normal build or run. |
| `echo / no text intrinsic` | `scripts/ci/echo-no-text-intrinsic.mjs` (#296). For every Echo commit a jedit `Cargo.lock` or the toolchain lock pins, it scans Echo's production sources (every Rust file outside a crate root's own `tests/`, `benches/` or `examples/` target directory, so `build.rs`, nested crates, `xtask/` and module folders under `src` are included, and `packages/*/src` minus test paths; harness crates nested under Echo's top-level `tests/` are test tooling and excluded, but a target-directory file that production code names in `#[path]` or `include!` is scanned; Rust comments and `#[cfg(test)]` items are skipped, while package sources are scanned whole, comments included) and fails on any ReplaceRange, rope, split/join/balance, `Buffer`, TextWindow or `jedit.text` name, including in string literals, where an intrinsic would be named. Zero files scanned also fails. Lexical and path-filtered: it shows the names are absent from the scanned files only. Any other Rust file is skipped only when its parent module declares it and every declaration is `#[cfg(test)]` or sits in a test-only parent, no `#[path]` or `include!` in a scanned file can reach it, and it is not a library, binary or build-script target (#455). A crate whose kept production text invokes a macro (function-like, attribute or derive; string literals excluded) that could declare a module keeps every production-path file scanned, under either proof (#480). A macro is ruled out only when it is a built-in attribute or derive or a standard macro no Echo `macro_rules!` shadows; when it is an Echo `macro_rules!` (bare and not imported from another crate, or through `crate`, `self`, `super`, `$crate` or a workspace package the file does not rebind with a same-name `mod`, an `as` binding or a `use` importing that name from elsewhere (#498)) and no body, following nested calls eight deep, emits `mod`, a `path` attribute or `include!`; or when `scripts/ci/echo-macro-catalogue.json` lists it with a verified reason for every version of its crate the invoking package's own `Cargo.lock` entry depends on and every locked version of the proc-macro crates that expand it. A glob import from another crate (grouped globs included) or an `extern crate` of another crate can shadow a standard macro unless the catalogue lists that crate's complete exports; a derive helper attribute passes only beside its derive and when no `use` imports that name. A built-in derive name counts only when no glob from another crate is in scope and every `use` naming it comes from std, or from this crate or workspace while no `pub use` in the tree re-exports that name (or a glob) from another crate; an external glob is checked before a same-name Echo `macro_rules!` is trusted; a call whose arguments hold `mod`, a `path` attribute or `include!` counts as declaring; string contents cannot open a `macro_rules!`; macro names follow Rust's Unicode identifier rules. Another crate is a root `Cargo.lock` or a manifest dependency key names, or any name bound with `as`; a local path, named or glob, to a name some `pub use` takes from another crate proves nothing. Bare names resolve through the file's `use` items and, via `use super::`, its parents'. An uncatalogued version keeps the crate scanned. A gated `#[path]` module counts as test-only evidence only for the file Rust would load: outside inline modules the path is relative to the declaring file's directory, inside them it adds the inline module names (under the file stem for a file that is not `mod.rs`, a Cargo target root, or `src/lib.rs`, `src/main.rs`, `src/bin/*.rs` or `src/bin/*/main.rs` at its own package's root), and one inside a comment, a string literal, a macro token body or a function body, on an inline module, under an inline module with its own `path` (in its head or as an inner `#![path]`, read with bracket nesting), behind a module head the scan cannot read whole, or written as `cfg_attr(..., path = ...)` (its predicate is not evaluated), proves nothing; a `mod` carrying a `path = ...` attribute (directly or through `cfg_attr`) does not declare the default file; the declaration's attributes are read back from `mod` over its visibility with delimiters balanced, so spacing and order do not matter, and a declaration whose attributes cannot be read does not count, nor does one inside a nested block comment (comments nest) or inside macro tokens (#614), while commented-out attributes and other attributes that merely contain the word `path` do not matter (#527). A rebound workspace package name never matches a catalogue entry by name, including through a glob import that could supply a bare call (#498). A file such a `#[path]` or `include!` reaches is scanned with the files under its module directory, and a crate with an argument the scan cannot resolve (`concat!`) is scanned whole. |
| `echo / jedit-echo-host tests` | `cargo test --locked --no-fail-fast` for `native/jedit-echo-host` at the toolchain lock's Rust (#469): the ReplaceRange charge pins (`replace_range_tick`), the schema-2 row runner (`replace_range_rows`), the negative cases and the rest of the host's tests. Tests marked `#[ignore]` need a package another job builds and stay there. Registry and target are cached by `Cargo.lock`; a cold run takes a few minutes. |
| `check` | The aggregate. It fails if plan, build or quality did not succeed, if shards or the release gate failed rather than being skipped, or if any of the three Ambyte chain jobs, the Echo no-text-intrinsic gate or the jedit-echo-host tests (the heavy jobs) did not succeed. A heavy job may be skipped only when the plan's `heavy` output is exactly `false`; skipped under any other value, or with no value, fails. |
| `PR Changelog` | A separate workflow (`.github/workflows/pr-changelog.yml`) on every pull request. It runs the section tooling's tests, then fails a description with no valid `## Changelog` section and any edit to `CHANGELOG.md` (see [Changelog entries](#changelog-entries)). |
| `Changelog Ledger` | A separate workflow (`.github/workflows/changelog-ledger.yml`) when a pull request merges: it records the accepted entry on the `changelog-ledger` branch (see [Changelog entries](#changelog-entries)). Not a merge check. |

## Shards

`scripts/ci/test-shards.mjs` assigns every spec under `spec/` and `tests/` to exactly one shard by file-name pattern:

| Shard | Scope |
| --- | --- |
| `contract-api` | Contract, codec, observer, operation, and generated API specs. |
| `cycle-proofs` | Cycle proof specs under `tests/`. |
| `echo-authority` | Echo hosting, production text, restart, and release-authority specs. |
| `misc-fast` | Small specs no narrower shard owns. |
| `title-rendering` | Title scene, title screen, mesh, camera, and theme-rendering specs. |
| `workspace-ui` | Workspace, drawer, key binding, footer, editor, panel, and UI interaction specs. |

`scripts/ci/shard-partition.mjs` checks that the shards partition the discovered specs: no empty or unknown shard, no spec assigned twice, none assigned but not discovered, none discovered but unassigned. `npm run ci:verify-shards` reports it, and `ci:shard` and `ci:profile` refuse to launch any phase when it fails (#517).

Specs that import compiled modules load them through `spec/dist-helpers.mjs`, so shard jobs never rebuild TypeScript.

## Workflow hardening

The workflow token has `contents: read` only, set once at the top; no job in `ci.yml` widens it. Two other workflows hold one named exception each, pinned in `spec/pages-workflow-hardening.spec.mjs`: the Pages deploy job and the changelog ledger's `record` job. Every action is pinned to a full commit SHA with its release in a trailing comment (`actions/checkout@<sha> # v6.0.2`), and every checkout sets `persist-credentials: false`, because no later step needs git credentials (#533). `spec/ci-workflow-hardening.spec.mjs` enforces all three. The first exception is `.github/workflows/pages.yml` (owner decision, 2026-12-07, #617): its `deploy` job alone also holds `pages: write` and `id-token: write`, the top level stays `contents: read`, and `spec/pages-workflow-hardening.spec.mjs` checks every workflow against the same pin, credential and permission rules. To bump an action, resolve the release tag's commit (`git ls-remote https://github.com/actions/<name>.git 'refs/tags/<tag>^{}'`) and update the SHA and comment together.

## Changelog entries

Pull requests do not edit `CHANGELOG.md`. The description's `## Changelog` section holds the entry, as paragraphs or a Markdown list, or `none: <reason>` for a change with no user-visible effect. The PR template carries the section. The `PR Changelog` check fails a missing, empty or malformed section and any edit to `CHANGELOG.md`, except from a `release/*` branch in this repository (not a fork) and from a pull request opened before `EDIT_CUTOFF` in `scripts/changelog_sections.py`. The checker is the default branch's copy, so a pull request cannot weaken the script that judges it.

The release notes come from the entry as accepted at merge, not from the live description. When a pull request merges, the `Changelog Ledger` workflow writes `entries/<merge commit sha>.json` to the `changelog-ledger` branch: the body from the merge event's payload, its SHA-256, the classified section, the pull request number and the merge time. An existing entry is never overwritten, the workflow never pushes to `main`, and it never checks out or runs the pull request's code. Editing the description after the merge therefore changes nothing in the release.

A release pull request, from a `release/*` branch, runs `python3 scripts/changelog_sections.py release <previous-tag> <release-commit> <version> --write` after fetching the ledger branch (`git fetch origin changelog-ledger`). It walks the first-parent line between the two refs, reads each commit's ledger entry (refusing one whose digest does not match its body or that names another commit; the digest catches corruption, not deliberate rewriting), and folds the entries into `CHANGELOG.md`. A pull-request commit with no valid entry fails the release (exit 1, nothing written) unless `--allow-missing` accepts the omission; to repair a missing entry, re-run that merge's `Changelog Ledger` run, which replays the merge-time payload. `--ledger-ref` names another ref for the ledger. The merge setting (merge commit or squash) does not matter: the key is the commit the pull request landed as.

Apart from the Pages deploy job, only that one workflow job holds a write token (`contents: write`, pinned in `spec/pages-workflow-hardening.spec.mjs`); `ci.yml` keeps its read-only token. The `changelog-ledger` branch itself is not yet protected by a ruleset, so a repository writer could rewrite it by hand; protecting it is tracked as a follow-up task, and until then the ledger defeats later description edits, not a deliberate rewrite of the branch.

## Planning rules

- The required GitHub check is `check`.
- Every push (not only to `main`), manual runs with `full`, and pull requests labelled `full-ci` run every shard and the release gate.
- Changes to `.github/`, `scripts/ci/`, the quality gate, TypeScript configuration, or non-Bijou package changes run every shard and the release gate. A package change that only bumps Bijou dependencies runs a narrower compatibility set.
- Contract and generated-contract changes run `contract-api`, `echo-authority`, and the release gate. Echo authority surfaces run `echo-authority`, `workspace-ui`, and the release gate. Workspace, title, and other UI surfaces run their owning shards. Changes under `docs/`, `ARCHITECTURE.md`, and `README.md` run no test shard, because tests never read documentation; other root documents count as unrecognised paths. A changed spec runs its own shard.
- A path the planner does not recognise runs every shard and the release gate.
- Faster, not lighter (E5). The heavy jobs are the three `edict /` chain jobs, `echo / no text intrinsic` and `echo / jedit-echo-host tests`. They are skipped only when every changed path is web (`src/web/`, `src/adapters/web/`, `tests/web-*.spec.mjs`), docs (`docs/`, `README.md`, `ARCHITECTURE.md`) or site (`site/`); the allowlist is in `scripts/ci/heavy-paths.mjs`. Web and site changes run every shard and no release gate; docs changes run no shard. Anything else, an empty or unreadable diff, a path with `.`, `..` or empty segments, a mixed change with one non-light path, and every file of the filter and the gate that reads it (`.github/`, `scripts/ci/`, the quality gate, and the specs that wire them) run the heavy jobs. Build and quality always run. `edict/bounded-read/tests/ci-wiring.spec.mjs` runs the aggregate step under every combination of result and `heavy` value, so a skip counted as success under a heavy plan fails the `quality` job. Add a path to the allowlist only when no heavy job reads it.
- Every plan runs build and quality.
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

## Chain jobs: parallel and cached (#670)

The Ambyte chain is three jobs that run side by side instead of one job that ran end to end (25 minutes on main before the split). Each job repeats the same setup (head check, pinned checkouts, toolchain, `npm ci`), runs its own steps in full, and ends with `Verify authoritative checkouts remain clean` over `jedit`, `edict` and `echo`. `ci-wiring.spec.mjs` binds each moved command to its job, requires that clean step last in every one, and runs `check` under every result and `heavy` value for all three.

Each job caches `~/.cargo/registry`, `~/.cargo/git` and the shared `runtime-target`. The key holds the runner OS, the toolchain, the exact Ambyte and Echo commits from `edict.toolchain-lock.json` and the hash of every Cargo lock the chain uses; the fallback key keeps the commits and toolchain. The cache only decides what cargo does not have to rebuild: Cargo's own fingerprints still rebuild anything that changed, and no step is skipped on a hit. The W9 mutation scratch target is deliberately outside the cache. `CARGO_INCREMENTAL=0` keeps the cache small.
