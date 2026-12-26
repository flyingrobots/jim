// Capacity edit-schedule vectors (jedit#446). A schedule admits at most 128
// occurrences and 256 edges. A plan that needs more must be refused with a
// typed error, never sent truncated. Each shape is a rope whose spanning
// delete [1, size - 1) opens every branch on both spines:
// - `comb-N`: a right comb of N distinct leaves, N - 1 branches; the head
//   plus every branch is N occurrences.
// - `twin-comb-N`: a branch over two copies of one comb of N / 2 uniform
//   leaves. Both halves are one subtree, so most occurrences repeat a row.
// N = 128 is the exact cap and must build; N = 129 / 130 is one occurrence
// over and must fail with `TooManyOccurrences`. Jim's Rust builder must give
// the same input bytes or the same error
// (native/jedit-echo-host/tests/replace_range_edit_schedule.rs).
//
// Regenerate: node edict/replace-range/tests/edit-schedule-cap-vectors.mjs --write
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CAP_VECTORS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'contracts', 'jedit',
  'acceptance', 'replace-range-schema-2', 'edit-schedule-v1.cap-vectors.json');

const LEAF = 16;

// [shape, leaves, twin, expected outcome]
const SHAPES = [
  ['comb-128', 128, false, 'schedule'],
  ['comb-129', 129, false, { kind: 'TooManyOccurrences', count: 129 }],
  ['twin-comb-128', 128, true, 'schedule'],
  ['twin-comb-130', 130, true, { kind: 'TooManyOccurrences', count: 129 }],
];

export async function capVectors() {
  const { Basis, BufferSpec, BranchSpec, HeadSpec, LeafSpec, NodeOverrides } =
    await import('../../../tests/support/replace-range-schema-2/fixture-basis.mts');
  const { nodeTypeId, edgeTypeId, WARP_ID, EDGE_KINDS, FACT_KINDS } =
    await import('../../../tests/support/replace-range-schema-2/schema-2-facts.mts');
  const { editSchedule, encodeInput, ScheduleError } =
    await import('../../../tests/support/replace-range-schema-2/edit-schedule.mts');
  const hex = (b) => Buffer.from(b).toString('hex');
  const O = () => new NodeOverrides({});
  const comb = (b) => (b.length <= LEAF ? new LeafSpec(b, O())
    : new BranchSpec(new LeafSpec(b.subarray(0, LEAF), O()), comb(b.subarray(LEAF)), O()));
  const kindOf = new Map(FACT_KINDS.map((k) => [hex(nodeTypeId(k)), k]));
  const edgeKindOf = new Map(EDGE_KINDS.map((k) => [hex(edgeTypeId(k)), k]));
  const ids = { leaf: hex(nodeTypeId('Leaf')), branch: hex(nodeTypeId('Branch')), root: hex(edgeTypeId('root')),
    left: hex(edgeTypeId('left')), right: hex(edgeTypeId('right')) };
  const out = [];
  for (const [shape, leaves, twin, expected] of SHAPES) {
    const text = twin ? new Uint8Array(leaves * LEAF).fill(0x61)
      : Uint8Array.from({ length: leaves * LEAF }, (_, i) => 97 + (i % 26));
    const half = text.length / 2;
    const top = twin ? new BranchSpec(comb(text.subarray(0, half)), comb(text.subarray(half)), O()) : comb(text);
    const basis = new Basis([new BufferSpec('doc', new HeadSpec(top, O()), {})]);
    const buf = basis.buffers.get('doc');
    const graph = { warpId: hex(WARP_ID),
      nodes: [...basis.graph.nodes.values()].map((n) => ({ id: hex(n.id), nodeType: hex(n.nodeType), atomType: hex(n.atomType), atomHex: hex(n.atom) })),
      edges: [...basis.graph.edges.values()].map((e) => ({ id: hex(e.id), from: hex(e.from), to: hex(e.to), edgeType: hex(e.edgeType) })) };
    const invocation = { bufferId: hex(buf.bufferId), basisHeadId: hex(buf.canonicalHead), startByte: '1',
      endByte: String(text.length - 1), replacementHex: '' };
    let result;
    try {
      const schedule = editSchedule(graph, ids, invocation);
      const input = Buffer.from(encodeInput(graph.warpId, invocation, schedule), 'hex');
      result = { occurrences: schedule.occurrences.length, edges: schedule.edges.length,
        inputBytes: input.length, inputSha256: createHash('sha256').update(input).digest('hex') };
    } catch (error) {
      if (!(error instanceof ScheduleError)) throw error;
      result = { error: { kind: error.kind, count: error.count } };
    }
    if (expected === 'schedule' ? result.error !== undefined
      : JSON.stringify(result.error) !== JSON.stringify(expected)) {
      throw new Error(`${shape}: expected ${JSON.stringify(expected)}, the reference builder gave ${JSON.stringify(result)}`);
    }
    out.push({ shape,
      basis: { nodes: [...basis.graph.nodes.values()].map((n) => ({ id: hex(n.id), type: kindOf.get(hex(n.nodeType)), atomHex: hex(n.atom) })),
        edges: [...basis.graph.edges.values()].map((e) => ({ id: hex(e.id), from: hex(e.from), to: hex(e.to), type: edgeKindOf.get(hex(e.edgeType)) })) },
      invocation, ...result });
  }
  return out;
}

export const renderCap = (shapes) => `${JSON.stringify({ scheduleVersion: 1, shapes }, null, 1)}\n`;

if (process.argv.includes('--write')) writeFileSync(CAP_VECTORS, renderCap(await capVectors()));
else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stdout.write(readFileSync(CAP_VECTORS, 'utf8') === renderCap(await capVectors()) ? 'current\n' : 'stale\n');
}
