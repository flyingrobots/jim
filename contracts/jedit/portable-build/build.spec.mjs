// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildPortable } from './build.mjs';

// RFC 0002 M1/M3. The required order is authored independently of the compiler.
const order = ['Denied', 'StaleRevision', 'InvalidRange', 'SplitScalar', 'InvalidText', 'Unchanged', 'Applied'];
const profile = 'jedit.text.trial/1';
const root = import.meta.dirname;
const read = (directory, name) => JSON.parse(readFileSync(join(directory, name), 'utf8'));

test.skip('Wesley shape and Ambyte decision reproduce the locked portable closure without a provider', () => {
  const output = buildPortable();
  const lock = read(output, 'portable.lock.json');
  const operation = read(output, 'operation.json');
  assert.deepEqual(operation, {
    profile, operation: 'jedit.text@1.replaceRange',
    limits: { document: 64, replacement: 16, history: 64, window: 16, work: 4096 },
    guards: order, writeBuffers: 1, codec: 'strict-utf8',
  });
  const evidence = read(output, 'compiler.json');
  assert.equal(evidence.wesleyIR, '1.2.0');
  assert.equal(evidence.coreAbi, 'edict.core/v1');
  for (const file of ['core.cbor', 'exports.cbor', 'manifest.cbor', 'closure.cbor', 'guards.edict']) {
    assert.match(lock.artifacts[file], /^sha256:[0-9a-f]{64}$/u);
  }
  assert.deepEqual(lock, read(root, 'portable.lock.json'));
  assert.deepEqual(evidence, read(root, 'compiler.json'));
});

test.skip('a helper importing Echo is refused before lowering even with its new source digest', () => {
  const pin = 'sha256:' + 'a'.repeat(64);
  const helper = 'package jedit.text.guards@1; use target echo.dpo@1 digest "' + pin + '" as adapter;';
  assert.throws(() => buildPortable({ helper }), /forbidden import/u);
});

test.skip('an absent replacement bound fails before lawpack publication', () => {
  const change = (sdl) => sdl.replace(' @bytes(max: 16)', '');
  assert.throws(() => buildPortable({ change }), /ReplacementBytes.*bound/u);
});

test.skip('an unresolved scalar cannot reach the compiler', () => {
  const change = (sdl) => sdl.replace('replacement: ReplacementBytes!', 'replacement: MissingBytes!');
  assert.throws(() => buildPortable({ change }), /MissingBytes/u);
});

test.skip('conflicting nominal type authorities cannot share a coordinate', () => {
  const change = (sdl) => sdl.replace('scalar HeadId', 'scalar BufferId');
  assert.throws(() => buildPortable({ change }), /BufferId|HeadId/u);
});

test.skip('a type-correct change to a refusal tag cannot execute under the selected decision profile', () => {
  // M8, a transitive helper is semantic law even if every type is unchanged.
  const helper = readFileSync(join(root, 'guards.edict'), 'utf8').replace('return 2u32', 'return 1u32');
  assert.throws(() => buildPortable({ helper }), /unsupported Core/u);
});
