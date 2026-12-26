// Edit-schedule input size on real-size ropes against the 65,536-byte input
// cap (jedit#432 item 5). Builds a perfect rope of 4 KiB leaves with the
// fixture basis, then runs the reference TS builder and encoder per edit.
// Run with Node 22.23.1: node measure/replace-range/large-documents.mts
import { Basis, BufferSpec, BranchSpec, HeadSpec, LeafSpec, NodeOverrides } from '../../tests/support/replace-range-schema-2/fixture-basis.mts';
import { nodeTypeId, edgeTypeId, atomTypeId, WARP_ID } from '../../tests/support/replace-range-schema-2/schema-2-facts.mts';
import { editSchedule, encodeInput } from '../../tests/support/replace-range-schema-2/edit-schedule.mts';
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const O = () => new NodeOverrides({});
const LEAF = 4096;
function tree(bytes: Uint8Array): any {
  if (bytes.length <= LEAF) return new LeafSpec(bytes, O());
  // split on a leaf multiple so leaves are full, like a rope of appended 4 KiB leaves
  const leaves = Math.ceil(bytes.length / LEAF);
  const mid = Math.floor(leaves / 2) * LEAF;
  return new BranchSpec(tree(bytes.subarray(0, mid)), tree(bytes.subarray(mid)), O());
}
const ids = { leaf: hex(nodeTypeId('Leaf')), branch: hex(nodeTypeId('Branch')), root: hex(edgeTypeId('root')), left: hex(edgeTypeId('left')), right: hex(edgeTypeId('right')) };
const sizes = [16 << 10, 256 << 10, 1 << 20, 4 << 20, 16 << 20];
console.log('docBytes,leaves,edit,rows,leafRows,leafAtomBytes,branchRows,occurrences,inputBytes,overCap,witnessNodes,buildColdMs,buildWarmMs,encodeColdMs,encodeWarmMs');
const ms = (f: () => unknown) => { const t = process.hrtime.bigint(); f(); return Number(process.hrtime.bigint() - t) / 1e6; };
const median = (xs: number[]) => xs.sort((a, b) => a - b)[xs.length >> 1]!;
for (const size of sizes) {
  const text = new Uint8Array(size); for (let i = 0; i < size; i++) text[i] = i % 61 === 60 ? 10 : 97 + (i % 26);
  const basis = new Basis([new BufferSpec('doc', new HeadSpec(tree(text), O()), {})]);
  const buf = basis.buffers.get('doc')!;
  const graph = { warpId: hex(WARP_ID),
    nodes: [...basis.graph.nodes.values()].map((n) => ({ id: hex(n.id), nodeType: hex(n.nodeType), atomType: hex(n.atomType), atomHex: hex(n.atom) })),
    edges: [...basis.graph.edges.values()].map((e) => ({ id: hex(e.id), from: hex(e.from), to: hex(e.to), edgeType: hex(e.edgeType) })) };
  const mid = Math.floor(size / 2);
  const edits: [string, number, number, Uint8Array][] = [
    ['insert-mid-leaf', mid + 100, mid + 100, Uint8Array.from([120])],
    ['insert-at-leaf-boundary', mid, mid, Uint8Array.from([120])],
    ['delete-across-boundary', mid - 10, mid + 10, new Uint8Array()],
    ['replace-1-byte-equal', mid + 5, mid + 6, Uint8Array.from([0x21])],
    ['equal-len-across-boundary-20', mid - 10, mid + 10, new Uint8Array(20).fill(0x21)],
    ['equal-len-spans-3-leaves', mid - LEAF - 10, mid + LEAF + 10, new Uint8Array(2 * LEAF + 20).fill(0x21)],
    ['insert-start', 0, 0, Uint8Array.from([120])],
    ['insert-end', size, size, Uint8Array.from([120])],
  ];
  for (const [name, s, e, rep] of edits) {
    if (rep.length > 4201) { console.log(`${size},${size/LEAF},${name},skip:replacement>${4201}`); continue; }
    const inv = { bufferId: hex(buf.bufferId), basisHeadId: hex(buf.canonicalHead), startByte: String(s), endByte: String(e), replacementHex: hex(rep) };
    const stats = { witnessNodes: 0 };
    let sch: any; let buildCold = 0; try { buildCold = ms(() => { sch = editSchedule(graph as any, ids, inv, { stats }); }); } catch (err) { console.log(`${size},${size/LEAF},${name},ERROR ${(err as Error).message}`); continue; }
    const leafRows = sch.nodes.filter((r) => r.nodeType === ids.leaf);
    const buildWarm = median(Array.from({ length: 5 }, () => ms(() => editSchedule(graph as any, ids, inv))));
    let hexInput = ''; const encodeCold = ms(() => { hexInput = encodeInput(graph.warpId, inv, sch); });
    const encodeWarm = median(Array.from({ length: 5 }, () => ms(() => encodeInput(graph.warpId, inv, sch))));
    const input = hexInput.length / 2;
    console.log([size, size / LEAF, name, sch.nodes.length, leafRows.length, leafRows.reduce((a, r) => a + r.atomHex.length / 2, 0), sch.nodes.filter((r) => r.nodeType === ids.branch).length, sch.occurrences.length, input, input > 65536, stats.witnessNodes, buildCold.toFixed(2), buildWarm.toFixed(2), encodeCold.toFixed(2), encodeWarm.toFixed(2)].join(','));
  }
}
