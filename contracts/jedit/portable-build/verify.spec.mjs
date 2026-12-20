// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import { strict as assert } from 'node:assert';
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { bufferIdentity, verifyPortable } from './verify.mjs';

const root = import.meta.dirname;
const lockName = 'portable.lock.json';

function retained() {
  assert.ok(existsSync(join(root, lockName)), 'historical lock is not published');
  const lock = JSON.parse(readFileSync(join(root, lockName), 'utf8'));
  const copy = mkdtempSync(join(tmpdir(), 'text-replay-'));
  for (const name of Object.keys(lock.artifacts)) copyFileSync(join(root, name), join(copy, name));
  copyFileSync(join(root, lockName), join(copy, lockName));
  return { lock, copy };
}

test('a display rename preserves the retained ID only inside the shared scope', () => {
  const id = '9a'.repeat(32);
  const registered = { scope: 'shared', key: 'draft', display: 'draft.txt', id };
  assert.equal(bufferIdentity([registered], { ...registered, display: 'notes.txt' }), id);
  assert.throws(() => bufferIdentity([registered], { ...registered, scope: 'other' }), /unregistered/u);
  assert.throws(() => bufferIdentity([registered, { ...registered, id: 'ed'.repeat(32) }], registered),
    /conflict/u);
});

test('offline selection binds each retained artifact and ignores an extra target lock', () => {
  const { lock, copy } = retained();
  const result = verifyPortable(copy, lock.digest);
  assert.equal(result.operation, 'jedit.text@1.replaceRange');
  writeFileSync(join(copy, 'journal.lock.json'), '{}');
  assert.deepEqual(verifyPortable(copy, lock.digest), result);
  assert.throws(() => verifyPortable(copy, 'sha256:' + '0'.repeat(64)), /release/u);
  for (const name of Object.keys(lock.artifacts)) {
    appendFileSync(join(copy, name), '!');
    assert.throws(() => verifyPortable(copy, lock.digest), /mismatch/u);
    copyFileSync(join(root, name), join(copy, name));
  }
  assert.deepEqual(verifyPortable(copy, lock.digest), result);
});

test('absence of the historical helper obstructs selection until its exact bytes return', () => {
  const { lock } = retained();
  const cold = mkdtempSync(join(tmpdir(), 'text-cold-'));
  for (const name of [lockName, ...Object.keys(lock.artifacts).filter((item) => item !== 'guards.edict')]) {
    copyFileSync(join(root, name), join(cold, name));
  }
  assert.throws(() => verifyPortable(cold, lock.digest), /missing.*guards.edict/u);
  copyFileSync(join(root, 'guards.edict'), join(cold, 'guards.edict'));
  assert.deepEqual(verifyPortable(cold, lock.digest), verifyPortable(root, lock.digest));
});

const first = { scope: 'workspace-A', key: 'draft', id: 'ab'.repeat(32) };
const second = { scope: 'workspace-B', key: 'draft', id: 'cd'.repeat(32) };

test('same key in two registered scopes resolves distinct retained IDs', () => {
  const registry = [first, second];
  assert.equal(bufferIdentity(registry, { ...first, id: second.id }), first.id);
  assert.equal(bufferIdentity(registry, { ...second, id: first.id }), second.id);
});

test('the same retained ID cannot name buffers in two scopes', () => {
  const registry = [first, { ...second, id: first.id }];
  assert.throws(() => bufferIdentity(registry, first), /conflict/u);
});

test.skip('a malformed retained ID cannot be coerced to a lowercase hexadecimal string', () => {
  for (const id of [[first.id], { toString: () => first.id }, first.id.toUpperCase(), first.id.slice(1), null]) {
    assert.throws(() => bufferIdentity([{ ...first, id }], first), /invalid retained ID/u);
  }
});

test.skip('every registration is validated before a matching ID is returned', () => {
  for (const entry of [
    { id: second.id }, { scope: second.scope, id: second.id }, { key: second.key, id: second.id },
    { ...second, scope: '' }, { ...second, key: ' ' }, { ...second, id: [second.id] }, Object.create(second),
  ]) {
    assert.throws(() => bufferIdentity([first, entry], first), /invalid/u);
  }
});

test.skip('malformed lookups cannot select an identity even when the same fields are absent on the registration', () => {
  for (const query of [
    {}, { scope: first.scope }, { key: first.key }, { ...first, scope: '' }, { ...first, key: ' ' },
    { ...first, scope: null }, { ...first, key: false }, { ...first, scope: [first.scope] },
    Object.create(first), [], null,
  ]) {
    assert.throws(() => bufferIdentity([{ id: first.id }], query), /invalid coordinates/u);
    assert.throws(() => bufferIdentity([first], query), /invalid coordinates/u);
  }
});
