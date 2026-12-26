// The complete encoded ReplaceRange invocation (every field, the replacement
// and the schedule) against the 65,536-byte input cap, over structural
// extremes of the supported envelope (jedit#440). Each request is rebuilt and
// encoded; nothing is added up. Node, edge and occurrence counts are checked
// against 256/256/128, and a walk that reaches a cap is reported as truncated.
// Run with Node 22.23.1: node measure/replace-range/envelope.mts
import { Basis, BufferSpec, BranchSpec, HeadSpec, LeafSpec, NodeOverrides } from '../../tests/support/replace-range-schema-2/fixture-basis.mts';
import { nodeTypeId, edgeTypeId, WARP_ID } from '../../tests/support/replace-range-schema-2/schema-2-facts.mts';
import { editSchedule, encodeInput } from '../../tests/support/replace-range-schema-2/edit-schedule.mts';

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const O = () => new NodeOverrides({});
const ids = { leaf: hex(nodeTypeId('Leaf')), branch: hex(nodeTypeId('Branch')), root: hex(edgeTypeId('root')),
  left: hex(edgeTypeId('left')), right: hex(edgeTypeId('right')) };
const CAP = 65536;
const MAX_REPLACEMENT = 4201;

// Leaf-multiple perfect tree; minimal AVL ("Fibonacci") tree of height h, the deepest per leaf.
function perfect(b: Uint8Array, leaf: number): any {
  if (b.length <= leaf) return new LeafSpec(b, O());
  const m = Math.floor(Math.ceil(b.length / leaf) / 2) * leaf;
  return new BranchSpec(perfect(b.subarray(0, m), leaf), perfect(b.subarray(m), leaf), O());
}
const fibLeaves = (h: number): number => (h <= 1 ? 1 : h === 2 ? 2 : fibLeaves(h - 1) + fibLeaves(h - 2));
function fib(b: Uint8Array, h: number, leaf: number, mirror: boolean): any {
  if (h === 1) return new LeafSpec(b, O());
  if (h === 2) return new BranchSpec(new LeafSpec(b.subarray(0, leaf), O()), new LeafSpec(b.subarray(leaf), O()), O());
  const [hl, hr] = mirror ? [h - 2, h - 1] : [h - 1, h - 2];
  const m = fibLeaves(hl) * leaf;
  return new BranchSpec(fib(b.subarray(0, m), hl, leaf, mirror), fib(b.subarray(m), hr, leaf, mirror), O());
}
const varied = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i % 61 === 60 ? 10 : 97 + (i % 26)));

type Shape = { name: string; text: Uint8Array; tree: any; leaf: number };
const shapes: (() => Shape)[] = [
  () => { const t = varied(16 << 20); return { name: 'perfect-16MiB-h13', text: t, tree: perfect(t, 4096), leaf: 4096 }; },
  () => { const t = varied(fibLeaves(14) * 4096); return { name: 'minimal-avl-h14', text: t, tree: fib(t, 14, 4096, false), leaf: 4096 }; },
  () => { const t = varied(fibLeaves(14) * 4096); return { name: 'minimal-avl-h14-mirror', text: t, tree: fib(t, 14, 4096, true), leaf: 4096 }; },
  // Fragmented: 8,192 leaves of 64 bytes, height 14.
  () => { const t = varied(8192 * 64); return { name: 'fragmented-64B-h14', text: t, tree: perfect(t, 64), leaf: 64 }; },
  // Fragmented minimal AVL of 1-byte... 16-byte leaves at the height cap.
  () => { const t = varied(fibLeaves(14) * 16); return { name: 'fragmented-16B-avl-h14', text: t, tree: fib(t, 14, 16, false), leaf: 16 }; },
  // Repeated subtrees: uniform text, so equal subtrees are one node with many occurrences.
  () => { const t = new Uint8Array(4 << 20).fill(0x61); return { name: 'repeated-subtrees-4MiB', text: t, tree: perfect(t, 4096), leaf: 4096 }; },
];

function edits(s: Shape): [string, number, number, Uint8Array][] {
  const n = s.text.length; const L = s.leaf; const mid = Math.floor(n / 2 / L) * L;
  const fill = (k: number, b = 0x21) => new Uint8Array(k).fill(b);
  const out: [string, number, number, Uint8Array][] = [];
  for (const [where, at] of [['start', 0], ['mid-boundary', mid], ['mid-leaf', mid + Math.floor(L / 2)], ['end', n],
    ['quarter-boundary', Math.floor(n / 4 / L) * L], ['last-boundary', n - L]] as const) {
    for (const k of [1, 4096, MAX_REPLACEMENT]) out.push([`insert-${k}@${where}`, at, at, fill(k)]);
  }
  const a = Math.max(0, mid - 3 * L - 7); const b = Math.min(n, mid + 3 * L + 5);
  out.push(['delete-across-7-leaves', a, b, new Uint8Array()]);
  out.push(['replace-4201-across-7-leaves', a, b, fill(MAX_REPLACEMENT)]);
  out.push(['delete-wide-half', Math.floor(n / 8), Math.floor(5 * n / 8), new Uint8Array()]);
  out.push(['replace-4201-wide', Math.floor(n / 8) + 3, Math.floor(7 * n / 8), fill(MAX_REPLACEMENT)]);
  out.push(['delete-all', 0, n, new Uint8Array()]);
  const s0 = Math.max(0, mid - 2100); const w = s0 + MAX_REPLACEMENT;
  const same = s.text.slice(s0, w);
  out.push(['genuine-no-op-4201', s0, w, same]);
  for (const [name, at] of [['witness-first', 0], ['witness-interior', 2100], ['witness-last', MAX_REPLACEMENT - 1]] as const) {
    const r = same.slice(); r[at] = r[at] === 0x21 ? 0x22 : 0x21; out.push([`equal-4201-${name}`, s0, w, r]);
  }
  out.push(['replace-1-equal-length', mid + 1, mid + 2, Uint8Array.of(0x21)]);
  return out;
}

console.log('shape,leaves,height,edit,start,end,replacement,nodes,edges,occurrences,leafRows,inputBytes,fits,truncated,ms');
const worst = { input: 0, nodes: 0, edges: 0, occ: 0, at: { input: '', nodes: '', edges: '', occ: '' } };
const gaps: string[] = [];
for (const make of shapes) {
  const s = make();
  const basis = new Basis([new BufferSpec('doc', new HeadSpec(s.tree, O()), {})]);
  const buf = basis.buffers.get('doc')!;
  const graph = { warpId: hex(WARP_ID),
    nodes: [...basis.graph.nodes.values()].map((n) => ({ id: hex(n.id), nodeType: hex(n.nodeType), atomType: hex(n.atomType), atomHex: hex(n.atom) })),
    edges: [...basis.graph.edges.values()].map((e) => ({ id: hex(e.id), from: hex(e.from), to: hex(e.to), edgeType: hex(e.edgeType) })) };
  const height = (spec: any): number => (spec instanceof BranchSpec ? 1 + Math.max(height(spec.left), height(spec.right)) : 1);
  const h = height(s.tree);
  for (const [name, start, end, rep] of edits(s)) {
    const inv = { bufferId: hex(buf.bufferId), basisHeadId: hex(buf.canonicalHead), startByte: String(start), endByte: String(end), replacementHex: hex(rep) };
    const t0 = process.hrtime.bigint();
    let row: (string | number | boolean)[];
    try {
      const sch = editSchedule(graph as any, ids, inv);
      const input = encodeInput(graph.warpId, inv, sch).length / 2;
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      const truncated = sch.edges.length >= 256 || sch.occurrences.length >= 128;
      const leafRows = sch.nodes.filter((r) => r.nodeType === ids.leaf).length;
      row = [s.name, Math.ceil(s.text.length / s.leaf), h, name, start, end, rep.length, sch.nodes.length, sch.edges.length,
        sch.occurrences.length, leafRows, input, input <= CAP, truncated, ms.toFixed(1)];
      const tag = `${s.name}/${name}`;
      if (input > worst.input) { worst.input = input; worst.at.input = tag; }
      if (sch.nodes.length > worst.nodes) { worst.nodes = sch.nodes.length; worst.at.nodes = tag; }
      if (sch.edges.length > worst.edges) { worst.edges = sch.edges.length; worst.at.edges = tag; }
      if (sch.occurrences.length > worst.occ) { worst.occ = sch.occurrences.length; worst.at.occ = tag; }
      if (input > CAP || truncated) gaps.push(`${tag}: ${input} bytes, ${sch.nodes.length}/${sch.edges.length}/${sch.occurrences.length}${truncated ? ' TRUNCATED' : ''}`);
    } catch (error) {
      row = [s.name, Math.ceil(s.text.length / s.leaf), h, name, start, end, rep.length, 'ERROR', (error as Error).message];
      gaps.push(`${s.name}/${name}: ${(error as Error).message}`);
    }
    console.log(row.join(','));
  }
}
console.log(`# largest observed: ${JSON.stringify(worst)}`);
console.log(`# over the cap or truncated: ${gaps.length}`);
for (const g of gaps) console.log(`# GAP ${g}`);
