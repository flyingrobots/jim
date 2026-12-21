// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import { strict as assert } from 'node:assert';
import { profile } from './verify.mjs';

export function checkedOperation(shape) {
  const byName = new Map(shape.types.map((type) => [type.name, type]));
  assert.equal(byName.size, shape.types.length, 'conflicting type owners');
  for (const type of byName.values()) {
    for (const field of type.fields ?? []) {
      for (const slot of [field, ...field.arguments ?? []]) {
        const { base } = slot.type;
        assert.ok(byName.has(base), 'unresolved scalar or type ' + base);
        assert.deepEqual(slot.type, { base, nullable: false, isList: false });
      }
    }
  }
  const type = (name, kind) => {
    const entry = byName.get(name);
    assert.equal(entry?.kind, kind, 'missing or conflicting type owner ' + name);
    return entry;
  };
  const bytes = (name) => {
    const max = type(name, 'SCALAR').directives.bytes?.max;
    assert.ok(Number.isSafeInteger(max) && max > 0, name + ' requires a fixed bound');
    return max;
  };
  for (const name of ['BufferId', 'HeadId', 'ByteOffset']) type(name, 'SCALAR');
  const document = bytes('TextContent');
  const replacement = bytes('ReplacementBytes');
  const { trial } = type('Mutation', 'OBJECT').fields[0].directives;
  const { history, window, work, writes } = trial;
  const limits = { document, replacement, history, window, work };
  assert.deepEqual(limits, { document: 64, replacement: 16, history: 64, window: 16, work: 4096 });
  assert.equal(writes, 1);
  return {
    profile, operation: 'jedit.text@1.replaceRange', limits,
    guards: type('Decision', 'ENUM').enumValues, writeBuffers: writes, codec: 'strict-utf8',
  };
}

export function authoring(operation) {
  const { limits } = operation;
  const type = (name, definition) => ({ coordinate: 'jedit.text@1.' + name, definition });
  const types = [
    type('NodeId', 'Bytes<exact=32>'),
    type('BufferId', 'Nominal<jedit.text@1.NodeId>'),
    type('HeadId', 'Nominal<jedit.text@1.NodeId>'),
    type('TextContent', 'Bytes<max=' + limits.document + '>'),
    type('TrialReplacement', 'Bytes<max=' + limits.replacement + '>'),
  ];
  const constants = Object.entries(limits).map(([name, value]) => ({
    coordinate: 'jedit.text@1.trial_' + name, type: 'U64', value,
  }));
  const resource = (name, value) => ({
    name, coordinate: 'jedit.text.trial.' + name + '/v1', output: name + '.cbor', value,
  });
  return {
    schema: 'edict.lawpack-authoring/v1', id: 'jedit.text', version: '1', acceptedCoreAbi: ['edict.core/v1'],
    dependencies: [], exportsCoordinate: 'jedit.text.exports/v1',
    exports: { types, constants, pureFunctions: [], effects: [], obstructions: [], operationProfiles: {} },
    targetAdapters: [],
    verifier: { class: 'declarative', ruleset: { local: 'rules' } },
    compatibility: { local: 'compatibility' }, conformanceFixtureCorpus: { local: 'fixtures' },
    localResources: [
      resource('rules', { ...operation, offsets: 'unsigned-half-open', normalization: 'none',
        defaults: { who: 'writer', scope: 's', buffer: 'B', incarnation: 1, release: 'L1' } }),
      resource('compatibility', { namespace: 'jedit.text', idBytes: 32, displayIsIdentity: false }),
      resource('fixtures', { content: '41c3a942', start: 2, end: 3, replacement: '', tag: 'SplitScalar' }),
    ],
  };
}
