#!/usr/bin/env node
// Runs one part of the native host's Rust tests: `node scripts/ci/host-tests.mjs PART`.
// Cargo runs test binaries one after another, so CI gives each part its own runner. Together the
// parts are exactly `cargo test`: the library, binaries, examples, every file in `tests/` and the
// documentation tests. A new test file joins the last part until it is given another.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { REPO_ROOT } from './repo-root.mjs';

const HOST_DIRECTORY = path.join(REPO_ROOT, 'native', 'jedit-echo-host');
const RUST_FILE = '.rs';
const TOOLCHAIN_ENV = 'RUSTUP_TOOLCHAIN';
const LONGEST_TARGET = 'replace_range_rows';
const PART_RULES = Object.freeze([
  { part: 'rows', owns: (target) => target === LONGEST_TARGET },
  { part: 'replace-range', owns: (target) => target.startsWith('replace_range_') },
  { part: 'jim', owns: (target) => target.startsWith('jim_') },
  { part: 'core', owns: () => true },
]);
const CORE_PART = 'core';

export const HOST_TEST_PARTS = Object.freeze(PART_RULES.map(({ part }) => part));

export function hostTestTargets(directory = path.join(HOST_DIRECTORY, 'tests')) {
  return readdirSync(directory)
    .filter((name) => name.endsWith(RUST_FILE))
    .map((name) => name.slice(0, -RUST_FILE.length))
    .sort();
}

/** The arguments of each `cargo test` call a part makes. */
export function hostTestCommands(part, targets = hostTestTargets()) {
  if (!HOST_TEST_PARTS.includes(part)) {
    throw new Error(`unknown host test part: ${part}; use one of ${HOST_TEST_PARTS.join(', ')}`);
  }
  const owned = targets.filter((target) => PART_RULES.find(({ owns }) => owns(target)).part === part);
  const selected = owned.flatMap((target) => ['--test', target]);
  return part === CORE_PART
    ? [['--lib', '--bins', '--examples', ...selected], ['--doc']]
    : [selected];
}

function main(part) {
  if (!process.env[TOOLCHAIN_ENV]) throw new Error(`set ${TOOLCHAIN_ENV} to the pinned toolchain`);
  const manifest = path.join(HOST_DIRECTORY, 'Cargo.toml');
  const statuses = hostTestCommands(part).map((selection) => spawnSync(
    'cargo',
    ['test', '--locked', '--no-fail-fast', '--manifest-path', manifest, ...selection],
    { cwd: REPO_ROOT, stdio: 'inherit' },
  ).status);
  process.exitCode = statuses.every((status) => status === 0) ? 0 : 1;
}

if (process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2]);
}
