// The checked edit schedule Jim sends with a ReplaceRange invocation
// (jedit#432, rope-pains §6d Q2), schedule version 1.
//
// The schedule names every node row the authored intent may visit, so the
// intent reads no tree. This builder walks the basis graph from the basis
// Head with the same expansion rule the retired closure selector used
// (boundary paths, both outer spines of each sibling hanging off a boundary
// path, and every branch inside [start, end] of an equal-length edit unless
// its first differing byte lies in a boundary leaf), in
// breadth-first order: arena position p is edge row p, occurrence 0 is the
// Head, and the k-th expanded branch's children are edge rows 2k - 1 and 2k.
// Rows are unique values; a row that occurs twice is one row with two
// occurrences. For an equal-length edit it also names a witness: the first
// offset in [start, end) whose basis byte differs from the replacement.
//
// It decides nothing. A malformed graph gives the schedule the graph has,
// and the intent's checks decide the outcome.
import { bytesField, decodeFact, uintField, U64_MAX } from './schema-2-facts.mts';
import { consumedBranches } from './consumed-nodes.mts';

export const SCHEDULE_VERSION = 1n;
const MAX_NODES = 256;
const MAX_EDGES = 256;
const MAX_OCCURRENCES = 128;
const MAX_TEXT_NODES = 1 << 16;
const MAX_TEXT_BYTES = 1 << 26;
const ABSENT_ID = '00'.repeat(32);

const BOUNDARY = 0n;
const LEFT_SPINE = 1n;
const RIGHT_SPINE = 2n;
const SIBLING = 3n;
const RANGE = 4n;
const LEFT_SLOT = 1n;
const RIGHT_SLOT = 2n;

export interface CaseNode { id: string; nodeType: string; atomType: string; atomHex: string }
export interface CaseEdge { id: string; from: string; to: string; edgeType: string }
export interface CaseGraph { warpId: string; nodes: CaseNode[]; edges: CaseEdge[] }
export interface Ids { leaf: string; branch: string; root: string; left: string; right: string }
export interface Invocation { basisHeadId: string; startByte: string; endByte: string; replacementHex: string }

export interface ScheduleRow { atomHex: string; atomType: string; nodeId: string; nodeType: string; left: string; right: string }
export interface ScheduleEdge { from: number; node: number; slot: number }
export interface ScheduleOccurrence { edge: number; node: number }
export interface Schedule {
  version: bigint;
  nodes: ScheduleRow[];
  edges: ScheduleEdge[];
  occurrences: ScheduleOccurrence[];
  witness: { given: boolean; offset: bigint };
}

interface Guide { lo: bigint; hi: bigint; mode: bigint; start: bigint; end: bigint; range: boolean }
interface Claim { length: bigint; branch: boolean; ok: boolean }

const unhex = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text, 'hex'));

class View {
  readonly nodes: Map<string, CaseNode>;
  readonly out: Map<string, CaseEdge[]>;
  readonly ids: Ids;
  constructor(graph: CaseGraph, ids: Ids) {
    this.ids = ids;
    this.nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    this.out = new Map();
    for (const edge of graph.edges) this.out.set(edge.from, [...(this.out.get(edge.from) ?? []), edge]);
  }

  child(from: string, edgeType: string): string | undefined {
    const found = (this.out.get(from) ?? []).filter((edge) => edge.edgeType === edgeType);
    return found.length === 1 ? found[0]!.to : undefined;
  }

  claim(id: string): Claim {
    const node = this.nodes.get(id);
    try {
      if (node?.nodeType === this.ids.branch) {
        return { length: uintField(decodeFact('Branch', unhex(node.atomHex)), 'byteLength'), branch: true, ok: true };
      }
      if (node?.nodeType === this.ids.leaf) {
        return { length: BigInt(bytesField(decodeFact('Leaf', unhex(node.atomHex)), 'bytes').length), branch: false, ok: true };
      }
    } catch {
      // A row that does not decode claims nothing, as in the codec.
    }
    return { length: 0n, branch: false, ok: false };
  }

  // The first offset in [start, end) whose basis byte differs from the
  // replacement, found locally: it seeks to start by the stated child
  // extents, visits only the subtrees that meet [start, end) and stops at the
  // first difference (#434 external review). Every occurrence is visited on
  // its own; nothing is deduplicated. Any malformed or over-budget node on
  // that path gives no witness, and the intent's comparison decides.
  // `boundary` says the witness leaf holds start or end - 1.
  seek(root: string | undefined, start: bigint, end: bigint, replacement: Uint8Array,
    walk: { nodes: number }): { offset: bigint; boundary: boolean } | undefined {
    if (root === undefined) return undefined;
    const top = this.claim(root);
    if (!top.ok || end > top.length || end - start > BigInt(MAX_TEXT_BYTES)) return undefined;
    let found: { offset: bigint; boundary: boolean } | undefined;
    const go = (id: string | undefined, lo: bigint, depth: number): boolean => {
      if (id === undefined || depth > 64 || walk.nodes === 0) return false;
      walk.nodes -= 1;
      const node = this.nodes.get(id);
      if (node?.nodeType === this.ids.leaf) {
        let bytes: Uint8Array;
        try {
          bytes = bytesField(decodeFact('Leaf', unhex(node.atomHex)), 'bytes');
        } catch {
          return false;
        }
        const hi = lo + BigInt(bytes.length);
        for (let offset = lo > start ? lo : start; offset < hi && offset < end; offset += 1n) {
          if (bytes[Number(offset - lo)] !== replacement[Number(offset - start)]) {
            found = { offset, boundary: (lo <= start && start < hi) || (lo <= end - 1n && end - 1n < hi) };
            return false;
          }
        }
        return true;
      }
      if (node?.nodeType !== this.ids.branch) return false;
      const left = this.child(id, this.ids.left);
      const claim = left === undefined ? undefined : this.claim(left);
      if (!claim?.ok) return false;
      const mid = lo + claim.length;
      if (start < mid && !go(left, lo, depth + 1)) return false;
      if (end > mid && !go(this.child(id, this.ids.right), mid, depth + 1)) return false;
      return true;
    };
    go(root, 0n, 0);
    return found;
  }
}

const holds = (lo: bigint, hi: bigint, offset: bigint): boolean => lo <= offset && offset <= hi;

function childMode(g: Guide, slot: bigint, lo: bigint, hi: bigint): bigint {
  if (g.mode === LEFT_SPINE || g.mode === RIGHT_SPINE || g.mode === RANGE) return g.mode;
  if (g.mode === SIBLING) return slot === LEFT_SLOT ? LEFT_SPINE : RIGHT_SPINE;
  if (holds(lo, hi, g.start) || holds(lo, hi, g.end)) return BOUNDARY;
  if (g.range && g.start <= lo && hi <= g.end) return RANGE;
  return SIBLING;
}

const wanted = (mode: bigint, slot: bigint): boolean =>
  !(mode === LEFT_SPINE && slot === RIGHT_SLOT) && !(mode === RIGHT_SPINE && slot === LEFT_SLOT);

// The retired selector's decision for a child in a slot under its parent's guide.
function select(g: Guide, slot: bigint, child: Claim): { expand: boolean; guide: Guide } {
  const span = g.lo <= g.hi ? g.hi - g.lo : 0n;
  const fits = child.ok && g.lo <= g.hi && child.length <= span;
  const lo = slot !== RIGHT_SLOT ? g.lo : child.length <= g.hi ? g.hi - child.length : 0n;
  const sum = g.lo + child.length;
  const hi = slot !== RIGHT_SLOT ? (sum <= U64_MAX ? sum : g.hi) : g.hi;
  const mode = childMode(g, slot, lo, hi);
  const parentMode = g.mode === LEFT_SPINE || g.mode === RIGHT_SPINE ? g.mode : BOUNDARY;
  return { expand: fits && child.branch && wanted(parentMode, slot), guide: { ...g, lo, hi, mode } };
}

/** Why no schedule could be built; `count` is the total the plan would need. */
export class ScheduleError extends Error {
  readonly kind: 'TooManyRows' | 'TooManyEdges' | 'TooManyOccurrences';
  readonly count: number;
  constructor(kind: 'TooManyRows' | 'TooManyEdges' | 'TooManyOccurrences', count: number) {
    const [noun, cap] = kind === 'TooManyRows' ? ['rows', MAX_NODES]
      : kind === 'TooManyEdges' ? ['edges', MAX_EDGES] : ['occurrences', MAX_OCCURRENCES];
    super(`schedule names ${count} ${noun}, more than ${cap}`);
    this.kind = kind;
    this.count = count;
    this.name = 'ScheduleError';
  }
}

/**
 * Admit one expansion (an occurrence and its `children` edges) over a
 * schedule that already holds `occurrences` and `edges`, or refuse it. A
 * plan that needs more is refused, never sent truncated (#446).
 */
export function admitExpansion(occurrences: number, edges: number, children: number): void {
  if (occurrences + 1 > MAX_OCCURRENCES) throw new ScheduleError('TooManyOccurrences', occurrences + 1);
  if (edges + children > MAX_EDGES) throw new ScheduleError('TooManyEdges', edges + children);
}

/** The version-1 schedule for one invocation over one basis graph. */
//
// The range expansion is skipped when the witness lies in a boundary leaf
// (#432 item 2). `expandRange: true` forces
// it and `false` forbids it. Jim sends neither; negative cases use them to
// build the retired expanded schedule and to drop the range without a witness
// (#432 follow-up F-2). `truncate` is described at its use.
export function editSchedule(graph: CaseGraph, ids: Ids, invocation: Invocation,
  options: { expandRange?: boolean; stats?: { witnessNodes: number }; consumed?: boolean; truncate?: boolean } = {}): Schedule {
  const view = new View(graph, ids);
  const start = BigInt(invocation.startByte);
  const end = BigInt(invocation.endByte);
  const replacement = unhex(invocation.replacementHex);
  const equalLength = start <= end && end - start === BigInt(replacement.length);
  const nodes: ScheduleRow[] = [];
  const index = new Map<string, number>();
  const rowOf = (id: string): number => {
    const known = index.get(id);
    if (known !== undefined) return known;
    const node = view.nodes.get(id);
    const branch = node?.nodeType === ids.branch;
    nodes.push({
      atomHex: node?.atomHex ?? '', atomType: node?.atomType ?? ABSENT_ID, nodeId: id, nodeType: node?.nodeType ?? ABSENT_ID,
      left: (branch ? view.child(id, ids.left) : undefined) ?? ABSENT_ID,
      right: (branch ? view.child(id, ids.right) : undefined) ?? ABSENT_ID,
    });
    index.set(id, nodes.length - 1);
    return nodes.length - 1;
  };

  const head = invocation.basisHeadId;
  const occurrences: ScheduleOccurrence[] = [{ edge: 0, node: rowOf(head) }];
  const edges: ScheduleEdge[] = [];
  // Positions waiting to be decided, each with the guide the selector gave it.
  const queue: { id: string; guide: Guide; expand: boolean; path: string }[] = [];
  const root = view.child(head, ids.root);
  let witness = { given: false, offset: 0n };
  let boundary = false;
  if (equalLength && start < end) {
    const walk = { nodes: MAX_TEXT_NODES };
    const found = view.seek(root, start, end, replacement, walk);
    if (options.stats) options.stats.witnessNodes = MAX_TEXT_NODES - walk.nodes;
    if (found) {
      witness = { given: true, offset: found.offset };
      boundary = found.boundary;
    }
  }
  // Expand the edited range unless the witness lies in a boundary leaf (the
  // leaf holding start or end - 1): then the intent reads the witness from a
  // boundary path and never reaches the range rows (#432 item 2, first cut).
  // A witness in an interior leaf still needs the range (#437 review).
  const range = equalLength && (options.expandRange ?? !boundary);
  // The tightened selection (jedit#440): expand exactly the branches the
  // plan opens; a malformed consumed path keeps the retired selector.
  const consumed = (options.consumed ?? true) && options.expandRange === undefined
    ? consumedBranches(graph, ids, invocation) : undefined;
  // Decided per occurrence (its path of slots from the root), so a repeated
  // subtree is expanded only where the plan reaches it.
  const decide = (path: string, picked: { expand: boolean; guide: Guide }) =>
    ({ ...(consumed === undefined ? picked : { ...picked, expand: consumed.has(path) }), path });
  if (root !== undefined) {
    const headGuide: Guide = { lo: 0n, hi: U64_MAX, mode: BOUNDARY, start, end, range };
    const decided = select(headGuide, 0n, view.claim(root));
    edges.push({ from: 0, node: rowOf(root), slot: 0 });
    queue.push({ id: root, ...decide('', decided) });
  }
  for (let p = 0; p < queue.length; p += 1) {
    const { id, guide, expand, path } = queue[p]!;
    if (!expand) continue;
    // `truncate` keeps the pre-#446 builder, which skipped expansions past
    // the occurrence cap and stopped at the edge cap: a negative case uses it to show the operation
    // still refuses the incomplete schedule a careless host would send.
    if (options.truncate && edges.length >= MAX_EDGES) break;
    if (options.truncate && occurrences.length >= MAX_OCCURRENCES) continue;
    const children = ([[LEFT_SLOT, ids.left], [RIGHT_SLOT, ids.right]] as const)
      .flatMap(([slot, edgeType]) => {
        const child = view.child(id, edgeType);
        return child === undefined ? [] : [[slot, child] as const];
      });
    // Capacity is checked before the expansion is admitted (#446).
    admitExpansion(occurrences.length, edges.length, children.length);
    const k = occurrences.length;
    occurrences.push({ edge: p, node: rowOf(id) });
    for (const [slot, child] of children) {
      edges.push({ from: k, node: rowOf(child), slot: Number(slot) });
      queue.push({ id: child, ...decide(path + (slot === LEFT_SLOT ? 'L' : 'R'), select(guide, slot, view.claim(child))) });
    }
  }
  if (nodes.length > MAX_NODES) throw new ScheduleError('TooManyRows', nodes.length);

  return { version: SCHEDULE_VERSION, nodes, edges, occurrences, witness };
}

// ---- the canonical input ----
//
// Edict's canonical CBOR: records are maps with text keys sorted by their
// encoded bytes, lists are arrays, Bool is a simple value and U64 an
// unsigned integer.

type Value = bigint | boolean | Uint8Array | Value[] | { [key: string]: Value };

function head(major: number, argument: bigint): number[] {
  if (argument < 24n) return [(major << 5) | Number(argument)];
  for (const [size, info] of [[1, 24], [2, 25], [4, 26], [8, 27]] as const) {
    if (argument < 1n << BigInt(8 * size)) {
      const out = [(major << 5) | info];
      for (let i = size - 1; i >= 0; i -= 1) out.push(Number((argument >> BigInt(8 * i)) & 0xffn));
      return out;
    }
  }
  throw new Error('argument exceeds u64');
}

function compare(left: readonly number[], right: readonly number[]): number {
  for (let i = 0; i < Math.min(left.length, right.length); i += 1) if (left[i] !== right[i]) return left[i]! - right[i]!;
  return left.length - right.length;
}

function encode(value: Value): number[] {
  if (typeof value === 'bigint') return head(0, value);
  if (typeof value === 'boolean') return [value ? 0xf5 : 0xf4];
  if (value instanceof Uint8Array) return [...head(2, BigInt(value.length)), ...value];
  if (Array.isArray(value)) return [...head(4, BigInt(value.length)), ...value.flatMap(encode)];
  const pairs = Object.entries(value).map(([key, entry]) => {
    const text = [...new TextEncoder().encode(key)];
    return [[...head(3, BigInt(text.length)), ...text], encode(entry)] as const;
  });
  pairs.sort(([left], [right]) => compare(left, right));
  return [...head(5, BigInt(pairs.length)), ...pairs.flatMap(([key, entry]) => [...key, ...entry])];
}

function scheduleValue(schedule: Schedule): Value {
  return {
    version: schedule.version,
    rows: {
      nodes: schedule.nodes.map((row) => ({
        atomBytes: unhex(row.atomHex), atomType: unhex(row.atomType), nodeId: unhex(row.nodeId),
        nodeType: unhex(row.nodeType), left: unhex(row.left), right: unhex(row.right),
      })),
      edges: schedule.edges.map((edge) => ({ from: BigInt(edge.from), node: BigInt(edge.node), slot: BigInt(edge.slot) })),
      occurrences: schedule.occurrences.map((occ) => ({ edge: BigInt(occ.edge), node: BigInt(occ.node) })),
    },
    witness: { given: schedule.witness.given, offset: schedule.witness.offset },
  };
}

/** The canonical CBOR invocation input, schedule included, as hex. */
export function encodeInput(warpId: string, invocation: Invocation & { bufferId: string }, schedule: Schedule): string {
  return Buffer.from(encode({
    warpId: unhex(warpId), bufferId: unhex(invocation.bufferId), basisHeadId: unhex(invocation.basisHeadId),
    startByte: BigInt(invocation.startByte), endByte: BigInt(invocation.endByte),
    replacement: unhex(invocation.replacementHex), schedule: scheduleValue(schedule),
  })).toString('hex');
}
