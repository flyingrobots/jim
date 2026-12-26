// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// The relock refuses an Echo revision whose provider components are not
// promoted (#472, echo#1336 item 6). Echo answers through
// scripts/component-promotion-status.sh REV: `current` exit 0, `pending`
// exit 3, exit 1 on error (echo#1338, docs/topics/ProviderComponentPromotion.md).
// The Echo checkout here is a throwaway repository whose status script keeps
// that exit contract and reads its answer from the commit; the real script
// computes it from promotion.json. Drift risk: the contract is Echo's
// documented CLI, and the relock reads nothing else from it.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assertPromoted } from '../scripts/deps/echo-edict-relock.mjs';

const STATUS = `#!/usr/bin/env bash
set -euo pipefail
state="$(git show "$1:state")"
case "$state" in current) echo current ;; pending) echo pending; exit 3 ;; *) echo "bad record" >&2; exit 1 ;; esac
`;

function git(cwd, ...args) {
  const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args],
    { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function echoCheckout(t, { script = true } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'relock-promotion-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '-q');
  if (script) {
    mkdirSync(path.join(root, 'scripts'));
    writeFileSync(path.join(root, 'scripts', 'component-promotion-status.sh'), STATUS);
    chmodSync(path.join(root, 'scripts', 'component-promotion-status.sh'), 0o755);
  }
  const commit = (state) => {
    writeFileSync(path.join(root, 'state'), state);
    git(root, 'add', '-A');
    git(root, 'commit', '-q', '-m', state);
    return git(root, 'rev-parse', 'HEAD');
  };
  return { root, commit };
}

test('an Echo revision whose sources changed after the last promotion is refused', (t) => {
  const echo = echoCheckout(t);
  echo.commit('current');
  const pending = echo.commit('pending');
  assert.throws(() => assertPromoted(echo.root, pending),
    new RegExp(`Echo ${pending} has unpromoted provider components`));
});

test('the promotion merge commit is accepted', (t) => {
  const echo = echoCheckout(t);
  echo.commit('pending');
  const promoted = echo.commit('current');
  assert.doesNotThrow(() => assertPromoted(echo.root, promoted));
});

test('a status error refuses the relock rather than passing it', (t) => {
  const echo = echoCheckout(t);
  const broken = echo.commit('garbage');
  assert.throws(() => assertPromoted(echo.root, broken), /promotion status of Echo .* failed/);
});

test('an Echo revision without the status script is refused', (t) => {
  const echo = echoCheckout(t, { script: false });
  const old = echo.commit('current');
  assert.throws(() => assertPromoted(echo.root, old), /component-promotion-status\.sh/);
});
