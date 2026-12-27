import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { PACKAGE_CHANGE_KINDS as kinds, planChangedShards } from '../scripts/ci/changed-shards.mjs';
import { classifyPackageChange } from '../scripts/ci/package-change.mjs';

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
  const git = (args, input) => execFileSync('git', args, { cwd, input, encoding: 'utf8' }).trim();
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
    execFileSync('git', ['init', '--bare', '--quiet'], { cwd });
    const paths = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    const kind = classifyPackageChange(snapshot(cwd, before), snapshot(cwd, after), paths, cwd);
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
