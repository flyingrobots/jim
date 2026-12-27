import assert from 'node:assert/strict';
import { hex } from '../../tests/support/replace-range-schema-2/content-address-v1.mts';
import { editSchedule, encodeInput } from '../../tests/support/replace-range-schema-2/edit-schedule.mts';
import { Basis, BranchSpec, BufferSpec, HeadSpec, LeafSpec, NodeOverrides,
  type TreeSpec } from '../../tests/support/replace-range-schema-2/fixture-basis.mts';
import { GraphState, RecordingView } from '../../tests/support/replace-range-schema-2/graph.mts';
import { Invocation, ModelCommit, ReplaceRangeModel } from '../../tests/support/replace-range-schema-2/replace-range-model.mts';
import { fromBytes, RopeBuilder, type Rope } from '../../tests/support/replace-range-schema-2/rope-build.mts';
import { RopeReader } from '../../tests/support/replace-range-schema-2/rope-reader.mts';
import { edgeTypeId, nodeTypeId, WARP_ID } from '../../tests/support/replace-range-schema-2/schema-2-facts.mts';

const ids = {
  leaf: hex(nodeTypeId('Leaf')), branch: hex(nodeTypeId('Branch')),
  root: hex(edgeTypeId('root')), left: hex(edgeTypeId('left')), right: hex(edgeTypeId('right')),
};
const key = 'doc';
const defaults = new NodeOverrides({});
const inputCap = 65536;
const hexDigitsPerByte = 2;
export interface Edit { start: number; end: number; replacement: Buffer }

function snapshot(root: Rope | null, builder: RopeBuilder) {
  const lengths: number[] = [];
  function visit(node: Rope): TreeSpec {
    if (builder.isLeaf(node)) {
      const bytes = builder.leafBytes(node);
      lengths.push(bytes.length);
      return new LeafSpec(bytes, defaults);
    }
    const [left, right] = builder.children(node);
    return new BranchSpec(visit(left), visit(right), defaults);
  }
  const tree = root && visit(root);
  return { tree, lengths };
}

function measure(graph: GraphState, request: Invocation) {
  const warpId = hex(WARP_ID);
  const nodes = Array.from(graph.nodes.values(), n => ({
    id: hex(n.id), nodeType: hex(n.nodeType), atomType: hex(n.atomType), atomHex: hex(n.atom),
  }));
  const edges = Array.from(graph.edges.values(), e => ({
    id: hex(e.id), from: hex(e.from), to: hex(e.to), edgeType: hex(e.edgeType),
  }));
  const wire = {
    bufferId: hex(request.bufferId), basisHeadId: hex(request.basisHeadId),
    startByte: String(request.start), endByte: String(request.end), replacementHex: hex(request.replacement),
  };
  const schedule = editSchedule({ warpId, nodes, edges }, ids, wire);
  const bytes = encodeInput(warpId, wire, schedule).length / hexDigitsPerByte;
  assert.ok(bytes <= inputCap, 'encoded input exceeds admission limit');
  return { bytes, nodes: schedule.nodes.length, edges: schedule.edges.length, occurrences: schedule.occurrences.length };
}

export class Refusal extends Error {}

export function replay(initial: Buffer, edits: Edit[]) {
  const empty = new RopeBuilder(new RopeReader(new RecordingView(new GraphState())));
  let state = snapshot(fromBytes(initial), empty);
  let text = initial;
  const samples = [];
  for (const [index, edit] of edits.entries()) {
    const basis = new Basis([new BufferSpec(key, new HeadSpec(state.tree, defaults), { version: BigInt(index) })]);
    const doc = basis.buffers.get(key);
    assert.ok(doc);
    const range: [bigint, bigint] = [BigInt(edit.start), BigInt(edit.end)];
    const request = new Invocation(doc.bufferId, doc.canonicalHead, range, edit.replacement);
    const counts = measure(basis.graph, request);
    const model = new ReplaceRangeModel(basis.graph, request);
    const result = model.run();
    if (!(result instanceof ModelCommit)) {
      throw new Refusal('edit ' + index + ': ' + result.obstruction.message
        + ' counts=' + JSON.stringify(counts) + ' basisLeaves=' + state.lengths.length
        + ' minLeafBytes=' + Math.min(...state.lengths));
    }
    state = snapshot(result.root, model.builder);
    text = Buffer.concat([text.subarray(0, edit.start), edit.replacement, text.subarray(edit.end)]);
    assert.ok(text.equals(model.collect(result.root)), 'model diverged at edit ' + index);
    samples.push({ ...counts, leaves: state.lengths.length, min: Math.min(...state.lengths) });
  }
  return { text, samples };
}
