// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const artifacts = [
  'closure.cbor', 'compatibility.cbor', 'core.cbor', 'exports.cbor', 'fixtures.cbor', 'guards.edict',
  'identities.json', 'lawpack.json', 'manifest.cbor', 'model.graphql', 'operation.json', 'replace.edict',
  'rules.cbor', 'shape.json',
].sort();

export const profile = 'jedit.text.trial/1';
export const hash = (bytes) => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
export const serialize = (value) => JSON.stringify(value, null, 2) + '\n';

function read(root, name) {
  try {
    return readFileSync(join(root, name));
  } catch (cause) {
    throw new Error('missing portable support ' + name, { cause });
  }
}

function locked(files) {
  const body = { profile, artifacts: files };
  return { ...body, digest: hash(JSON.stringify(body)) };
}

export function lockPortable(root) {
  return locked(Object.fromEntries(artifacts.map((name) => [name, hash(read(root, name))])));
}

export function verifyPortable(root, expectedDigest) {
  const raw = read(root, 'portable.lock.json').toString('utf8');
  const lock = JSON.parse(raw);
  if (!isDeepStrictEqual(Object.keys(lock.artifacts), artifacts)
    || raw !== serialize(locked(lock.artifacts))
    || lock.digest !== expectedDigest) {
    throw new Error('portable release mismatch');
  }
  const loaded = new Map();
  for (const name of artifacts) {
    const bytes = read(root, name);
    if (hash(bytes) !== lock.artifacts[name]) throw new Error('artifact mismatch ' + name);
    loaded.set(name, bytes);
  }
  return JSON.parse(loaded.get('operation.json').toString('utf8'));
}

// A display name and caller-supplied identifier never participate in lookup.
export function bufferIdentity(registry, { scope, key }) {
  const entries = registry.filter((item) => item.scope === scope && item.key === key);
  if (entries.length === 0) throw new Error('unregistered scope or key');
  const [{ id }] = entries;
  if (entries.length !== 1 || !/^[a-f0-9]{64}$/u.test(id)
    || registry.filter((item) => item.id === id).length !== 1) {
    throw new Error('identity conflict');
  }
  return id;
}
