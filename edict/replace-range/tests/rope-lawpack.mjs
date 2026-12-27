// Generates edict/replace-range/rope/edict.lawpack.json, the `jedit.text@2`
// lawpack authoring document for the persistent-rope ReplaceRange. The
// echo.dpo@2 profile, Target IR and intrinsic catalog pins come from
// rope/echo-dpo-2-profile.json; the graph schema and footprint law are
// built solely from the declared jedit.text@2 schema below.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode } from 'cbor-x';
import { blake3 } from '../../../tests/support/replace-range-schema-2/blake3.mts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Echo make_type_id hashes "type:" followed by the exact published label.
// Neither a fixture's type table nor an observed graph can widen this schema.
const FACTS = ['Buffer', 'Head', 'Branch', 'Leaf', 'Import', 'HostBasis'];
const EDGES = ['canonicalHead', 'acceptedHostBasis', 'root', 'anchor', 'left', 'right'];

function declaredTypes(names, label) {
  return Object.fromEntries(names.map((kind) => {
    const digest = blake3(Buffer.from('type:' + label(kind)));
    return [kind, { id: Buffer.from(digest).toString('hex') }];
  }));
}

const declaredProfile = {
  nodeTypes: declaredTypes(FACTS, (kind) => 'jedit.text.v2.' + kind),
  atomTypes: declaredTypes(FACTS, (kind) => 'jedit.text.v2.' + kind + 'Fact'),
  edgeTypes: declaredTypes(EDGES, (edge) => 'jedit.text.' + edge),
};
const LAWPACK = 'jedit.text@2';
const ADDRESSING = Object.freeze({ content: 0, mutable: 1 });
const ID = 'Bytes<exact=32>';
// Echo's authored-effect ceilings (warp-core EFFECT_ALLOCATION_CEILING_V1 and
// EFFECT_STEP_CEILING_V1, echo#1123). The budget is the ceilings, not the measured
// bound, so a source change under them needs no relock; tests/rope-static-bound.mjs
// holds the bound under them.
const EFFECT_ALLOCATION_CEILING = 268435456;
const EFFECT_STEP_CEILING = 536870912;
// Echo's footprint-law ceiling on resolved writes per operation.
const EFFECT_WRITE_CEILING = 256;

/** The v1 envelope. Fold and list bounds in src/rope are literals equal to these. */
export const envelope = Object.freeze({
  maxTreeHeight: 14, maxWorkHeight: 15, maxLeafBytes: 4096, maxReplacementBytes: 4201, maxClosureNodes: 256,
  maxClosureOccurrences: 128, maxClosureEdges: 256, maxArenaNodes: 512, maxFreshNodes: 256,
  maxCreatedLeaves: 16, maxCreatedBranches: 128, maxEmittedNodes: 144,
  maxNoOpLeaves: 64, maxEffects: 1024,
});

/**
 * The read-set envelope a row check enforces (#296 ruling): the Buffer node
 * plus at most the closure's nodes, and closure depth at most the tree height
 * plus the Head.
 */
export const ropeReadBounds = Object.freeze({
  maxReadNodes: envelope.maxClosureNodes + 1, maxClosureDepth: envelope.maxTreeHeight + 1,
});

const obstructions = Object.freeze([
  ['FactMissing', 'resourceFault'], ['FactMalformed', 'integrityFault'], ['BasisNotCanonical', 'domainMappable'],
  ['RangeOrderInvalid', 'domainMappable'], ['ReplacementNotUtf8', 'domainMappable'],
  ['RangeOutOfBounds', 'domainMappable'], ['ResourceLimitExceeded', 'resourceFault'],
  ['ContentIdentityMismatch', 'integrityFault'], ['MalformedRope', 'integrityFault'],
  ['ClosureInsufficient', 'domainMappable'], ['Utf8BoundaryInvalid', 'domainMappable'], ['NoOp', 'domainMappable'],
  ['ArithmeticOverflow', 'integrityFault'],
]);

// ---- canonical CBOR (definite lengths, shortest integers, sorted keys) ----
function head(major, value) {
  const v = BigInt(value);
  const shifted = major << 5;
  if (v < 24n) return Buffer.from([shifted | Number(v)]);
  for (const [info, width] of [[24, 1], [25, 2], [26, 4], [27, 8]]) {
    if (v < 1n << BigInt(8 * width)) {
      const out = Buffer.alloc(1 + width);
      out[0] = shifted | info;
      for (let i = 0; i < width; i += 1) out[width - i] = Number((v >> BigInt(8 * i)) & 0xffn);
      return out;
    }
  }
  throw new RangeError('integer too large');
}
export function cbor(value) {
  if (typeof value === 'number' || typeof value === 'bigint') return head(0, value);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (Array.isArray(value)) return Buffer.concat([head(4, value.length), ...value.map(cbor)]);
  const entries = (value instanceof Map ? [...value] : Object.entries(value))
    .map(([key, item]) => [cbor(key), cbor(item)])
    .sort(([a], [b]) => a.length - b.length || Buffer.compare(a, b));
  return Buffer.concat([head(5, entries.length), ...entries.flat()]);
}

const hexId = (id) => Buffer.from(id, 'hex');

function graphSchema(profile) {
  const nodes = new Map();
  // Echo checks every edge it reads at a touched Buffer against this schema.
  for (const kind of Object.keys(profile.nodeTypes)) {
    nodes.set(hexId(profile.nodeTypes[kind].id), {
      addressing: kind === 'Buffer' || kind === 'State' ? ADDRESSING.mutable : ADDRESSING.content,
      atom_types: [hexId(profile.atomTypes[kind].id)],
    });
  }
  const type = (kind) => hexId(profile.nodeTypes[kind].id);
  const pairs = (list) => list.map(([from, to]) => [type(from), type(to)])
    .sort((a, b) => Buffer.compare(Buffer.concat(a), Buffer.concat(b)));
  const tree = [['Branch', 'Branch'], ['Branch', 'Leaf']];
  const edges = new Map([
    [hexId(profile.edgeTypes.canonicalHead.id), pairs([['Buffer', 'Head']])],
    [hexId(profile.edgeTypes.root.id), pairs([['Head', 'Branch'], ['Head', 'Leaf']])],
    [hexId(profile.edgeTypes.anchor.id), pairs([['Head', 'Import']])],
    [hexId(profile.edgeTypes.acceptedHostBasis.id), pairs([['Buffer', 'HostBasis']])],
    [hexId(profile.edgeTypes.left.id), pairs(tree)],
    [hexId(profile.edgeTypes.right.id), pairs(tree)],
  ]);
  return cbor({ node_types: nodes, edge_types: edges });
}

const sortedIds = (ids) => ids.map(hexId).sort(Buffer.compare);

// Write authority is per application. Reads and graph type identities
// are shared with ReplaceRange so the same schema-2 world can be reopened.
const observers = new Map([
  ['jim', {
    effects: ['readAtom', 'outgoing', 'ensureNode', 'ensureEdge', 'replaceAtom', 'replaceEdge'],
    nodes: ['Head', 'Leaf', 'Branch', 'State'], edges: ['canonicalHead', 'root', 'anchor', 'left', 'right'],
  }],
  ['jimBranch', { effects: ['readAtom', 'outgoing', 'childLinks', 'replaceAtom'], nodes: ['State'], edges: [] }],
  ['branchWindow', { effects: ['readAtom', 'outgoing'], nodes: [], edges: [] }],
  ['textWindow', { effects: ['readAtom', 'outgoing'], nodes: [], edges: [] }],
  ['createBuffer', {
    effects: ['createNode', 'ensureNode', 'ensureEdge'], nodes: ['Buffer', 'Head', 'Leaf'],
    edges: ['canonicalHead', 'acceptedHostBasis', 'root', 'anchor'],
  }],
  ['declareCheckpoint', { effects: ['readAtom', 'outgoing', 'ensureNode'], nodes: ['Checkpoint'], edges: [] }],
]);

function footprintLaw(profile, observer) {
  const nodeIds = ['Buffer', 'Head', 'Branch', 'Leaf'].map((kind) => profile.nodeTypes[kind].id);
  const edgeIds = ['canonicalHead', 'root', 'anchor', 'left', 'right'].map((edge) => profile.edgeTypes[edge].id);
  const policy = observers.get(observer);
  const writeNodes = policy?.nodes.map((kind) => profile.nodeTypes[kind].id) ?? nodeIds.slice(1);
  const writeEdges = policy?.edges.map((kind) => profile.edgeTypes[kind].id) ?? edgeIds;
  const atoms = ['Buffer', 'Head', 'Branch', 'Leaf'];
  if (profile.nodeTypes.State) atoms.push('State');
  if (profile.nodeTypes.Checkpoint) atoms.push('Checkpoint');
  return cbor({
    max_reads: envelope.maxClosureNodes * 2, max_writes: EFFECT_WRITE_CEILING, max_range_edges: envelope.maxClosureNodes * 2,
    atom_types: sortedIds(atoms.map((kind) => profile.atomTypes[kind].id)),
    // The Import and HostBasis are existing evidence. No operation may write either node.
    read_node_types: sortedIds(Object.values(profile.nodeTypes).map((type) => type.id)),
    range_edge_types: sortedIds([...edgeIds, profile.edgeTypes.acceptedHostBasis.id]),
    write_node_types: sortedIds(writeNodes), write_edge_types: sortedIds(writeEdges), portal_owner_types: [],
  });
}

const GUIDE = 'Record<end:U64,hi:U64,lo:U64,mode:U64,range:Bool,start:U64>';
const NODE_ROW = `Record<atomBytes:Bytes<max=4352>,atomType:Bytes<max=32>,nodeId:${ID},nodeType:${ID}>`;
const types = Object.freeze({
  Guide: GUIDE, NodeRow: NODE_ROW,
  ClosureQuery: `Record<edgeTypes:List<${ID},max=3>,guide:${GUIDE},maxDepth:U64,maxNodes:U64,nodeId:${ID},warpId:${ID}>`,
  Closure: `Record<edges:List<Record<edgeId:${ID},from:U64,node:U64,slot:U64>,max=256>,nodes:List<${NODE_ROW},max=256>,`
    + `occurrences:List<Record<depth:U64,edge:U64,guide:${GUIDE},node:U64>,max=128>>`,
  NodeId: ID, Atom: 'Bytes<max=4352>', Replacement: `Bytes<max=${envelope.maxReplacementBytes}>`,
  // Every refusal names its deciding check, as a row's decidingCheck spells it (DL-0159, #460).
  Decided: 'Record<check:Bytes<max=24>>', Written: 'Record<>',
  AtomQuery: `Record<nodeId:${ID},typeId:${ID},warpId:${ID}>`,
  EdgeQuery: `Record<edgeType:${ID},nodeId:${ID},warpId:${ID}>`,
  Edges: `List<Record<edgeId:${ID},toId:${ID}>,max=2>`,
  NodeWrite: `Record<atomBytes:Bytes<max=12941>,atomType:${ID},nodeId:${ID},nodeType:${ID},warpId:${ID}>`,
  AtomReplace: `Record<atomBytes:Bytes<max=4400>,atomType:${ID},expectedAtomDigest:${ID},nodeId:${ID},warpId:${ID}>`,
  EdgeWrite: `Record<edgeId:${ID},edgeType:${ID},fromId:${ID},toId:${ID},warpId:${ID}>`,
  EdgeReplace: `Record<edgeId:${ID},expectedToId:${ID},toId:${ID},warpId:${ID}>`,
});

const outgoingRead = ['outgoing-edge-read', 'EdgeQuery', 'Edges', 'read',
  { sourceMissing: 'edgeSourceMissing', edgeBound: 'edgeBoundExceeded', scanBound: 'edgeScanBoundExceeded' }];

const effects = Object.freeze([
  ['readAtom', 'node-atom-read', 'AtomQuery', 'Atom', 'read',
    { missing: 'atomMissing', required: 'atomRequired', wrongType: 'atomTypeMismatch', tooLarge: 'atomByteBoundExceeded' }],
  ['outgoing', ...outgoingRead],
  ['childLinks', ...outgoingRead],
  ['closure', 'closure-read', 'ClosureQuery', 'Closure', 'read', {
    startMissing: 'closureStartMissing', nodeBound: 'closureNodeBoundExceeded', depthBound: 'closureDepthBoundExceeded',
    scanBound: 'closureScanBoundExceeded', workBound: 'closureWorkBoundExceeded',
    selectorInsufficient: 'closureSelectorInsufficient', storageMalformed: 'closureStorageMalformed' }],
  ['ensureNode', 'ensure-node', 'NodeWrite', 'Written', 'ensure', {}],
  ['ensureEdge', 'ensure-edge', 'EdgeWrite', 'Written', 'ensure', {}],
  ['replaceAtom', 'replace-atom', 'AtomReplace', 'Written', 'replace', {}],
  ['replaceEdge', 'replace-edge', 'EdgeReplace', 'Written', 'replace', {}],
]);

const coordinate = (name) => `${LAWPACK}.${name}`;

/**
 * The C019 key templates of the amblicit#439 ruling, one list per effect the
 * intent calls. Every component is an effect-input path the compiler traces to
 * the invocation input, or a constant. `*` (no `local`) is the class within
 * the warp. The closure read is never called, so it has none.
 *
 * In a Tick, Echo grants a range read only to an outgoingRange key that names
 * its edge type (ruling C023), so each edge type is a constant
 * `sub`. ReplaceRange reads canonicalHead and anchor. The observer
 * programs also read root to authenticate the Head. Templates apply
 * to every outgoing call, including unread pairings (read-only).
 * Jim binds childLinks separately so only the branch reserves left and right.
 */
export function ropeKeyTemplates(profile, observer) {
  const warp = { input: ['warpId'] };
  const key = (mode, cls, local) => (local
    ? { mode, warp, class: cls, local: { input: [local] } } : { mode, warp, class: cls });
  const range = (edge) => ({ ...key('read', 'outgoingRange', 'nodeId'), sub: { const: profile.edgeTypes[edge].id } });
  return {
    [coordinate('readAtom')]: [key('read', 'node', 'nodeId'), key('read', 'nodeAttachment', 'nodeId')],
    [coordinate('outgoing')]: [key('read', 'node', 'nodeId'), key('read', 'node'),
      range('canonicalHead'), range('anchor'), ...(observer ? [range('root')] : []),
      ...(observer === 'branchWindow' ? [range('left'), range('right')] : [])],
    ...(observer === 'jimBranch' ? {
      [coordinate('childLinks')]: [key('read', 'node', 'nodeId'), key('read', 'node'), range('left'), range('right')],
    } : {}),
    [coordinate('createNode')]: [key('write', 'node', 'nodeId'), key('write', 'nodeAttachment', 'nodeId')],
    [coordinate('ensureNode')]: [key('write', 'node'), key('write', 'nodeAttachment')],
    [coordinate('ensureEdge')]: [key('read', 'node'), key('write', 'edge'), key('write', 'outgoingRange')],
    [coordinate('replaceEdge')]: [key('read', 'node'), key('write', 'edge'), key('write', 'outgoingRange')],
    [coordinate('replaceAtom')]: [key('read', 'node', 'nodeId'), key('write', 'nodeAttachment', 'nodeId')],
  };
}

/**
 * The lawpack; `closure: false` drops the closure read for the basis-read
 * witness, and `keys: false` leaves out the key templates.
 * @param {{closure?: boolean, keys?: boolean, observer?: string, outputDirectory?: string}} [options]
 */
export function ropeLawpack({ closure = true, keys = true, observer = undefined, outputDirectory = 'vendor/jedit-text-2' } = {}) {
  const checkpoint = observer === 'declareCheckpoint';
  const facts = [...FACTS, 'Checkpoint'];
  const jim = observer === 'jim' || observer === 'jimBranch';
  const profile = jim ? {
    nodeTypes: { ...declaredProfile.nodeTypes, ...declaredTypes(['State'], () => 'jim.State') },
    atomTypes: { ...declaredProfile.atomTypes, ...declaredTypes(['State'], () => 'jim.StateFact') },
    edgeTypes: declaredProfile.edgeTypes,
  } : checkpoint ? {
    nodeTypes: declaredTypes(facts, (kind) => 'jedit.text.v2.' + kind),
    atomTypes: declaredTypes(facts, (kind) => 'jedit.text.v2.' + kind + 'Fact'),
    edgeTypes: declaredProfile.edgeTypes,
  } : declaredProfile;
  const pins = JSON.parse(readFileSync(path.join(ROOT, 'rope', 'echo-dpo-2-profile.json'), 'utf8'));
  // Each failure takes the authority class Echo's catalog fixes for the failure it maps to.
  const catalog = decode(Buffer.from(pins.intrinsicCatalogHex, 'hex'));
  const echoClass = (intrinsic, failure) => catalog.intrinsics[`echo.dpo@2.${intrinsic}`].effectFailures[failure].authorityClass;
  const operation = observer ?? 'replaceRange';
  const create = ['createNode', 'create-node', 'NodeWrite', 'Written', 'create', {}];
  const policy = observers.get(observer);
  if (observer && !policy) throw new Error('unrecognized observer operation');
  const bound = policy ? [create, ...effects].filter(([name]) => policy.effects.includes(name))
    : effects.filter(([name]) => name !== 'childLinks' && (closure || name !== 'closure'));
  const exportedEffects = bound.map(([name, intrinsic, input, output, kind, failures]) => ({
    coordinate: coordinate(name), typeParameters: [], inputType: coordinate(input), outputType: coordinate(output),
    executionClass: 'runtime', effectKindHint: kind, footprintObligation: coordinate(operation + 'Footprint'),
    costObligation: coordinate(operation + 'Budget'),
    effectFailures: Object.fromEntries(Object.entries(failures).map(([failure, echoFailure]) => [failure,
      { authorityClass: echoClass(intrinsic, echoFailure), payloadType: coordinate(input) }])),
    guardSupport: true,
  }));
  const templates = keys ? ropeKeyTemplates(profile, observer) : {};
  const implementations = Object.fromEntries(bound.map(([name, intrinsic, , , kind, failures]) => [coordinate(name), {
    targetIntrinsic: `echo.dpo@2.${intrinsic}`, targetConfiguration: { local: 'echo-config' }, writeClass: kind,
    footprintObligation: coordinate(operation + 'Footprint'), costObligation: coordinate(operation + 'Budget'),
    failureMappings: failures,
    ...(templates[coordinate(name)] ? { keyTemplates: templates[coordinate(name)] } : {}),
  }]));
  return {
    schema: 'edict.lawpack-build/v1', outputDirectory, dependencyBundles: [],
    lawpack: {
      schema: 'edict.lawpack-authoring/v1', id: 'jedit.text', version: '2', acceptedCoreAbi: ['edict.core/v1'],
      dependencies: [], exportsCoordinate: 'jedit.text.exports/v2',
      exports: {
        types: Object.entries(types).map(([name, definition]) => ({ coordinate: coordinate(name), definition })),
        // Closure types are written out, not by reference, as Echo's closure ABI requires.
        constants: Object.entries(envelope).map(([name, value]) => ({ coordinate: coordinate(name), type: 'U64', value })),
        pureFunctions: [],
        effects: exportedEffects,
        obstructions: obstructions.map(([name, authorityClass]) => ({
          coordinate: coordinate(name), authorityClass, payloadSchema: coordinate('Decided'),
        })),
        operationProfiles: { [coordinate(operation)]: {
          opticTemplate: { ...pins.opticTemplate, supportPolicy: coordinate('basisBoundSupport'),
            lossDisposition: coordinate('lossless'), basisTemplate: coordinate('exactHeadBasis'),
            apertureRequirement: { kind: 'abstractFootprintObligation', reference: coordinate(operation + 'Footprint') } },
          effectPredicate: coordinate(operation + 'Effects'),
        } },
      },
      targetAdapters: [{
        coordinate: 'jedit.text.echo-adapter/v2', output: 'adapter.cbor',
        acceptedTargetProfile: pins.profile, acceptedTargetIr: pins.targetIr,
        operationProfiles: { [coordinate(operation)]: {
          core: 'continuum.profile.graph-effects/v1', semanticEffects: bound.map(([name]) => coordinate(name)),
          budgetObligation: coordinate(operation + 'Budget'), targetConfiguration: { local: 'echo-config' },
        } },
        effectImplementations: implementations,
        // Measured under edict.core-cost/v2 (amblicit#330); the bound is under it (#465).
        budgets: { [coordinate(operation + 'Budget')]: {
          maxSteps: EFFECT_STEP_CEILING, maxAllocatedBytes: EFFECT_ALLOCATION_CEILING, maxOutputBytes: 1048576,
        } },
      }],
      verifier: { class: 'declarative', ruleset: { local: 'verifier-rules' } },
      compatibility: { local: 'compatibility' },
      conformanceFixtureCorpus: { local: 'fixtures' },
      localResources: [
        { name: 'echo-config', coordinate: 'echo.operation-lowering-configuration/v1',
          output: 'echo-operation-configuration.cbor', value: {
            apiVersion: 'echo.operation-lowering-configuration/v1', programKind: 'edict-effect-program/v1',
            identityLaw: 1, intrinsicCatalog: { $edictBytes: pins.intrinsicCatalogHex },
            graphSchema: { $edictBytes: graphSchema(profile).toString('hex') },
            footprintLaw: { $edictBytes: footprintLaw(profile, observer).toString('hex') },
            graphReads: observer === 'createBuffer' ? undefined : closure
              ? { maxEdgeScans: 64, maxClosureNodes: envelope.maxClosureNodes,
                maxClosureDepth: envelope.maxTreeHeight + 1, closureSelector: 'select' }
              : { maxEdgeScans: 64, maxClosureNodes: 0, maxClosureDepth: 0 },
            maxInputBytes: 65536,
            maxResultBytes: jim || observer === 'branchWindow' ? 16384 : observer ? 8192 : 4096, maxAllocatedBytes: EFFECT_ALLOCATION_CEILING,
            budgetCeiling: { steps: EFFECT_STEP_CEILING, readBytes: 4194304, writeBytes: 4194304 },
            authorityProfile: 'jedit.text.authority/v2',
          } },
        { name: 'verifier-rules', coordinate: 'jedit.text.verifier-rules/v2', output: 'verifier-rules.cbor',
          value: { schema: 'jedit.text.schema@2', oracleIsExecutableInput: false, runtimeOntology: 'generic-bounded-graph' } },
        { name: 'compatibility', coordinate: 'jedit.text.compatibility/v2', output: 'compatibility.cbor',
          value: { core: 'edict.core/v1', target: pins.targetIr.id } },
        { name: 'fixtures', coordinate: 'jedit.text.ReplaceRange.schema-2-fixtures/v1', output: 'fixtures.cbor',
          value: { fixtures: 'contracts/jedit/acceptance/replace-range-schema-2' } },
      ],
    },
  };
}

export function ropeLawpackText(options) {
  return `${JSON.stringify(ropeLawpack(options), null, 2)}\n`;
}

/** The basis-read witness's lawpack: the same exports without the closure read. */
export function basisReadLawpackText() {
  return ropeLawpackText({ closure: false, keys: false, outputDirectory: 'vendor/jedit-text-2-basis-read' });
}
