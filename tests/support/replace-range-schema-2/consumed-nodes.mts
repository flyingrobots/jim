// The stored branches the authored ReplaceRange opens for one invocation
// (jedit#440, comparison (a)): the tightened schedule expands exactly these.
//
// It follows the authored plan (rope/src/Plan.edict), not the retired
// selector:
//   - build.locate from the root while one child holds [start, end];
//   - the leaf rewrite when the located leaf's result is 1-4,096 bytes;
//   - otherwise rope.find(start) and rope.find(end), flat.cut for the prefix
//     and suffix, and rope.join, through rope-build.mts, whose prefix, suffix
//     and join open the same nodes as flat.cut and rope.join (flat-cut.spec);
//   - plan.splits: rope.find(start, after) and rope.find(end, after);
//   - the witness: rope.find(offset, after) when it is given and in range;
//   - build.sameBytes: rope.find(pos, after) for each compared chunk, until
//     the first difference or the end of the range.
// A branch is opened when any of these descends through it. Every stored node
// reached is decoded and every opened branch's claims are checked (Claims), so
// a malformed node on the consumed paths makes the caller fall back to the
// retired selector, keeping today's malformed-input outcomes there.
import { hex, unhex } from './content-address-v1.mts';
import { StoredNode } from './rope-reader.mts';
import type { RopeReader } from './rope-reader.mts';
import { fromBytes, RopeBuilder } from './rope-build.mts';
import { bytesField, decodeFact, MAX_LEAF_BYTES, uintField } from './schema-2-facts.mts';
import type { CaseEdge, CaseGraph, CaseNode, Ids, Invocation } from './edit-schedule.mts';

class Malformed extends Error {}

/** A stored node at one occurrence: `path` is its slots from the root, 'L' or 'R' each. */
class Placed extends StoredNode {
  readonly path: string;
  constructor(node: StoredNode, path: string) {
    super(node.id, node.isLeaf, [node.byteLength, node.lineBreaks, node.height], node.bytes);
    this.path = path;
  }
}

/** The intent's sameBytes fold compares at most this many leaf chunks (Build.edict). */
const COMPARE_CHUNKS = 64;

// Reads the claims the walk needs, and nothing more: a node's decoded atom,
// and a branch's single left and right child. A branch is opened only if its
// claims agree with its children's (byte length and line-break sums, height
// and balance) and its height is at most 64; a leaf holds 1-4,096 bytes.
// Anything else is malformed and the caller keeps the retired selector. It
// hashes nothing: the intent authenticates every scheduled row itself.
class Claims {
  readonly nodes: Map<string, CaseNode>;
  readonly out = new Map<string, CaseEdge[]>();
  readonly ids: Ids;
  readonly cache = new Map<string, readonly [Placed, Placed]>();
  constructor(graph: CaseGraph, ids: Ids) {
    this.ids = ids;
    this.nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    for (const edge of graph.edges) this.out.set(edge.from, [...(this.out.get(edge.from) ?? []), edge]);
  }

  child(from: string, edgeType: string): string {
    const found = (this.out.get(from) ?? []).filter((edge) => edge.edgeType === edgeType);
    if (found.length !== 1) throw new Malformed(`${from} has ${found.length} ${edgeType} edges`);
    return found[0]!.to;
  }

  describe(id: string): StoredNode {
    const node = this.nodes.get(id);
    try {
      if (node?.nodeType === this.ids.branch) {
        const fields = decodeFact('Branch', unhex(node.atomHex));
        const metrics = [uintField(fields, 'byteLength'), uintField(fields, 'lineBreaks'), uintField(fields, 'height')] as const;
        if (metrics[2] < 2n || metrics[2] > 64n) throw new Malformed(`${id} height`);
        return new StoredNode(unhex(id), false, metrics, new Uint8Array());
      }
      if (node?.nodeType === this.ids.leaf) {
        const fields = decodeFact('Leaf', unhex(node.atomHex));
        const bytes = bytesField(fields, 'bytes');
        if (bytes.length === 0 || bytes.length > MAX_LEAF_BYTES) throw new Malformed(`${id} holds ${bytes.length} bytes`);
        return new StoredNode(unhex(id), true, [BigInt(bytes.length), uintField(fields, 'lineBreaks'), 1n], bytes);
      }
    } catch (error) {
      if (error instanceof Malformed) throw error;
      throw new Malformed(`${id} does not decode`);
    }
    throw new Malformed(`${id} is not a rope node`);
  }

  expand(branch: Placed): readonly [Placed, Placed] {
    const id = hex(branch.id);
    const known = this.cache.get(branch.path);
    if (known !== undefined) return known;
    if (branch.isLeaf) throw new Malformed(`${id} is a leaf`);
    const children = [new Placed(this.describe(this.child(id, this.ids.left)), `${branch.path}L`),
      new Placed(this.describe(this.child(id, this.ids.right)), `${branch.path}R`)] as const;
    const [left, right] = children;
    const tallest = left.height > right.height ? left.height : right.height;
    const skew = left.height - right.height;
    if (left.byteLength + right.byteLength !== branch.byteLength || left.lineBreaks + right.lineBreaks !== branch.lineBreaks
      || branch.height !== tallest + 1n || skew > 1n || skew < -1n) throw new Malformed(`${id} disagrees with its children`);
    this.cache.set(branch.path, children);
    return children;
  }
}

/**
 * The occurrences (paths from the root) of the stored branches the plan opens, or undefined when the
 * consumed paths are malformed. A repeated subtree is opened only where the plan reaches it.
 */
export function consumedBranches(graph: CaseGraph, ids: Ids, invocation: Invocation): Set<string> | undefined {
  const reader = new Claims(graph, ids);
  const opened = new Set<string>();
  const open = (node: Placed): readonly [Placed, Placed] => {
    opened.add(node.path);
    return reader.expand(node);
  };
  try {
    const roots = (reader.out.get(invocation.basisHeadId) ?? []).filter((edge) => edge.edgeType === ids.root);
    if (roots.length !== 1) return roots.length === 0 ? opened : undefined;
    const root = new Placed(reader.describe(roots[0]!.to), '');
    const total = root.byteLength;
    const start = BigInt(invocation.startByte);
    const end = BigInt(invocation.endByte);
    const replacement = unhex(invocation.replacementHex);
    if (start > end || end > total) return undefined;

    const seek = (offset: bigint, after: boolean, quiet: boolean): readonly [StoredNode, bigint] => {
      let [node, local] = [root, offset];
      for (let depth = 0; !node.isLeaf; depth += 1) {
        if (depth > 16) throw new Malformed('find exceeds the height bound');
        const [left, right] = quiet ? reader.expand(node) : open(node);
        const goLeft = after ? local < left.byteLength : local <= left.byteLength;
        [node, local] = goLeft ? [left, local] : [right, local - left.byteLength];
      }
      return [node, local];
    };
    const find = (offset: bigint, after: boolean) => seek(offset, after, false);

    // build.locate and the leaf case.
    let [node, s, e] = [root, start, end];
    let leafCase = false;
    for (;;) {
      if (node.isLeaf) {
        const length = node.bytes.length - Number(e - s) + replacement.length;
        leafCase = length > 0 && length <= MAX_LEAF_BYTES;
        break;
      }
      const [left, right] = open(node);
      if (e <= left.byteLength) node = left;
      else if (left.byteLength <= s) [node, s, e] = [right, s - left.byteLength, e - left.byteLength];
      else break;
    }
    if (!leafCase) {
      find(start, false);
      find(end, false);
      const builder = new RopeBuilder({ expand: open } as unknown as RopeReader);
      const prefix = builder.prefix(root, start);
      const left = builder.join(prefix, fromBytes(replacement));
      builder.join(left, builder.suffix(root, end));
    }
    find(start, true);
    find(end, true);

    // The no-op decision: the witness, else the chunked comparison.
    const equalLength = start < end && end - start === BigInt(replacement.length);
    const witness = equalLength ? firstDifference((o, a) => seek(o, a, true), start, end, replacement) : undefined;
    if (witness !== undefined) find(witness, true);
    else if (start < end) {
      // sameBytes runs its first chunk for any non-empty range, and on until
      // a difference for an equal-length edit.
      let pos = start;
      for (let chunks = 0; pos < end && chunks < COMPARE_CHUNKS; chunks += 1) {
        const [leaf, local] = find(pos, true);
        const chunk = BigInt(Math.min(leaf.bytes.length - Number(local), Number(end - pos)));
        if (chunk <= 0n) break;
        const theirs = leaf.bytes.subarray(Number(local), Number(local + chunk));
        const ours = replacement.subarray(Number(pos - start), Number(pos - start + chunk));
        if (!equalLength || hex(theirs) !== hex(ours)) break;
        pos += chunk;
      }
    }
    return opened;
  } catch (error) {
    if (error instanceof Malformed) return undefined;
    throw error;
  }
}

function firstDifference(find: (offset: bigint, after: boolean) => readonly [StoredNode, bigint], start: bigint, end: bigint,
  replacement: Uint8Array): bigint | undefined {
  let pos = start;
  while (pos < end) {
    const [leaf, local] = find(pos, true);
    const chunk = Math.min(leaf.bytes.length - Number(local), Number(end - pos));
    if (chunk <= 0) return undefined;
    for (let i = 0; i < chunk; i += 1) {
      if (leaf.bytes[Number(local) + i] !== replacement[Number(pos - start) + i]) return pos + BigInt(i);
    }
    pos += BigInt(chunk);
  }
  return undefined;
}

