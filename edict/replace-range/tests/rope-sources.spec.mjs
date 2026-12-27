import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { octetsSource } from './octets-source.mjs';
import { pinnedRopeSources, ropeModules, ropeSourceRoot } from './rope-modules.mjs';

function checkedIn(file) {
  return readFileSync(path.join(ropeSourceRoot, file), 'utf8');
}

test('the octet tables are exactly the generated source', () => {
  assert.equal(checkedIn('Octets.edict'), octetsSource());
});

test('every rope module import is pinned to its dependency digest', () => {
  for (const [file, pinned] of pinnedRopeSources()) {
    assert.equal(checkedIn(file), pinned, `${file} carries a stale module pin`);
  }
});

test('every rope module declares the coordinate the closure names', () => {
  for (const { file, coordinate } of ropeModules) {
    assert.match(checkedIn(file), new RegExp(`^(?://.*\\n)*package ${coordinate.replace(/[.@]/g, '\\$&')};`));
  }
});

const FIXTURES = path.join(ropeSourceRoot, '..', '..', '..', '..', 'contracts', 'jedit', 'acceptance',
  'replace-range-schema-2', 'replace-range-schema-2.fixtures.json');

function declaredIds(source) {
  const ids = new Map();
  for (const [, name, bytes] of source.matchAll(/fn (\w+)\(\) -> Id \{ return b"((?:\\x[0-9a-f]{2}){32})"; \}/g)) {
    ids.set(name, bytes.replaceAll('\\x', ''));
  }
  return ids;
}

test('every identity type id is the fixture profile id for its label', () => {
  const { profile } = JSON.parse(readFileSync(FIXTURES, 'utf8'));
  const ids = declaredIds(checkedIn('Identity.edict'));
  const expected = new Map();
  for (const kind of ['Buffer', 'Head', 'Branch', 'Leaf']) {
    const stem = kind[0].toLowerCase() + kind.slice(1);
    expected.set(`${stem}Type`, profile.nodeTypes[kind].id);
    expected.set(`${stem}AtomType`, profile.atomTypes[kind].id);
  }
  for (const edge of ['canonicalHead', 'root', 'anchor', 'left', 'right']) {
    expected.set(`${edge}Edge`, profile.edgeTypes[edge].id);
  }
  assert.deepEqual(new Map([...ids].sort()), new Map([...expected].sort()));
});

test('the jedit.text@2 lawpacks are exactly the generated documents', async () => {
  const { basisReadLawpackText, ropeLawpackText } = await import('./rope-lawpack.mjs');
  const rope = (file) => readFileSync(path.join(ropeSourceRoot, '..', file), 'utf8');
  assert.equal(rope('edict.lawpack.json'), ropeLawpackText());
  assert.equal(rope('basis-read.lawpack.json'), basisReadLawpackText());
});

// A branch's outgoing edge set (left and right) is a schema fact, not an envelope limit.
const BRANCH_EDGES = 2;
// Proposal.edict's emission segment: walk positions per segment of its repeat check.
const EMIT_SEGMENT = 16;
// A Head closure follows the root, left and right edge types.
const CLOSURE_EDGE_TYPES = 3;

test('every fold and list bound in the rope source is an envelope constant', async () => {
  const { envelope } = await import('./rope-lawpack.mjs');
  const height = envelope.maxWorkHeight;
  const allowedFolds = new Set([height + 1, 2 * height + 2, envelope.maxNoOpLeaves, envelope.maxFreshNodes, envelope.maxCreatedLeaves,
    // The flat cut's F(h) = 2h + 4(h + 1) at the envelope height.
    2 * envelope.maxTreeHeight + 4 * (envelope.maxTreeHeight + 1),
    envelope.maxCreatedBranches, envelope.maxEmittedNodes,
    envelope.maxArenaNodes]);
  // Bounds owned by one module only, so they cannot leak into another loop.
  const ownFolds = {
    // The fresh-node walk: the root plus two children per fresh branch.
    'Rope.edict': [2 * envelope.maxCreatedBranches + 1],
    // Emission's repeat check, segmented (echo#1123): the scan in segment k
    // needs at most k * EMIT_SEGMENT steps, up to the fresh-branch capacity.
    'Proposal.edict': Array.from({ length: envelope.maxCreatedBranches / EMIT_SEGMENT }, (_, k) => (k + 1) * EMIT_SEGMENT),
  };
  const allowedLists = new Set([height, envelope.maxArenaNodes, envelope.maxFreshNodes, envelope.maxClosureNodes, envelope.maxClosureOccurrences,
    envelope.maxClosureEdges, BRANCH_EDGES, CLOSURE_EDGE_TYPES, envelope.maxCreatedLeaves,
    envelope.maxCreatedBranches, envelope.maxEmittedNodes, 256]);
  for (const { file } of ropeModules) {
    const source = checkedIn(file);
    for (const [, bound] of source.matchAll(/fold\([^;]*?, (\d+)u64\)/g)) {
      assert.ok(allowedFolds.has(Number(bound)) || (ownFolds[file] ?? []).includes(Number(bound)),
        `${file} folds ${bound} times`);
    }
    for (const [, bound] of source.matchAll(/, max=(\d+)>/g)) {
      assert.ok(allowedLists.has(Number(bound)), `${file} bounds a list at ${bound}`);
    }
  }
});

test('emission checks a repeated id against the kept ids of one kind, never 144 by 144', async () => {
  const { envelope } = await import('./rope-lawpack.mjs');
  const source = checkedIn('Proposal.edict');
  // echo#1123: the 144-by-144 scan was 54% of the runtime charge.
  assert.doesNotMatch(source, new RegExp(`seenStep, ${envelope.maxEmittedNodes}u64`));
  assert.match(source, new RegExp(`leafSeenStep, ${envelope.maxCreatedLeaves}u64`));
  // Nine segments of EMIT_SEGMENT walk positions cover every emitted node.
  const segments = [...source.matchAll(new RegExp(`, emit\\d+, ${EMIT_SEGMENT}u64\\)`, 'g'))];
  assert.equal(segments.length * EMIT_SEGMENT, envelope.maxEmittedNodes);
  // In rising order: segment k must scan at least the 16k ids kept before it.
  const order = [...source.matchAll(new RegExp(`, (emit\\d+), ${EMIT_SEGMENT}u64\\)`, 'g'))].map((m) => Number(m[1].slice(4)));
  order.forEach((bound, k) => assert.ok(bound >= Math.min((k + 1) * EMIT_SEGMENT, envelope.maxCreatedBranches),
    `segment ${k + 1} scans ${bound}`));
  for (let k = 1; k * EMIT_SEGMENT <= envelope.maxCreatedBranches; k += 1) {
    assert.match(source, new RegExp(`fn emit${k * EMIT_SEGMENT}Live\\(s: Emit\\)[^}]*seenStep, ${k * EMIT_SEGMENT}u64\\)`));
  }
});

test('the edit schedule is verified row by row, with no closure read and no discovery (#432)', () => {
  const intent = checkedIn('ReplaceRange.edict');
  assert.doesNotMatch(intent, /text\.closure\(/);
  assert.match(
    intent,
    /require input\.schedule\.version == closure\.scheduleVersion\(\) else text\.ClosureInsufficient\(\{ check: b"closure-validation" \}\);/,
  );
  const source = checkedIn('Closure.edict');
  // Every branch row is authenticated over its stated child ids, expanded or not.
  const branch = source.match(/fn branchNode\(.*?\n\}/s)[0];
  assert.match(branch, /to: r\.left \}, \{ edgeType: ids\.rightEdge\(\), to: r\.right \}/);
  assert.match(branch, /else if id != r\.nodeId then rope\.identityFault\(\)\n/);
  assert.match(branch, /rowOf\(s\.closure, left\.node\)\.nodeId == r\.left && rowOf\(s\.closure, right\.node\)\.nodeId == r\.right/);
  // Every edge row is the root or a child of an expanded occurrence, and every occurrence is used.
  assert.match(source, /listLen\(c\.edges\) == edges && loaded\.k == max\(listLen\(c\.occurrences\), 1u64\)/);
});

test('each schedule loop is bounded by the list it walks (#432)', () => {
  const source = checkedIn('Closure.edict');
  const max = (name) => Number(source.match(new RegExp(`${name}: List<\\w+(?:\\.\\w+)?, max=(\\d+)>`))[1]);
  // verifyStep consumes one edge row per round, so it covers the whole edge list.
  assert.equal(Number(source.match(/fold\(initial, verifyStep, (\d+)u64\)/)[1]), max('edges'));
  // checkStep visits one arena position per round, and positions are edge rows.
  assert.equal(Number(source.match(/fold\(\{ arena, next: 0u64, fault: shapeFault \}, checkStep, (\d+)u64\)/)[1]), max('edges'));
  assert.equal(max('stored'), max('edges'));
  // Each expanded occurrence after the Head owns two edge rows and the root owns one.
  assert.ok(2 * (max('occurrences') - 1) + 1 <= max('edges'));
});

test('a helper builds only the alternative its if selects', () => {
  // An evaluator runs every let, and a static charge sums them: computing both
  // alternatives before choosing one charged both.
  const plan = checkedIn('Plan.edict').match(/fn construct\(.*?\n\}/s)[0];
  assert.doesNotMatch(plan, /let (rewrite|fresh) =/);
  const leafBytes = checkedIn('Proposal.edict').match(/fn leafBytes\(.*?\n\}/s)[0];
  assert.doesNotMatch(leafBytes, /let (stored|piece) =/);
  const atomOf = checkedIn('Proposal.edict').match(/fn atomOf\(.*?\n\}/s)[0];
  assert.doesNotMatch(atomOf, /let bytes =/);
  const flat = checkedIn('Flat.edict');
  assert.doesNotMatch(flat.match(/fn joinDownStep\(.*?\n\}/s)[0], /let base =/);
  assert.doesNotMatch(flat.match(/fn joinUpStep\(.*?\n\}/s)[0], /let (result|rebuilt) =/);
  const build = checkedIn('Build.edict');
  assert.doesNotMatch(build.match(/fn compareStepLive\(.*?\n\}/s)[0], /let leaf =/);
  assert.doesNotMatch(build.match(/fn fb2\(.*?\n\}/s)[0], /let (left|right) =/);
});

test('a comparison that finds a difference is never a closure fault', () => {
  // jedit#430: the comparison stops at the first difference, short of the end.
  const sameBytes = checkedIn('Build.edict').match(/fn sameBytes\(.*?\n\}/s)[0];
  assert.match(sameBytes, /if !final\.equal \|\| final\.pos == end then final\.fault else rope\.closureFault\(\)/);
});

test('every rope module targets the echo.dpo@2 profile the lawpack adapter pins', () => {
  const pins = JSON.parse(readFileSync(path.join(ropeSourceRoot, '..', 'echo-dpo-2-profile.json'), 'utf8'));
  for (const { file } of ropeModules) {
    for (const [, id, digest] of checkedIn(file).matchAll(/^use target (\S+) digest "([^"]+)" as /gm)) {
      assert.equal(id, pins.profile.id, `${file} targets ${id}`);
      assert.equal(digest, pins.profile.digest, `${file} pins a stale ${id} digest`);
    }
  }
});

test('the intent bumps Buffer.version against the digest of the atom it read', () => {
  const intent = checkedIn('ReplaceRange.edict');
  assert.match(intent, /echo\.attachmentValueDigest\(ids\.bufferAtomType\(\), bufferAtom\)/);
  assert.match(intent, /text\.replaceAtom\(/);
  assert.match(intent, /version: \w+/);
});

const lawpackDocument = () => JSON.parse(readFileSync(path.join(ropeSourceRoot, '..', 'edict.lawpack.json'), 'utf8'));

test('every declared read failure carries the authority class of the Echo failure it maps to', async () => {
  const { decode } = await import('cbor-x');
  const pins = JSON.parse(readFileSync(path.join(ropeSourceRoot, '..', 'echo-dpo-2-profile.json'), 'utf8'));
  const catalog = decode(Buffer.from(pins.intrinsicCatalogHex, 'hex'));
  const { lawpack } = lawpackDocument();
  const adapter = lawpack.targetAdapters[0];
  for (const effect of lawpack.exports.effects) {
    const binding = adapter.effectImplementations[effect.coordinate];
    const echoFailures = catalog.intrinsics[binding.targetIntrinsic].effectFailures ?? {};
    for (const [name, declared] of Object.entries(effect.effectFailures)) {
      const echoName = binding.failureMappings[name];
      assert.equal(declared.authorityClass, echoFailures[echoName].authorityClass, `${effect.coordinate}.${name}`);
    }
  }
});

test('every authored failure arm maps to an obstruction of the failure\'s authority class', () => {
  const { lawpack } = lawpackDocument();
  const obstructionClass = new Map(lawpack.exports.obstructions.map((item) => [item.coordinate.split('.').pop(), item.authorityClass]));
  const intent = checkedIn('ReplaceRange.edict');
  for (const [, effect, arms] of intent.matchAll(/text\.(\w+)\([^;]*?\)\s*else\s*\{([^}]*)\}/gs)) {
    const failures = lawpack.exports.effects.find((item) => item.coordinate.endsWith(`.${effect}`)).effectFailures;
    for (const [, failure, obstruction] of arms.matchAll(/(\w+)\(\w+\) => text\.(\w+)/g)) {
      assert.equal(obstructionClass.get(obstruction), failures[failure].authorityClass, `${effect}.${failure} => ${obstruction}`);
    }
  }
});

// Echo's effect-profile ceilings for a footprint law (authored-operation-effects.md, Footprint law).
const ECHO_LAW_CEILINGS = Object.freeze({ max_reads: 4096, max_writes: 256, max_range_edges: 65536 });

test('both lawpacks keep their footprint laws within Echo\'s ceilings', async () => {
  const { decode } = await import('cbor-x');
  for (const file of ['edict.lawpack.json', 'basis-read.lawpack.json']) {
    const { lawpack } = JSON.parse(readFileSync(path.join(ropeSourceRoot, '..', file), 'utf8'));
    const config = lawpack.localResources.find((item) => item.name === 'echo-config').value;
    const law = decode(Buffer.from(config.footprintLaw.$edictBytes, 'hex'));
    for (const [count, ceiling] of Object.entries(ECHO_LAW_CEILINGS)) {
      assert.ok(law[count] <= ceiling, `${file} ${count} ${law[count]} > ${ceiling}`);
    }
  }
});

// Echo's derivation checks every edge it reads at a touched node against the
// package's graph schema, so a Buffer's acceptedHostBasis edge must be
// declared, or every committed edit ends in SchemaViolation.
test('the graph schema declares every node and edge type of every fixture basis', async () => {
  const { Decoder } = await import('cbor-x');
  const decoder = new Decoder({ mapsAsObjects: false });
  const artifact = JSON.parse(readFileSync(FIXTURES, 'utf8'));
  const { profile } = artifact;
  for (const file of ['edict.lawpack.json', 'basis-read.lawpack.json']) {
    const { lawpack } = JSON.parse(readFileSync(path.join(ropeSourceRoot, '..', file), 'utf8'));
    const config = lawpack.localResources.find((item) => item.name === 'echo-config').value;
    const schema = decoder.decode(Buffer.from(config.graphSchema.$edictBytes, 'hex'));
    const hexKeys = (map) => new Set([...map.keys()].map((key) => Buffer.from(key).toString('hex')));
    const nodeTypes = hexKeys(schema.get('node_types'));
    const edgeTypes = hexKeys(schema.get('edge_types'));
    for (const row of [...artifact.rows, ...artifact.additions]) {
      for (const node of row.basis.nodes) {
        assert.ok(nodeTypes.has(profile.nodeTypes[node.type].id), `${file}: ${row.id} node type ${node.type}`);
      }
      for (const edge of row.basis.edges) {
        assert.ok(edgeTypes.has(profile.edgeTypes[edge.type].id), `${file}: ${row.id} edge type ${edge.type}`);
      }
    }
  }
});

// Echo's derivation also checks every edge it reads at a touched node against
// the footprint law: acceptedHostBasis must be a readable range, never a write.
test('the footprint law reads every fixture basis node and edge type and writes no host basis or import', async () => {
  const { Decoder } = await import('cbor-x');
  const decoder = new Decoder({ mapsAsObjects: false });
  const artifact = JSON.parse(readFileSync(FIXTURES, 'utf8'));
  const { profile } = artifact;
  const hexSet = (list) => new Set(list.map((id) => Buffer.from(id).toString('hex')));
  for (const file of ['edict.lawpack.json', 'basis-read.lawpack.json']) {
    const { lawpack } = JSON.parse(readFileSync(path.join(ropeSourceRoot, '..', file), 'utf8'));
    const config = lawpack.localResources.find((item) => item.name === 'echo-config').value;
    const law = decoder.decode(Buffer.from(config.footprintLaw.$edictBytes, 'hex'));
    const ranges = hexSet(law.get('range_edge_types'));
    const writes = hexSet(law.get('write_edge_types'));
    for (const row of [...artifact.rows, ...artifact.additions]) {
      for (const edge of row.basis.edges) {
        const id = profile.edgeTypes[edge.type].id;
        assert.ok(ranges.has(id) || writes.has(id), `${file}: ${row.id} edge type ${edge.type} is outside the law`);
      }
    }
    const reads = hexSet(law.get('read_node_types'));
    for (const row of [...artifact.rows, ...artifact.additions]) {
      for (const node of row.basis.nodes) {
        assert.ok(reads.has(profile.nodeTypes[node.type].id), `${file}: ${row.id} node type ${node.type} is unreadable`);
      }
    }
    assert.ok(!hexSet(law.get('write_node_types')).has(profile.nodeTypes.Import.id), `${file} may write Import`);
    assert.ok(!writes.has(profile.edgeTypes.acceptedHostBasis.id), `${file} may write acceptedHostBasis`);
    assert.ok(!hexSet(law.get('write_node_types')).has(profile.nodeTypes.HostBasis.id), `${file} may write HostBasis`);
  }
});

// In a Tick, Echo grants an effect's graph reads from its declared keys, not
// from the footprint law alone (ruling C023): a range read needs an
// outgoingRange key naming its edge type, and an atom read needs a full node
// key. The row runner hands the frame its edge types directly, so it cannot
// see a missing key (jedit#443); this check reads the keys the intent's reads
// need from its source and requires the lawpack's templates to grant them.
test('the key templates grant every graph read the intent makes in a Tick', () => {
  const ids = declaredIds(checkedIn('Identity.edict'));
  const source = checkedIn('ReplaceRange.edict');
  const { lawpack } = JSON.parse(readFileSync(path.join(ropeSourceRoot, '..', 'edict.lawpack.json'), 'utf8'));
  const effects = lawpack.targetAdapters[0].effectImplementations;
  const templates = (effect) => effects[`jedit.text@2.${effect}`].keyTemplates ?? [];
  const rangeTypes = new Set(templates('outgoing')
    .filter((t) => t.mode === 'read' && t.class === 'outgoingRange' && t.sub?.const)
    .map((t) => t.sub.const));
  const ranges = [...source.matchAll(/text\.outgoing\(\{ edgeType: ids\.(\w+)\(\),/g)].map(([, helper]) => helper);
  assert.ok(ranges.length > 0, 'the intent reads no outgoing range');
  for (const helper of ranges) {
    assert.ok(ids.has(helper), `ids.${helper} is not a declared id`);
    assert.ok(rangeTypes.has(ids.get(helper)), `no outgoingRange read key names ids.${helper}()`);
  }
  assert.match(source, /text\.readAtom\(\{ nodeId: input\.\w+,/);
  assert.ok(templates('readAtom').some((t) => t.mode === 'read' && t.class === 'node' && t.local?.input),
    'an atom read needs a full node key for the aperture');
  // Read-only effects declare no write key.
  for (const effect of ['readAtom', 'outgoing']) {
    assert.ok(templates(effect).every((t) => t.mode === 'read'), `${effect} declares a write key`);
  }
});

// A fold has no early exit (EDICT-LANG-FOLD-001), but the evaluator charges
// only the path a round takes. Each hot step returns an idle round's state
// before any other work, so the runtime charge follows the edit's real size.
test('every hot fold step returns an idle round before doing work', () => {
  const steps = {
    'Proposal.edict': ['leafIdStep', 'branchIdStep', 'seenStep', 'leafSeenStep',
      ...[16, 32, 48, 64, 80, 96, 112, 128].map((k) => `emit${k}`)],
    'Build.edict': ['compareStep', 'locateStep'],
    'Rope.edict': ['findStep', 'walkStep'],
    'Closure.edict': ['verifyStep', 'checkStep'],
  };
  for (const [file, names] of Object.entries(steps)) {
    const source = checkedIn(file);
    for (const name of names) {
      assert.match(source, new RegExp(`fn ${name}\\(s: (\\w+)\\) -> \\1 \\{ return if [^;]* then s else ${name}Live\\(s\\); \\}`),
        `${file} ${name} works before its idle check`);
    }
  }
});

test('rope lowering reproduces both pinned laws with no fixture access', async () => {
  const { spawnSync } = await import('node:child_process');
  const source = new URL('./rope-lawpack.mjs', import.meta.url).href;
  const root = path.resolve(ropeSourceRoot, '../../../..');
  const program = `
    import { ropeLawpackText, basisReadLawpackText } from '${source}';
    process.stdout.write(JSON.stringify([ropeLawpackText(), basisReadLawpackText()]));
  `;
  const allowed = ['edict/replace-range', 'node_modules', 'tests/support/replace-range-schema-2'];
  const child = spawnSync(process.execPath, ['--permission',
    ...allowed.map((part) => `--allow-fs-read=${path.join(root, part)}`),
    `--allow-fs-read=${realpathSync(path.join(root, 'node_modules'))}`, '--input-type=module', '-e', program],
  { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  const expected = ['edict.lawpack.json', 'basis-read.lawpack.json']
    .map((file) => readFileSync(path.join(ropeSourceRoot, '..', file), 'utf8'));
  assert.deepEqual(JSON.parse(child.stdout), expected);
});
