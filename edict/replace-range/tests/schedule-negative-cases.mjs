// Negative edit schedules (#432): each takes a fixture row's correct
// schedule, breaks one thing, and names the outcome the intent must give.
// A broken schedule must refuse and can never commit a wrong edit. A
// missing or wrong witness proves nothing: the bounded comparison decides,
// so it gives the row's own outcome, and only that comparison reports NoOp.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeCase } from './runtime-cases.mjs';
import { decodeFact, encodeFact } from '../../../tests/support/replace-range-schema-2/schema-2-facts.mts';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'contracts', 'jedit',
  'acceptance', 'replace-range-schema-2', 'replace-range-schema-2.fixtures.json');

const clone = (schedule) => structuredClone(schedule);
const withRows = (schedule, change) => { const next = clone(schedule); change(next); return next; };
// Flips one hex digit of a hex string at the given byte from its end.
const flip = (hex, fromEnd = 1) => {
  const i = hex.length - 2 * fromEnd;
  return hex.slice(0, i) + ((parseInt(hex[i], 16) ^ 1).toString(16)) + hex.slice(i + 1);
};
const leafRow = (s) => s.edges.map((e) => e.node).find((n) => s.nodes[n].nodeType === s.nodes[s.edges[0].node].nodeType
  && s.nodes[n].left === '00'.repeat(32) && s.nodes[n].atomHex.length > 0 && s.occurrences.every((o) => o.node !== n));

/** Each negative case: [name, fixture row id, schedule mutation, expected outcome, builder options?]. */
export const NEGATIVES = Object.freeze([
  ['unknown-schedule-version', 'middle-ascii-insert', (s) => ({ ...clone(s), version: 2n }), 'ClosureInsufficient'],
  // A stale schedule: a row whose atom is not the bytes its id addresses.
  ['stale-leaf-row', 'cross-leaf-rebalance', (s) => withRows(s, (n) => {
    const leaf = n.edges.map((e) => e.node).find((i) => n.occurrences.every((o) => o.node !== i) && n.nodes[i].left === '00'.repeat(32));
    n.nodes[leaf].atomHex = flip(n.nodes[leaf].atomHex);
  }), 'ContentIdentityMismatch'],
  // A wrong length: the root branch claims one more byte than it addresses.
  ['wrong-branch-length', 'cross-leaf-rebalance', (s) => withRows(s, (n) => {
    const root = n.nodes[n.edges[0].node];
    const fields = new Map(decodeFact('Branch', Buffer.from(root.atomHex, 'hex')));
    fields.set('byteLength', fields.get('byteLength') + 1n);
    root.atomHex = Buffer.from(encodeFact(fields)).toString('hex');
  }), 'ContentIdentityMismatch'],
  // A wrong child slot: the root's left and right edge rows trade slots.
  ['swapped-child-slots', 'cross-leaf-rebalance', (s) => withRows(s, (n) => {
    [n.edges[1].slot, n.edges[2].slot] = [n.edges[2].slot, n.edges[1].slot];
  }), 'ClosureInsufficient'],
  // A wrong child row: the root's children name each other's rows.
  ['swapped-child-rows', 'cross-leaf-rebalance', (s) => withRows(s, (n) => {
    [n.edges[1].node, n.edges[2].node] = [n.edges[2].node, n.edges[1].node];
  }), 'ContentIdentityMismatch'],
  // A stated child id that is not the branch's: its content address fails.
  ['wrong-stated-child', 'cross-leaf-rebalance', (s) => withRows(s, (n) => {
    const root = n.nodes[n.edges[0].node];
    root.left = root.right;
  }), 'ContentIdentityMismatch'],
  // A schedule that stops short: the last expanded occurrence and its two edges are dropped.
  ['missing-occurrence', 'cross-leaf-rebalance', (s) => withRows(s, (n) => {
    n.occurrences.pop();
    n.edges.splice(n.edges.length - 2, 2);
  }), 'ClosureInsufficient'],
  // An occurrence the edge rows do not use.
  ['extra-occurrence', 'middle-ascii-insert', (s) => withRows(s, (n) => {
    n.occurrences.push({ edge: n.edges.length + 5, node: 0 });
  }), 'ClosureInsufficient'],
  // A rooted Head whose schedule lists no root.
  ['missing-root', 'middle-ascii-insert', (s) => withRows(s, (n) => { n.edges = []; n.occurrences = n.occurrences.slice(0, 1); }),
    'ContentIdentityMismatch'],
  // An expanded occurrence that names a row other than its edge row's (#432 F-3).
  ['wrong-occurrence-row', 'cross-leaf-rebalance', (s) => withRows(s, (n) => {
    const k = 1;
    n.occurrences[k].node = n.edges.map((e) => e.node).find((i) => i !== n.occurrences[k].node);
  }), 'ClosureInsufficient'],
  // Occurrence 0 names a copy of the Head row under another id (#432 F-3).
  ['wrong-head-occurrence-row', 'cross-leaf-rebalance', (s) => withRows(s, (n) => {
    const head = n.nodes[n.occurrences[0].node];
    n.nodes.push({ ...head, nodeId: flip(head.nodeId) });
    n.occurrences[0].node = n.nodes.length - 1;
  }), 'ContentIdentityMismatch'],
  // A Leaf row no edge row names, with an empty atom (#473): every listed
  // row must be named, so it can never escape validation.
  ['unreferenced-leaf-row', 'middle-ascii-insert', (s) => withRows(s, (n) => {
    const leaf = n.nodes[n.edges.map((e) => e.node).find((i) => n.nodes[i].left === '00'.repeat(32))];
    n.nodes.push({ ...leaf, atomHex: '', nodeId: flip(leaf.nodeId) });
  }), 'ClosureInsufficient'],
  // The edited range of a differing equal-length edit (#432 F-2, item 2).
  // Jim now leaves the range leaves out when the witness is in a boundary leaf. The
  // retired schedule that still expands them must keep committing with the
  // same effects. Without the witness the comparison finds the difference in
  // the first boundary leaf and stops (#430), so the dropped range commits too.
  ['range-expanded-with-witness', 'equal-length-spans-interior-branches', (s) => s, 'Committed', { expandRange: true }],
  ['range-dropped-without-witness', 'equal-length-spans-interior-branches',
    (s) => ({ ...clone(s), witness: { given: false, offset: 0n } }), 'Committed', { expandRange: false }],
  // A witness in an interior leaf with the range dropped: the intent cannot
  // read the witness leaf, so the schedule is insufficient (#437 review).
  ['interior-witness-range-dropped', 'equal-length-differs-in-interior-leaf', (s) => s, 'ClosureInsufficient',
    { expandRange: false }],
  // Sparse-schedule evidence (#434 external review). (b) No witness, and the
  // equal prefix runs into an omitted leaf: the comparison lacks evidence and
  // must refuse. (c) A genuine no-op with its old bytes omitted must never
  // report NoOp. (a), a valid witness with the interior omitted, is the
  // shipped schedule of equal-length-spans-interior-branches.
  ['equal-prefix-into-omitted-leaf', 'equal-length-differs-in-interior-leaf',
    (s) => ({ ...clone(s), witness: { given: false, offset: 0n } }), 'ClosureInsufficient', { expandRange: false }],
  ['no-op-with-range-omitted', 'equal-length-no-op-spans-interior-branches', (s) => s, 'ClosureInsufficient',
    { expandRange: false }],
  // A genuine no-op with the range omitted and a false witness pointing into
  // an omitted leaf: the intent cannot read it and must not commit.
  ['no-op-with-false-omitted-witness', 'equal-length-no-op-spans-interior-branches',
    (s) => ({ ...clone(s), witness: { given: true, offset: 20n } }), 'ClosureInsufficient', { expandRange: false }],
  // Witnesses: none, out of range, on an equal byte. Each falls back to the comparison.
  ['differs-without-witness', 'equal-length-differs-in-first-leaf', (s) => ({ ...clone(s), witness: { given: false, offset: 0n } }),
    'Committed'],
  ['differs-with-out-of-range-witness', 'equal-length-differs-in-first-leaf',
    (s) => ({ ...clone(s), witness: { given: true, offset: 1n << 40n } }), 'Committed'],
  ['no-op-with-witness', 'identical-no-op', (s) => ({ ...clone(s), witness: { given: true, offset: s.witness.offset } }), 'NoOp'],
  ['no-op-with-out-of-range-witness', 'identical-no-op', (s) => ({ ...clone(s), witness: { given: true, offset: 1n << 40n } }), 'NoOp'],
]);

/** The negative cases as runtime cases, each with the outcome it must give. */
export function scheduleNegativeCases(fixtures = FIXTURES) {
  const artifact = JSON.parse(readFileSync(fixtures, 'utf8'));
  const rows = new Map([...artifact.rows, ...artifact.additions].map((row) => [row.id, row]));
  return NEGATIVES.map(([name, rowId, mutate, expect, options]) => {
    const row = rows.get(rowId);
    if (row === undefined) throw new Error(`no fixture row ${rowId}`);
    return { ...runtimeCase(artifact.profile, row, false, mutate, options), id: `schedule-${name}`, expect };
  });
}
