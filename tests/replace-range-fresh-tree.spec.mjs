// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// The fresh nodes an edit builds form a tree (echo#1123, jedit#296). Rope.edict's
// freshNodes walk runs 2 * 128 + 1 = 257 rounds, which is enough only if no fresh
// node is reachable twice from the new root. This checks the reference builder
// that Rope.edict and Flat.edict port, over seeded random ropes and edits: every
// fresh node is reached once, and the walk's queue never needs more than 257
// entries.
import assert from 'node:assert/strict';
import test from 'node:test';
import { fromBytes, NewBranch, NewLeaf, RopeBuilder } from './support/replace-range-schema-2/rope-build.mts';

const WALK_ROUNDS = 257;

// A deterministic generator (mulberry32), so a failure reproduces from its seed.
function generator(seed) {
  let state = seed >>> 0;
  return (limit) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) % limit);
  };
}

const bytes = (random, length) => Uint8Array.from({ length }, () => 0x61 + random(3));

// A basis rope of AVL-joined leaves; its nodes stand for stored nodes.
function basis(builder, random) {
  let rope = null;
  const leaves = 1 + random(200);
  for (let i = 0; i < leaves; i += 1) rope = builder.join(rope, new NewLeaf(bytes(random, 1 + random(random(4) === 0 ? 4096 : 8))));
  return rope;
}

function collect(rope, into) {
  if (rope === null || into.has(rope)) return into;
  into.add(rope);
  if (rope instanceof NewBranch) { collect(rope.left, into); collect(rope.right, into); }
  return into;
}

// freshNodes: a breadth-first walk that descends fresh branches only.
function walk(root, stored) {
  const queue = [root];
  const seen = new Set();
  let freshBranches = 0;
  for (let next = 0; next < queue.length; next += 1) {
    const node = queue[next];
    if (node === null || stored.has(node)) continue;
    assert.ok(!seen.has(node), 'a fresh node is reachable twice');
    seen.add(node);
    if (node instanceof NewBranch) { freshBranches += 1; queue.push(node.left, node.right); }
  }
  return { rounds: queue.length, freshBranches, fresh: seen.size };
}

test('the fresh nodes of an edit form a tree the 257-round walk covers', () => {
  let widest = 0;
  for (let seed = 1; seed <= 400; seed += 1) {
    const random = generator(seed);
    const builder = new RopeBuilder(null);
    const root = basis(builder, random);
    const stored = collect(root, new Set());
    const length = Number(root.byteLength ?? BigInt(root.bytes.length));
    for (let edit = 0; edit < 10; edit += 1) {
      const start = random(length + 1);
      const end = start + random(length - start + 1);
      const replacement = bytes(random, random(4) === 0 ? random(4202) : random(16));
      const result = builder.join(builder.join(builder.prefix(root, BigInt(start)), fromBytes(replacement)),
        builder.suffix(root, BigInt(end)));
      if (result === null) continue;
      const { rounds, freshBranches } = walk(result, stored);
      assert.ok(freshBranches <= 128, `seed ${seed}: ${freshBranches} fresh branches`);
      assert.ok(rounds <= WALK_ROUNDS, `seed ${seed}: walk needs ${rounds} rounds`);
      widest = Math.max(widest, rounds);
    }
  }
  assert.ok(widest > 1, 'the edits built fresh branches');
});

// At the envelope height (14), the widest walk any edit needs: 47 rounds of 257.
test('edits of height-14 ropes stay far inside the 257-round walk', () => {
  const builder = new RopeBuilder(null);
  let widest = 0;
  for (const leaves of [4096, 5000, 6500, 8191]) {
    let root = null;
    for (let i = 0; i < leaves; i += 1) root = builder.join(root, new NewLeaf(Uint8Array.of(0x61 + (i % 3))));
    assert.ok(root.height <= 14n, `height ${root.height}`);
    const stored = collect(root, new Set());
    const length = Number(root.byteLength);
    for (let edit = 0; edit < 40; edit += 1) {
      const start = (edit * 104729 + leaves) % length;
      const end = start + ((edit * 31 + 17) % (length - start + 1));
      const replacement = edit % 2 ? new Uint8Array(4201).fill(0x7a) : new Uint8Array();
      const result = builder.join(builder.join(builder.prefix(root, BigInt(start)), fromBytes(replacement)),
        builder.suffix(root, BigInt(end)));
      if (result !== null) widest = Math.max(widest, walk(result, stored).rounds);
    }
  }
  assert.ok(widest > 1 && widest <= WALK_ROUNDS, `widest walk ${widest}`);
});
