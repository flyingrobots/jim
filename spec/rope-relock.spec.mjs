import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { git } from './git-fixture-helpers.mjs';
import * as relock from '../scripts/deps/echo-edict-relock.mjs';

const fixture = 'native/jedit-echo-host/tests/fixtures/replace-range-candidate';
const provenance = fixture + '/provenance.json';
const operation = 'edict/replace-range/rope/edict.build-lock.json';
const toolchain = 'edict/replace-range/edict.toolchain-lock.json';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function changedRevision(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'rope-relock-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of [fixture, operation, toolchain]) {
    cpSync(file, path.join(root, file), { recursive: true });
  }
  const read = file => readFileSync(path.join(root, file));
  const json = file => JSON.parse(read(file));
  const pins = json(toolchain);
  pins.echo.commit = 'a'.repeat(40);
  pins.edict.commit = 'b'.repeat(40);
  writeFileSync(path.join(root, toolchain), JSON.stringify(pins));
  const bytes = read(fixture + '/executable-operation-package.cbor');
  return { root, pins, bytes, read, json };
}

test('a revision change invalidates the rope lock until matching bytes refresh both records', t => {
  const { root, pins, bytes, read, json } = changedRevision(t);
  const lock = json(operation);
  const evidence = json(provenance);
  const updated = digest(read(toolchain));
  assert.notEqual(lock.toolchainLockSha256, updated);
  relock.refreshOperation(root, bytes);
  assert.deepEqual(json(operation), { ...lock, toolchainLockSha256: updated });
  evidence.echo.commit = pins.echo.commit;
  evidence.ambyte.commit = pins.edict.commit;
  assert.deepEqual(json(provenance), evidence);
});

test('compiler package drift leaves both records untouched', t => {
  const { root, bytes, read } = changedRevision(t);
  const before = [operation, provenance].map(read);
  bytes[0] ^= 1;
  assert.throws(() => relock.refreshOperation(root, bytes), /locked product package/);
  assert.deepEqual([operation, provenance].map(read), before);
});

test('the relock transaction guards and restores both rope records', () => {
  for (const file of [operation, provenance]) assert.ok(relock.MANAGED_PATHS.includes(file), file);
});

test('a later failure restores both rope records and a dirty record blocks entry', t => {
  const { root, bytes, read } = changedRevision(t);
  const paths = relock.MANAGED_PATHS.filter(file => file === operation || file === provenance);
  const before = [operation, provenance].map(read);
  git(root, 'init', '-q');
  git(root, 'add', operation, provenance);
  git(root, '-c', 'user.email=t@example.com', '-c', 'user.name=t', 'commit', '-qm', 'fixture');
  assert.throws(() => relock.restoringOnFailure(root, paths, () => {
    relock.refreshOperation(root, bytes);
    assert.notDeepEqual(read(operation), before[0]);
    assert.notDeepEqual(read(provenance), before[1]);
    throw new Error('later check failed');
  }), /later check failed/);
  assert.deepEqual([operation, provenance].map(read), before);
  writeFileSync(path.join(root, provenance), 'local change');
  assert.throws(() => relock.restoringOnFailure(root, paths, () => assert.fail()), /managed paths must be clean/);
  assert.equal(read(provenance).toString(), 'local change');
});
