import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Discovered, not assumed. Treating `process.cwd()` as the repository root
// only holds when tests are launched from the root; run from anywhere else the
// specs silently resolve paths against the wrong tree. Asking git removes the
// hidden harness assumption.
export function discoverRepoRoot(fromDirectory = process.cwd()) {
  const result = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: fromDirectory,
    encoding: 'utf8',
  });
  return result.status === 0 && typeof result.stdout === 'string'
    ? result.stdout.trim()
    : fromDirectory;
}

export const REPO_ROOT = discoverRepoRoot();

const PREBUILT_DIST_ENV = 'JEDIT_DIST_PREBUILT';
const PREBUILT_DIST_ENABLED = '1';
const DIST_MAIN_PATH = path.join(REPO_ROOT, 'dist', 'main.js');

const builder = createDistBuilder(compileDist);

function compileDist() {
  const build = spawnSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  assert.equal(build.status, 0, build.stderr || build.stdout);
}

export function createDistBuilder(compile) {
  let pending;
  function build() {
    if (pending) return pending;
    const attempt = Promise.resolve().then(compile).catch((error) => {
      if (pending === attempt) pending = undefined;
      throw error;
    });
    pending = attempt;
    return attempt;
  }
  function buildSync() {
    compile();
    pending = Promise.resolve();
  }
  return { build, buildSync };
}

export function isPrebuiltDistEnabled() {
  return process.env[PREBUILT_DIST_ENV] === PREBUILT_DIST_ENABLED;
}

export async function ensureDistBuilt() {
  if (isPrebuiltDistEnabled()) {
    assert.ok(existsSync(DIST_MAIN_PATH), `${DIST_MAIN_PATH} should exist when ${PREBUILT_DIST_ENV}=1`);
    return;
  }
  await builder.build();
}

export function ensureDistBuiltSync() {
  if (isPrebuiltDistEnabled()) {
    assert.ok(existsSync(DIST_MAIN_PATH), `${DIST_MAIN_PATH} should exist when ${PREBUILT_DIST_ENV}=1`);
    return;
  }
  builder.buildSync();
}

export async function importDist(...parts) {
  await ensureDistBuilt();
  return import(pathToFileURL(path.join(REPO_ROOT, 'dist', ...parts)).href);
}
