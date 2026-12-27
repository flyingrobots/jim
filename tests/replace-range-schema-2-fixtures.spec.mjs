import { REPO_ROOT } from '../scripts/ci/repo-root.mjs';
import { createHash } from 'node:crypto';
// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// Schema-2 ReplaceRange acceptance fixtures (#389). These checks validate the
// fixture artifact against the frozen schema-1 oracle, Echo's identity vectors
// and an independent codec. No row is executed; nothing here claims the rope runs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { blake3 } from './support/replace-range-schema-2/blake3.mts';
import { decodeCanonicalCbor } from './support/replace-range-schema-2/canonical-cbor.mts';
import { attachmentDigest, contentEdgeId, contentNodeId, hex, OutgoingEdge, slotEdgeId }
  from './support/replace-range-schema-2/content-address-v1.mts';
import { PostState } from './support/replace-range-schema-2/validate-committed.mjs';
import { addUnits, leafUnits, readUnits } from './support/replace-range-schema-2/derived-utf16.mts';
import { registerEditFactTests } from './support/replace-range-schema-2/edit-fact-tests.mjs';
import { exactObservation, unmetReasons as judged } from './support/replace-range-schema-2/judge.mjs';
import { ropeReadBounds } from '../edict/replace-range/tests/rope-lawpack.mjs';
import { checkAtoms, checkCommitted, checkIdentities, checkOracleUnchanged, checkOutcomeBindings, checkRegister }
  from './support/replace-range-schema-2/validate-artifact.mjs';

const ROOT = REPO_ROOT;
const ORACLE_PATH = path.join(ROOT, 'contracts/jedit/lawpacks/replace-range-v1/replace-range-v1.oracle.json');
const ARTIFACT_PATH = path.join(ROOT,
  'contracts/jedit/acceptance/replace-range-schema-2/replace-range-schema-2.fixtures.json');
const TOOLING = path.join(ROOT, 'tests/support/replace-range-schema-2');
// Oracle: the retained oracle file's own sidecar. The file changes with `sourceSet.digestHex`, which hashes
// the host's Cargo files, so a relock moves this pin by an authorized, reviewed rebaseline (DL-0163). The
// frozen invariant is the case corpus below.
const RETAINED_ORACLE_SHA256 = '2126b9c75379d79705f209c623a788f3fa4cbaf68e7e93f982bcadcc263b586b';

// Oracle: DL-0159 "ReplaceRange acceptance across representations", copied by hand.
const COUNTERPARTS = new Set(['head-line-count-overflow', 'malformed-buffer', 'bad-blob-content-hash', 'cyclic-right-endpoint',
  'leaf-ends-inside-codepoint-at-exact-end', 'leaf-exceeds-blob-at-zero', 'leaf-exceeds-blob-at-exact-end',
  'leaf-exceeds-blob-at-internal-boundary', 'leaf-range-start-overflow', 'leaf-range-end-overflow',
  'leaf-extent-u64-max-at-zero', 'rope-utf16-length-overflow', 'branch-height-u32-max-at-zero']);

// Oracle: SHA-256 of `JSON.stringify(oracle.cases)`, equal at the schema-1 merge d8915f3e and now; the 40
// retained cases must never move, whatever the provenance wrapper around them does.
const RETAINED_CASES_SHA256 = 'e7cdde98161af710eac57583783597d0fdecb205710288fccd69251cc2e1af90';

const oracleBytes = readFileSync(ORACLE_PATH);
const oracle = JSON.parse(oracleBytes.toString('utf8'));
const artifact = JSON.parse(readFileSync(ARTIFACT_PATH, 'utf8'));
const MAPPING = new Map(oracle.cases.map((entry) => [entry.id, COUNTERPARTS.has(entry.id) ? 'counterpart' : 'carry']));

function mutated(mutate) {
  const copy = structuredClone(artifact);
  mutate(copy);
  return copy;
}

function row(source, id) {
  return [...source.rows, ...source.additions].find((entry) => entry.id === id);
}

test('BLAKE3 transcription matches the blake3 1.8.7 reference crate across chunk boundaries', () => {
  // Oracle: blake3::hash from the blake3 1.8.7 crate over bytes i % 251, run once and frozen here.
  const vectors = new Map([[0, 'af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262'],
    [1, '2d3adedff11b61f14c886e35afa036736dcd87a74d27b5c1510225d0f592e213'],
    [1023, '10108970eeda3eb932baac1428c7a2163b0e924c9a9e25b35bba72b28f70bd11'],
    [1024, '42214739f095a406f3fc83deb889744ac00df831c10daa55189b5d121c855af7'],
    [1025, 'd00278ae47eb27b34faecf67b4fe263f82d5412916c1ffd97c8cb7fb814b8444'],
    [3073, '7124b49501012f81cc7f11ca069ec9226cecb8a2c850cfe644e327d22d3e1cd3'],
    [4097, '9b4052b38f1c5fc8b1f9ff7ac7b27cd242487b3d890d15c96a1c25b8aa0fb995'],
    [9000, 'e9daa1ff8a19d7618f9721c83a17cffd6976a323aa116d030aac239c98b6a046']]);
  for (const [length, expected] of vectors) {
    assert.equal(hex(blake3(Uint8Array.from({ length }, (_, index) => index % 251))), expected, `length ${length}`);
  }
});

test('ContentAddressV1 transcription reproduces Echo\'s frozen identity vectors', () => {
  // Oracle: echo e5604e0c crates/warp-core/tests/content_address_v1_tests.rs frozen hex.
  const fill = (byte) => new Uint8Array(32).fill(byte);
  const [warp, nodeType, atomType, edgeA, edgeB, low, high] = [3, 7, 2, 6, 8, 4, 5].map(fill);
  const atom = new TextEncoder().encode('new');
  assert.equal(hex(attachmentDigest(atomType, atom)), 'a658effc54ff1c915e9544c327aafaeb65d00a83e99d0c0c9848f3c2aa3bbafc');
  assert.equal(hex(contentNodeId(warp, nodeType, atomType, atom, [])),
    '127c0d47351ee88620bec24603a1b8949610d792f06f913227308ee5c7e47f90');
  assert.equal(hex(contentNodeId(warp, nodeType, atomType, atom, [new OutgoingEdge(edgeA, high)])),
    '322afec5e32a48d3ab373c0b7efbf614bda7cf391d01b726a72c64c753fc5e10');
  assert.equal(hex(contentNodeId(warp, nodeType, atomType, atom,
    [new OutgoingEdge(edgeB, low), new OutgoingEdge(edgeA, high)])),
  'b64b6a4157a7a819c217a9e39a927ce71d13aeeb6d161b4ad266e3489036c6af');
  assert.equal(hex(contentEdgeId(warp, low, edgeA, high)), '76c81ad538b8c6e18a6a93039137a13ad7dc6608d6ba3ce895634fc004787117');
  assert.equal(hex(slotEdgeId(warp, low, edgeA)), 'bd913d145bb0da61dc572cf56a5a4abd442bf295b7020c32aa1de85a3dd70aa2');
});

test('the canonical decoder rejects non-canonical, trailing and duplicate encodings', () => {
  // Oracle: edict.canonical-cbor/v1 rules (shortest heads, sorted unique keys, one value).
  const rejects = [Uint8Array.of(0x18, 0x05), Uint8Array.of(0x00, 0x00),
    Uint8Array.of(0xa2, 0x61, 0x62, 0x00, 0x61, 0x61, 0x00), Uint8Array.of(0xa2, 0x61, 0x61, 0x00, 0x61, 0x61, 0x01)];
  for (const bytes of rejects) assert.throws(() => decodeCanonicalCbor(bytes), undefined, hex(bytes));
  assert.doesNotThrow(() => decodeCanonicalCbor(Uint8Array.of(0xa2, 0x61, 0x61, 0x00, 0x61, 0x62, 0x00)));
});

test('the retained schema-1 case corpus is frozen', () => {
  assert.equal(createHash('sha256').update(JSON.stringify(oracle.cases)).digest('hex'), RETAINED_CASES_SHA256);
  assert.equal(oracle.cases.length, 40);
});

test('the artifact pins the current retained oracle file', () => {
  checkOracleUnchanged(oracleBytes, artifact, RETAINED_ORACLE_SHA256);
  assert.throws(() => checkOracleUnchanged(Buffer.concat([oracleBytes, Buffer.from(' ')]), artifact,
    RETAINED_ORACLE_SHA256), /oracle-unchanged/);
});

test('the register covers every retained id exactly once with DL-0159\'s mapping; additions only supplement', () => {
  checkRegister(artifact, oracle, MAPPING);
  assert.equal(artifact.rows.length, 40);
  assert.ok(artifact.additions.length > 0);
  assert.throws(() => checkRegister(mutated((copy) => copy.rows.pop()), oracle, MAPPING), /register/);
  assert.throws(() => checkRegister(mutated((copy) => { copy.rows[0].mapping = 'counterpart'; }), oracle, MAPPING),
    /register/);
  assert.throws(() => checkRegister(mutated((copy) => { copy.rows[3].status = 'passing'; }), oracle, MAPPING),
    /register/);
  assert.throws(() => checkRegister(mutated((copy) => { copy.additions[0].id = copy.rows[1].id; }), oracle, MAPPING),
    /register/);
  assert.throws(() => checkRegister(mutated((copy) => { row(copy, 'out-of-bounds-range').invocation.endByte = '3'; }),
    oracle, MAPPING), /register/);
});

test('every obstructed row binds the retained semanticCode, a typed outcome, its boundary and precedence', () => {
  checkOutcomeBindings(artifact, oracle);
  const obstructed = artifact.rows.filter((entry) => entry.expected.posture === 'obstructed');
  assert.equal(obstructed.length, 34);
  assert.throws(() => checkOutcomeBindings(mutated((copy) => {
    row(copy, 'stale-basis').retainedSemanticCode = 'generic-refusal';
  }), oracle), /outcome-binding/);
  assert.throws(() => checkOutcomeBindings(mutated((copy) => {
    row(copy, 'branch-truncated-no-op-mask').expected.precedence.competing = ['basis'];
  }), oracle), /outcome-binding/);
  assert.throws(() => checkOutcomeBindings(mutated((copy) => {
    row(copy, 'reversed-range').expected.decidingCheck = 'somewhere';
  }), oracle), /outcome-binding/);
});

test('every content id is its ContentAddressV1 address or a witnessed non-bridge injection', () => {
  checkIdentities(artifact);
  const injected = [...artifact.rows, ...artifact.additions].filter((entry) => entry.admissionWitnesses.length > 0);
  assert.deepEqual(injected.map((entry) => entry.id), ['bad-blob-content-hash', 'cyclic-right-endpoint']);
  for (const entry of injected) {
    assert.ok(entry.admissionWitnesses.every((witness) => witness.expectedOutcome === 'IdentityLawViolation'));
  }
  assert.throws(() => checkIdentities(mutated((copy) => { row(copy, 'cyclic-right-endpoint').admissionWitnesses = []; })),
    /identity/);
  assert.throws(() => checkIdentities(mutated((copy) => { row(copy, 'empty-no-op').basis.buffers[0].key = 'other'; })),
    /identity/);
  assert.throws(() => checkIdentities(mutated((copy) => { copy.profile.edgeTypes.left.label = 'jedit.text.lft'; })),
    /identity/);
  assert.throws(() => checkIdentities(mutated((copy) => {
    const node = row(copy, 'middle-ascii-insert').expected.createdNodes[0];
    node.atomHex = `${node.atomHex.slice(0, -2)}00`;
  })), /identity/);
});

test('cbor-x decodes every declared atom to exactly its declared fact', () => {
  checkAtoms(artifact);
  assert.throws(() => checkAtoms(mutated((copy) => { row(copy, 'whole-buffer-delete').basis.nodes[0].fact = { x: '1' }; })),
    /atoms/);
});

test('committed rows rebuild into a lawful rope with the retained text, sharing and canonical effects', () => {
  checkCommitted(artifact, oracle);
  assert.equal(artifact.rows.filter((entry) => entry.expected.posture === 'committed').length, 6);
  assert.throws(() => checkCommitted(mutated((copy) => { row(copy, 'middle-ascii-insert').text.afterHex = '00'; }),
    oracle), /committed/);
  assert.throws(() => checkCommitted(mutated((copy) => { row(copy, 'cross-leaf-rebalance').expected.effects.reverse(); }),
    oracle), /committed/);
  assert.throws(() => checkCommitted(mutated((copy) => {
    row(copy, 'unicode-replacement').text.mustShareHex.push('aaaa');
  }), oracle), /committed/);
});

const unmetReasons = (entry, observation) => judged(entry, observation, ropeReadBounds);

test('text equality, generic refusal, resource refusal or a Reference pass never satisfies a persistent row', () => {
  for (const entry of [...artifact.rows, ...artifact.additions]) {
    const exact = exactObservation(entry);
    assert.deepEqual(unmetReasons(entry, exact), [], `${entry.id}: the exact observation is the only pass`);
    const refusal = { target: 'persistent-rope', executed: true, evidence: exact.evidence, posture: 'refused' };
    const resource = { ...refusal, posture: 'obstructed', typedOutcome: 'ResourceLimitExceeded', decidingCheck: 'envelope' };
    const textOnly = { ...refusal, posture: entry.expected.posture, textAfterHex: entry.text?.afterHex };
    for (const observation of [refusal, resource, textOnly, { ...exact, target: 'reference' }, { ...exact, executed: false }]) {
      assert.notDeepEqual(unmetReasons(entry, observation), [], `${entry.id} accepted ${JSON.stringify(observation).slice(0, 80)}`);
    }
  }
});

test('the fixture tooling type-checks under the repository compiler options', () => {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'node_modules/typescript/bin/tsc'), '-p',
    path.join(TOOLING, 'tsconfig.json')], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('fixture tooling imports no planner, runtime or authored source, and the validator no builder', () => {
  // Oracle: #389 requires expectations independent of the native planner and of the code they will judge.
  // Every static, side-effect and dynamic import, in either quote style.
  const imports = (file) => [...readFileSync(path.join(TOOLING, file), 'utf8')
    .matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*(['"])([^'"]+)\1|^\s*import\s*(['"])([^'"]+)\3|\bimport\s*\(\s*(['"])([^'"]+)\5/gm)]
    .map((match) => match[2] ?? match[4] ?? match[6]);
  assert.deepEqual(imports('judge.mjs'), ['node:util']);
  assert.ok(imports('validate-committed.mjs').includes('cbor-x'));
  const files = readdirSync(TOOLING).filter((file) => /\.m[jt]s$/.test(file));
  assert.ok(files.length > 10);
  for (const file of files) {
    for (const specifier of imports(file)) {
      assert.match(specifier, /^(?:\.\/[a-z0-9-]+\.m[jt]s|node:[a-z]+|cbor-x)$/, `${file} imports ${specifier}`);
    }
  }
  const independent = ['validate-artifact.mjs', 'validate-committed.mjs', 'validate-basis.mjs', 'judge.mjs',
    'validator-oracle.mjs'];
  const allowed = new Set(['./content-address-v1.mts', './blake3.mts', './canonical-cbor.mts', './validate-committed.mjs',
    './validator-oracle.mjs', './validate-basis.mjs']);
  for (const file of independent) {
    for (const specifier of imports(file).filter((entry) => entry.startsWith('./'))) {
      assert.ok(allowed.has(specifier), `${file} must not import ${specifier}`);
    }
  }
});

test('effects, write set and Buffer update are checked field by field against the created nodes', () => {
  const committed = (copy) => row(copy, 'middle-ascii-insert').expected;
  const mutations = [
    (copy) => { committed(copy).effects.find((effect) => effect.kind === 'EnsureEdge').to = '00'.repeat(32); },
    (copy) => { committed(copy).effects.find((effect) => effect.kind === 'EnsureNode').atomHex = 'a0'; },
    (copy) => { committed(copy).effects.find((effect) => effect.kind === 'ReplaceAtom').atomHex = 'a0'; },
    (copy) => { committed(copy).writeSet.nodes = []; },
    (copy) => { committed(copy).readSet.nodes.push('ff'.repeat(32)); },
    (copy) => { row(copy, 'constructor-4097-bytes').text.leafSizes = [4097]; },
  ];
  for (const mutate of mutations) assert.throws(() => checkCommitted(mutated(mutate), oracle), /committed/);
});

test('an obstructed row\'s read set and its departures from the retained outcome are checked', () => {
  assert.throws(() => checkOutcomeBindings(mutated((copy) => { row(copy, 'stale-basis').expected.readSet.nodes = []; }),
    oracle), /outcome-binding/);
  assert.throws(() => checkOutcomeBindings(mutated((copy) => {
    Object.assign(row(copy, 'reversed-range').expected, { typedOutcome: 'NoOp' });
  }), oracle), /outcome-binding/);
  assert.throws(() => checkOutcomeBindings(mutated((copy) => { row(copy, 'branch-extent-mismatch-at-zero').decision = null; }),
    oracle), /outcome-binding/);
  assert.throws(() => checkOutcomeBindings(mutated((copy) => {
    row(copy, 'rope-utf16-length-overflow').movedObligations = [];
  }), oracle), /outcome-binding/);
});

test('an obstruction observed with a different read set does not satisfy its row', () => {
  const entry = row(artifact, 'stale-basis');
  assert.notDeepEqual(unmetReasons(entry, { ...exactObservation(entry), readSet: { nodes: [], edgeRanges: [] } }), []);
});

test('the judge compares observations structurally, not by property order', () => {
  // Oracle: JSON objects are unordered; an execution may emit fields in any order.
  const entry = row(artifact, 'empty-unicode-insert');
  const exact = exactObservation(entry);
  const reordered = { ...exact, effects: exact.effects.map((effect) => Object.fromEntries(Object.entries(effect).reverse())),
    readSet: Object.fromEntries(Object.entries(exact.readSet).reverse()) };
  assert.deepEqual(unmetReasons(entry, reordered), []);
});

test('invocation ids, additions, witnesses, atom form, write sets and texts are each checked', () => {
  const cases = [
    [checkOutcomeBindings, (copy) => {
      const entry = row(copy, 'stale-basis');
      entry.invocation.basisHeadId = entry.basis.buffers[0].canonicalHead;
    }, /outcome-binding/],
    [checkOutcomeBindings, (copy) => {
      const entry = row(copy, 'foreign-basis');
      entry.invocation.bufferId = entry.basis.buffers[1].bufferId;
    }, /outcome-binding/],
    [checkOutcomeBindings, (copy) => { row(copy, 'rope-utf16-length-overflow').movedObligations[0].owner = ''; },
      /outcome-binding/],
    [(copy) => checkRegister(copy, oracle, MAPPING), (copy) => { copy.additions[0].status = 'passing'; }, /register/],
    [(copy) => checkRegister(copy, oracle, MAPPING), (copy) => { copy.additions[0].target = 'reference'; }, /register/],
    [checkIdentities, (copy) => { row(copy, 'bad-blob-content-hash').admissionWitnesses[0].boundary = 'closure-validation'; },
      /identity/],
    [checkAtoms, (copy) => {
      const node = row(copy, 'empty-unicode-insert').basis.nodes.find((entry) => entry.type === 'Head');
      node.atomHex = node.atomHex.replace(/(6873657175656e6365)00/, '$11800');
    }, /atoms/],
    [checkCommitted, (copy) => { row(copy, 'middle-ascii-insert').expected.writeSet.edgeRanges = []; }, /committed/],
    [checkCommitted, (copy) => { row(copy, 'middle-ascii-insert').text.beforeHex = '61626364'.replace('64', '65'); },
      /committed/],
    [checkCommitted, (copy) => { row(copy, 'shared-head-two-buffers').expected.evidence = []; }, /committed/],
  ];
  for (const [check, mutate, pattern] of cases) {
    assert.throws(() => check(mutated(mutate), oracle), pattern, mutate.toString().slice(0, 80));
  }
});

test('deciding checks, vocabulary, slot retarget, reachability, escapes and required rows are pinned', () => {
  const committed = (copy) => row(copy, 'middle-ascii-insert');
  const cases = [
    [checkOutcomeBindings, (copy) => { row(copy, 'reversed-range').expected.decidingCheck = 'head-decode'; }],
    [checkOutcomeBindings, (copy) => { row(copy, 'cyclic-right-endpoint').expected.typedOutcome = 'NoOp'; }],
    [checkOutcomeBindings, (copy) => {
      Object.assign(row(copy, 'invalid-utf8-replacement').expected, { typedOutcome: 'ResourceLimitExceeded' });
    }],
    [checkOutcomeBindings, (copy) => { copy.profile.outcomes.push('GenericRefusal'); }],
    [checkOutcomeBindings, (copy) => { copy.profile.checkOrder.reverse(); }],
    [checkOutcomeBindings, (copy) => { row(copy, 'stale-basis').expected.evidence = []; }],
    [checkOutcomeBindings, (copy) => { row(copy, 'stale-basis').expected.precedence.deciding = 'no-op'; }],
    [checkOutcomeBindings, (copy) => { copy.additions = copy.additions.filter((entry) => entry.id !== 'leaf-with-edge'); }],
    [checkOutcomeBindings, (copy) => { row(copy, 'branch-height-u32-max-at-zero').movedObligations = []; }],
    [checkAtoms, (copy) => { row(copy, 'reversed-range').basis.nodes[0].fact = { undecodable: 'claimed' }; }],
    [checkCommitted, (copy) => {
      const entry = committed(copy);
      const host = entry.basis.edges.find((edge) => edge.type === 'acceptedHostBasis');
      entry.expected.effects.find((effect) => effect.kind === 'ReplaceEdge').edge = host.id;
    }],
    [checkCommitted, (copy) => {
      const entry = committed(copy);
      entry.expected.reachability.fromBufferAfter = entry.expected.reachability.fromBufferAfter.slice(1);
    }],
  ];
  for (const [check, mutate] of cases) {
    assert.throws(() => check(mutated(mutate), oracle), /outcome-binding|atoms|committed/, mutate.toString().slice(0, 90));
  }
});

test('the canonical decoder orders keys by encoded bytes, so a shorter key sorts first', () => {
  // Oracle: edict.canonical-cbor/v1 sorts map keys by their encoded bytes (length first for text).
  assert.doesNotThrow(() => decodeCanonicalCbor(Uint8Array.of(0xa2, 0x61, 0x7a, 0x00, 0x62, 0x61, 0x61, 0x00)));
  assert.throws(() => decodeCanonicalCbor(Uint8Array.of(0xa2, 0x62, 0x61, 0x61, 0x00, 0x61, 0x7a, 0x00)));
});

test('created edges, edge shapes, field types, basis faults, witnesses and derived fields are checked', () => {
  const ff = 'ff'.repeat(32);
  const created = (copy, id = 'middle-ascii-insert') => row(copy, id).expected.createdNodes;
  const withEdge = (copy, type, kind) => {
    const node = created(copy).find((entry) => entry.type === type);
    node.edges.push({ id: ff, type: kind, to: node.edges[0]?.to ?? created(copy)[0].id });
  };
  const cases = [
    [checkIdentities, (copy) => { created(copy).find((node) => node.edges.length > 0).edges[0].id = ff; }],
    [checkCommitted, (copy) => withEdge(copy, 'Branch', 'left')],
    [checkCommitted, (copy) => withEdge(copy, 'Head', 'acceptedHostBasis')],
    [checkAtoms, (copy) => {
      const buffer = row(copy, 'empty-no-op').basis.nodes.find((node) => node.type === 'Buffer');
      buffer.atomHex = buffer.atomHex.replace('6776657273696f6e00', '6776657273696f6e6130');
      assert.match(buffer.atomHex, /6776657273696f6e6130/);
    }],
    [checkOutcomeBindings, (copy) => {
      const entry = row(copy, 'leaf-exceeds-blob-at-zero');
      entry.basis.nodes.find((node) => node.type === 'Head').fact.byteLength = '3';
    }],
    [checkOutcomeBindings, (copy) => { row(copy, 'reversed-range').invocation.startByte = '0'; }],
    [checkIdentities, (copy) => {
      const entry = row(copy, 'empty-no-op');
      const leaf = entry.basis.nodes.find((node) => node.type === 'Leaf');
      entry.admissionWitnesses.push({ ...row(copy, 'bad-blob-content-hash').admissionWitnesses[0],
        effect: { node: leaf.id }, contentAddress: leaf.id });
    }],
    [(copy) => checkRegister(copy, oracle, MAPPING), (copy) => { copy.additions.push(copy.additions[0]); }],
    [checkOutcomeBindings, (copy) => { row(copy, 'reversed-range').expected.precedence.competing = ['counters']; }],
    [checkOutcomeBindings, (copy) => {
      row(copy, 'stale-basis').movedObligations.push({ surface: 'nowhere', obligation: 'x', owner: 'y', status: 'z' });
    }],
    [checkOutcomeBindings, (copy) => { row(copy, 'middle-ascii-insert').movedObligations = []; }],
    [checkCommitted, (copy) => { row(copy, 'middle-ascii-insert').expected.headAfter.fact.sequence = '9'; }],
    [checkCommitted, (copy) => { row(copy, 'middle-ascii-insert').expected.reachability.sharedWithBasisHead = []; }],
    [checkCommitted, (copy) => { row(copy, 'middle-ascii-insert').expected.reachability.supersededFromBasisHead = []; }],
    [(copy) => checkRegister(copy, oracle, MAPPING), (copy) => { copy.retainedOracle.caseCount = 39; }],
    [(copy) => checkRegister(copy, oracle, MAPPING), (copy) => { copy.rows[2].retainedCaseIndex = 7; }],
  ];
  for (const [check, mutate] of cases) {
    assert.throws(() => check(mutated(mutate), oracle), /outcome-binding|atoms|committed|identity|register/,
      mutate.toString().slice(0, 100));
  }
});

test('an obstructed observation that writes anything does not satisfy its row', () => {
  const entry = row(artifact, 'stale-basis');
  const exact = exactObservation(entry);
  for (const extra of [{ writeSet: { nodes: ['00'] } }, { textAfterHex: '00' }, { patch: 'derived' }]) {
    assert.notDeepEqual(unmetReasons(entry, { ...exact, ...extra }), [], JSON.stringify(extra));
  }
});

test('the canonical decoder keeps a leading U+FEFF in text', () => {
  // Oracle: RFC 8949 text strings are exact UTF-8 bytes; a BOM is content, not encoding metadata.
  assert.doesNotThrow(() => decodeCanonicalCbor(Uint8Array.of(0x63, 0xef, 0xbb, 0xbf)));
});

test('an obstruction must report an empty write set and no patch', () => {
  const entry = row(artifact, 'stale-basis');
  const { writeSet, patch, ...silent } = exactObservation(entry);
  assert.deepEqual([writeSet.nodes, patch], [[], 'none']);
  assert.notDeepEqual(unmetReasons(entry, silent), []);
});

// #296 ruling: the recorded read set is a lower bound, and the observed reads stay within the envelope.
test('a read set that adds reads within the envelope satisfies its row', () => {
  for (const id of ['middle-ascii-insert', 'stale-basis']) {
    const entry = row(artifact, id);
    const exact = exactObservation(entry);
    const wider = { ...exact, readSet: { nodes: [...exact.readSet.nodes, 'ab'.repeat(32)],
      edgeRanges: [...exact.readSet.edgeRanges, { from: 'ab'.repeat(32), type: 'left' }] } };
    assert.deepEqual(unmetReasons(entry, wider), [], id);
  }
});

test('a read set that omits a recorded read does not satisfy its row', () => {
  const entry = row(artifact, 'middle-ascii-insert');
  const exact = exactObservation(entry);
  const missingNode = { ...exact, readSet: { ...exact.readSet, nodes: exact.readSet.nodes.slice(1) } };
  const missingRange = { ...exact, readSet: { ...exact.readSet, edgeRanges: exact.readSet.edgeRanges.slice(1) } };
  assert.match(unmetReasons(entry, missingNode).join(), /omits a recorded read/);
  assert.match(unmetReasons(entry, missingRange).join(), /omits a recorded read/);
});

test('a read set beyond the closure envelope does not satisfy its row', () => {
  const entry = row(artifact, 'middle-ascii-insert');
  const exact = exactObservation(entry);
  const extra = Array.from({ length: ropeReadBounds.maxReadNodes }, (_, index) => index.toString(16).padStart(64, '0'));
  const wide = { ...exact, readSet: { ...exact.readSet, nodes: [...exact.readSet.nodes, ...extra] } };
  const deep = { ...exact, closureDepth: ropeReadBounds.maxClosureDepth + 1 };
  assert.match(unmetReasons(entry, wide).join(), /exceeds the closure envelope/);
  assert.match(unmetReasons(entry, deep).join(), /exceeds the closure envelope/);
});

// Intermediate v1 envelope (#296 decision): at most 4,201 inserted bytes.
const MAX_INSERTED_BYTES = 4201;

test('an addition inserting more than the envelope expects a classified envelope refusal', () => {
  const over = artifact.additions.filter((entry) => entry.invocation.replacementHex.length / 2 > MAX_INSERTED_BYTES);
  assert.deepEqual(over.map((entry) => entry.id).sort(),
    ['constructor-8193-bytes', 'constructor-8194-bytes', 'equal-content-new-leaves']);
  for (const entry of over) {
    assert.equal(entry.expected.typedOutcome, 'ResourceLimitExceeded', entry.id);
    assert.equal(entry.expected.decidingCheck, 'envelope', entry.id);
    assert.deepEqual(entry.expected.effects, [], entry.id);
  }
  for (const entry of artifact.rows) {
    assert.notEqual(entry.expected.typedOutcome, 'ResourceLimitExceeded', `${entry.id} is retained and inside the envelope`);
  }
});

registerEditFactTests(artifact, oracle, unmetReasons);

const overflowId = 'rope-utf16-length-overflow';
const committed = oracle.cases.filter(({ terminal }) => terminal.posture === 'committable');
assert.equal(committed.length, 6);
for (const { id, terminal } of committed) {
  test(`derived UTF-16: ${id}`, () => {
    const fixture = row(artifact, id);
    const state = new PostState(fixture);
    const [root] = state.child(fixture.expected.headAfter.id, 'root');
    assert.equal(readUnits(state, root), BigInt(terminal.result.utf16Length));
  });
}

test(`derived UTF-16: ${overflowId}`, () => {
  const retained = oracle.cases.find(({ id }) => id === overflowId);
  const max = 0xffff_ffff_ffff_ffffn;
  assert.equal(addUnits(max - 1n, 1n), max);
  assert.throws(() => addUnits(max, leafUnits(new TextEncoder().encode('x'))),
    { name: 'RangeError', message: retained.terminal.semanticCode });
});

test('derived UTF-16 counts a leading BOM and both surrogate units', () => {
  assert.equal(leafUnits(new TextEncoder().encode('\uFEFF😀')), 3n);
});

for (const id of [...committed.map((entry) => entry.id), overflowId]) {
  test(`derived UTF-16 link: ${id}`, () => {
    const moved = row(artifact, id).movedObligations.find((entry) => entry.surface === 'utf16-derived-reading');
    assert.equal(moved.owner, `tests/replace-range-schema-2-fixtures.spec.mjs#derived UTF-16: ${id}`);
    assert.equal(moved.status, 'covered by derived reading fixture');
  });
}
