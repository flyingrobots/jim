// Deep-rope edit-schedule vectors (jedit#440). The fixture rows are shallow,
// so they barely exercise the tightened selection: the joins, rotations,
// spanning cuts, witnesses and comparisons that open only part of a tree.
// These cases run over deep ropes of small leaves (a perfect tree and a
// minimal AVL tree of height 10, the deepest per leaf, plus a perfect tree of
// uniform text whose equal subtrees repeat) with seeded edits:
// spanning deletes, 4,100-byte inserts (the general path), equal-length
// edits with an interior witness, and genuine no-ops across several leaves.
// A fourth shape pins the 64-chunk equality limit (#440): a perfect tree of
// 128 leaves of 16 bytes, with fixed edits rather than seeded ones. A genuine
// no-op across 64 leaves is NoOp; across 71 leaves it is the documented
// ClosureInsufficient refusal; an equal-length edit that differs only in the
// 71st leaf still commits, because its witness skips the comparison.
// Jim's Rust builder must write each input byte for byte (checked by its
// SHA-256 and length)
// (native/jedit-echo-host/tests/replace_range_edit_schedule.rs).
//
// Regenerate: node edict/replace-range/tests/edit-schedule-deep-vectors.mjs --write
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEEP_VECTORS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'contracts', 'jedit',
  'acceptance', 'replace-range-schema-2', 'edit-schedule-v1.deep-vectors.json');

const LEAF = 48;
const fibLeaves = (h) => (h <= 1 ? 1 : h === 2 ? 2 : fibLeaves(h - 1) + fibLeaves(h - 2));

export async function deepVectors() {
  const { Basis, BufferSpec, BranchSpec, HeadSpec, LeafSpec, NodeOverrides } =
    await import('../../../tests/support/replace-range-schema-2/fixture-basis.mts');
  const { nodeTypeId, edgeTypeId, WARP_ID, EDGE_KINDS, FACT_KINDS } =
    await import('../../../tests/support/replace-range-schema-2/schema-2-facts.mts');
  const { editSchedule, encodeInput } = await import('../../../tests/support/replace-range-schema-2/edit-schedule.mts');
  const hex = (b) => Buffer.from(b).toString('hex');
  const O = () => new NodeOverrides({});
  const perfect = (b) => (b.length <= LEAF ? new LeafSpec(b, O())
    : new BranchSpec(perfect(b.subarray(0, Math.floor(b.length / LEAF / 2) * LEAF)),
      perfect(b.subarray(Math.floor(b.length / LEAF / 2) * LEAF)), O()));
  const fib = (b, h) => {
    if (h === 1) return new LeafSpec(b, O());
    if (h === 2) return new BranchSpec(new LeafSpec(b.subarray(0, b.length / 2), O()), new LeafSpec(b.subarray(b.length / 2), O()), O());
    const m = fibLeaves(h - 1) * LEAF;
    return new BranchSpec(fib(b.subarray(0, m), h - 1), fib(b.subarray(m), h - 2), O());
  };
  const textOf = (n) => Uint8Array.from({ length: n }, (_, i) => (i % 61 === 60 ? 10 : 97 + (i % 26)));
  const kindOf = new Map([...FACT_KINDS.map((k) => [hex(nodeTypeId(k)), k])]);
  const edgeKindOf = new Map(EDGE_KINDS.map((k) => [hex(edgeTypeId(k)), k]));
  let seed = 440;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const shapes = [['perfect-64', textOf(64 * LEAF), perfect], ['fib-h10', textOf(fibLeaves(10) * LEAF), (b) => fib(b, 10)],
    // Uniform text: equal subtrees are one node with many occurrences.
    ['repeated-64', new Uint8Array(64 * LEAF).fill(0x61), perfect]];
  const out = [];
  for (const [shape, text, make] of shapes) {
    const basis = new Basis([new BufferSpec('doc', new HeadSpec(make(text), O()), {})]);
    const buf = basis.buffers.get('doc');
    const nodes = [...basis.graph.nodes.values()].map((n) => ({ id: hex(n.id), type: kindOf.get(hex(n.nodeType)), atomHex: hex(n.atom) }));
    const edges = [...basis.graph.edges.values()].map((e) => ({ id: hex(e.id), from: hex(e.from), to: hex(e.to), type: edgeKindOf.get(hex(e.edgeType)) }));
    const graph = { warpId: hex(WARP_ID),
      nodes: [...basis.graph.nodes.values()].map((n) => ({ id: hex(n.id), nodeType: hex(n.nodeType), atomType: hex(n.atomType), atomHex: hex(n.atom) })),
      edges: [...basis.graph.edges.values()].map((e) => ({ id: hex(e.id), from: hex(e.from), to: hex(e.to), edgeType: hex(e.edgeType) })) };
    const ids = { leaf: hex(nodeTypeId('Leaf')), branch: hex(nodeTypeId('Branch')), root: hex(edgeTypeId('root')),
      left: hex(edgeTypeId('left')), right: hex(edgeTypeId('right')) };
    const size = text.length;
    const cases = [];
    for (let k = 0; k < 24; k += 1) {
      const kind = ['span-delete', 'insert-4100', 'insert-1', 'witness', 'no-op', 'boundary-insert'][k % 6];
      let start = rnd(size); let end = start; let rep = new Uint8Array();
      if (kind === 'span-delete') end = Math.min(size, start + 1 + rnd(size / 2));
      if (kind === 'insert-4100') rep = new Uint8Array(4100).fill(0x21);
      if (kind === 'insert-1') rep = Uint8Array.of(0x78);
      if (kind === 'witness' || kind === 'no-op') {
        start = rnd(size - 6 * LEAF); end = start + 5 * LEAF + rnd(LEAF); rep = text.slice(start, end);
        if (kind === 'witness') rep[Math.floor(rep.length / 2)] = 0x21;
      }
      if (kind === 'boundary-insert') { start = LEAF * rnd(size / LEAF); end = start; rep = Uint8Array.of(0x79); }
      const invocation = { bufferId: hex(buf.bufferId), basisHeadId: hex(buf.canonicalHead), startByte: String(start),
        endByte: String(end), replacementHex: hex(rep) };
      const schedule = editSchedule(graph, ids, invocation);
      const input = Buffer.from(encodeInput(graph.warpId, invocation, schedule), 'hex');
      // The input's SHA-256 and length, so the file stays small; the
      // replacement is in the invocation.
      cases.push({ id: `${shape}-${k}-${kind}`, invocation, inputBytes: input.length,
        inputSha256: createHash('sha256').update(input).digest('hex') });
    }
    out.push({ shape, basis: { nodes, edges }, cases });
  }
  out.push(fragmentedShape());
  return out;

  // 128 leaves of 16 bytes; edits named by the leaves their range touches.
  function fragmentedShape() {
    const SMALL = 16;
    const text = textOf(128 * SMALL);
    const small = (b) => (b.length <= SMALL ? new LeafSpec(b, O())
      : new BranchSpec(small(b.subarray(0, b.length / 2)), small(b.subarray(b.length / 2)), O()));
    const basis = new Basis([new BufferSpec('doc', new HeadSpec(small(text), O()), {})]);
    const buf = basis.buffers.get('doc');
    const nodes = [...basis.graph.nodes.values()].map((n) => ({ id: hex(n.id), type: kindOf.get(hex(n.nodeType)), atomHex: hex(n.atom) }));
    const edges = [...basis.graph.edges.values()].map((e) => ({ id: hex(e.id), from: hex(e.from), to: hex(e.to), type: edgeKindOf.get(hex(e.edgeType)) }));
    const graph = { warpId: hex(WARP_ID),
      nodes: [...basis.graph.nodes.values()].map((n) => ({ id: hex(n.id), nodeType: hex(n.nodeType), atomType: hex(n.atomType), atomHex: hex(n.atom) })),
      edges: [...basis.graph.edges.values()].map((e) => ({ id: hex(e.id), from: hex(e.from), to: hex(e.to), edgeType: hex(e.edgeType) })) };
    const ids = { leaf: hex(nodeTypeId('Leaf')), branch: hex(nodeTypeId('Branch')), root: hex(edgeTypeId('root')),
      left: hex(edgeTypeId('left')), right: hex(edgeTypeId('right')) };
    // [id, start, leaves touched, byte that differs (offset into the range) or none]
    const edits = [['no-op-64-chunks', 8, 64, null], ['no-op-71-chunks', 8, 71, null], ['differs-in-chunk-71', 8, 71, -1]];
    const cases = edits.map(([id, start, leaves, diff]) => {
      const end = start + (leaves - 1) * SMALL;
      const rep = text.slice(start, end);
      if (diff !== null) rep[rep.length + diff] = 0x21;
      const invocation = { bufferId: hex(buf.bufferId), basisHeadId: hex(buf.canonicalHead), startByte: String(start),
        endByte: String(end), replacementHex: hex(rep) };
      const input = Buffer.from(encodeInput(graph.warpId, invocation, editSchedule(graph, ids, invocation)), 'hex');
      return { id: `fragmented-16-${id}`, invocation, inputBytes: input.length,
        inputSha256: createHash('sha256').update(input).digest('hex') };
    });
    return { shape: 'fragmented-16', basis: { nodes, edges }, cases };
  }
}

export const renderDeep = (shapes) => `${JSON.stringify({ scheduleVersion: 1, shapes }, null, 1)}\n`;

if (process.argv.includes('--write')) writeFileSync(DEEP_VECTORS, renderDeep(await deepVectors()));
else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stdout.write(readFileSync(DEEP_VECTORS, 'utf8') === renderDeep(await deepVectors()) ? 'current\n' : 'stale\n');
}
