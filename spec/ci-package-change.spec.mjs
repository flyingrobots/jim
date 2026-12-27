import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { PACKAGE_CHANGE_KINDS as kinds, planChangedShards } from '../scripts/ci/changed-shards.mjs';
import { classifyPackageChange } from '../scripts/ci/package-change.mjs';
import { cleanGitEnv, git as fixtureGit } from './git-fixture-helpers.mjs';

const manifest = 'package.json';
const lock = 'package-lock.json';
const bijou = '@flyingrobots/bijou';
const dependencies = (version, other = '1') => ({ dependencies: { [bijou]: version, other } });
const identity = (version) => ({ version, resolved: 'file:' + version, integrity: 'sha512-' + version });
const packages = (version, other = '1') => ({
  packages: {
    '': dependencies(version, other),
    ['node_modules/' + bijou]: identity(version),
    'node_modules/other': identity(other),
  },
});

function snapshot(cwd, files) {
  const git = (args, input) => execFileSync('git', args, { cwd, input, encoding: 'utf8', env: cleanGitEnv() }).trim();
  const entries = Object.entries(files).map(([path, value]) => {
    const content = typeof value === 'string' ? value : JSON.stringify(value);
    const blob = git(['hash-object', '-w', '--stdin'], content);
    return '100644 blob ' + blob + '\t' + path + '\n';
  });
  return git(['mktree'], entries.join(''));
}

function check(name, before, after, expected) {
  test(name, (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'jim-package-'));
    t.after(() => rmSync(cwd, { recursive: true }));
    fixtureGit(cwd, 'init', '--bare', '--quiet');
    const paths = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    const kind = classifyPackageChange(snapshot(cwd, before), snapshot(cwd, after), paths, cwd, cleanGitEnv());
    assert.equal(kind, expected);
    assert.equal(planChangedShards(paths, { packageChangeKind: kind }).full, expected === kinds.Full);
  });
}

const base = { [manifest]: dependencies('1') };
const bump = { [manifest]: dependencies('2') };
check('Bijou manifest version', base, bump, kinds.BijouOnly);
check('Bijou lock version, resolved and integrity', { [lock]: packages('1') }, { [lock]: packages('2') }, kinds.BijouOnly);
check('unrelated dependency', base, { [manifest]: dependencies('1', '2') }, kinds.Full);
check('mixed manifest', base, { [manifest]: dependencies('2', '2') }, kinds.Full);
check('mixed files', { ...base, [lock]: packages('1') }, { ...bump, [lock]: packages('2', '2') }, kinds.Full);
check('malformed JSON', base, { [manifest]: '{' }, kinds.Full);
check('missing base file', {}, bump, kinds.Full);
check('missing head file', base, {}, kinds.Full);

for (const [name, expected] of [
  [bijou + '-i18n-tools-node', kinds.BijouOnly],
  [bijou + 'x', kinds.Full],
  [bijou + '/node_modules/other', kinds.Full],
  [bijou + '-tui/node_modules/other', kinds.Full],
  [bijou + '-tui\\node_modules\\other', kinds.Full],
  [bijou + '-', kinds.Full],
]) {
  const entry = version => ({ [lock]: { packages: { ['node_modules/' + name]: { version } } } });
  check('lock-only version change at node_modules/' + name, entry('1'), entry('2'), expected);
}

test('package snapshots leave an inherited outer Git directory untouched', t => {
  const outer = mkdtempSync(join(tmpdir(), 'jim-package-outer-'));
  t.after(() => rmSync(outer, { recursive: true }));
  fixtureGit(outer, 'init', '--quiet');
  const state = () => ({
    bare: fixtureGit(outer, 'config', '--local', '--get', 'core.bare'),
    objects: fixtureGit(outer, 'count-objects', '-v'),
  });
  const before = state();
  const env = cleanGitEnv({ GIT_DIR: join(outer, '.git') });
  delete env.NODE_TEST_CONTEXT;
  const result = execFileSync(process.execPath, [
    '--test', '--test-reporter=tap', '--test-name-pattern=^Bijou manifest version$', import.meta.filename,
  ], { env, encoding: 'utf8' });
  assert.match(result, /^# pass 1$/mu);
  assert.deepEqual(state(), before);
});
