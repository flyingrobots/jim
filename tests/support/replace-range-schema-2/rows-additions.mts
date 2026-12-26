// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// Schema-2-only rows. They supplement the 40 retained ids and replace none.
import { encodeFact, MAX_INSERTED_BYTES, U64_MAX } from './schema-2-facts.mts';
import { repeat, utf8 } from './fixture-basis.mts';
import { branch, buffer, claims, ExpectCommitted, ExpectObstructed, head, invoke, leaf, RowSpec } from './row-spec.mts';

/** Distinct, deterministic ASCII so constructed leaves never share content. */
function alphabet(length: number): Uint8Array {
  return Uint8Array.from({ length }, (_, index) => 0x61 + (index % 26));
}

function addition(id: string, obligation: string, decision?: string): { id: string; mapping: 'addition';
  obligation: string; decision?: string } {
  return decision === undefined ? { id, mapping: 'addition', obligation } : { id, mapping: 'addition', obligation, decision };
}

/**
 * The ruling on lawfully addressed nodes with a non-rope edge set (jedit#461, DL-0159): a version-1 schedule states
 * one left and one right child id for a branch and none for a leaf, and the program authenticates each row over that
 * statement, so identity fails before structure.
 */
const SCHEDULE_V1_IDENTITY = 'Schedule v1 (jedit#461, DL-0159): the program authenticates each row over the edge set '
  + 'the schedule states (one left and one right child id for a branch, none for a leaf). This stored edge set cannot '
  + 'be stated, so identity fails before structure: ContentIdentityMismatch at closure validation.';

/** Leaf sizes fromBytes must produce, worked by hand: halve at the boundary at or before the middle. */
const CONSTRUCTOR_LEAVES: ReadonlyMap<number, readonly number[]> = new Map([
  [4097, [2048, 2049]], [8193, [4096, 2048, 2049]], [8194, [2048, 2049, 2048, 2049]]]);

const SHARED_LEAF = leaf('a');
// 32 two-byte leaves in a perfect tree of height 6.
const INTERIOR_LEAVES = Array.from({ length: 32 }, (_, index) => String.fromCharCode(0x41 + (index % 26)).repeat(2));
const INTERIOR_TEXT = INTERIOR_LEAVES.join('');
function balanced(texts: readonly string[]): ReturnType<typeof leaf> | ReturnType<typeof branch> {
  if (texts.length === 1) return leaf(texts[0]!);
  const middle = texts.length / 2;
  return branch(balanced(texts.slice(0, middle)), balanced(texts.slice(middle)));
}
const EQUAL_LEAF = leaf(repeat('z', 2100));
// jedit#440: a minimal AVL tree of height 7 (21 two-byte leaves), the deepest
// shape per leaf, so the tightened schedule opens only part of each spine.
const DEEP_LEAVES = Array.from({ length: 21 }, (_, index) => String.fromCharCode(0x61 + (index % 26)).repeat(2));
const DEEP_TEXT = DEEP_LEAVES.join('');
function minimal(texts: readonly string[], height: number): ReturnType<typeof leaf> | ReturnType<typeof branch> {
  if (height === 1) return leaf(texts[0]!);
  if (height === 2) return branch(leaf(texts[0]!), leaf(texts[1]!));
  const fib = (h: number): number => (h <= 1 ? 1 : h === 2 ? 2 : fib(h - 1) + fib(h - 2));
  const split = fib(height - 1);
  return branch(minimal(texts.slice(0, split), height - 1), minimal(texts.slice(split), height - 2));
}
// 16 equal two-byte leaves: every equal subtree is one node with many occurrences.
const REPEATED_LEAVES = Array.from({ length: 16 }, () => 'aa');

export const ADDITION_ROWS: readonly RowSpec[] = [
  // jedit#440: the tightened schedule on deep, shared and sparse shapes.
  new RowSpec(addition('deep-avl-spanning-rebalance',
    'A replacement spanning most of a minimal AVL tree of height 7: the cuts and joins rebalance, and the edit commits'),
  [buffer('deep-avl-spanning-rebalance', head(minimal(DEEP_LEAVES, 7)))],
  invoke(3n, 37n, 'Q'),
  new ExpectCommitted([utf8(DEEP_TEXT), utf8(`${DEEP_TEXT.slice(0, 3)}Q${DEEP_TEXT.slice(37)}`)], [2, 1, 1, 1, 2, 2])),
  new RowSpec(addition('deep-avl-interior-witness',
    'An equal-length replacement over a minimal AVL tree whose first difference lies in an interior leaf: the edit commits'),
  [buffer('deep-avl-interior-witness', head(minimal(DEEP_LEAVES, 7)))],
  invoke(1n, 41n, `${DEEP_TEXT.slice(1, 20)}#${DEEP_TEXT.slice(21, 41)}`),
  new ExpectCommitted([utf8(DEEP_TEXT), utf8(`${DEEP_TEXT.slice(0, 20)}#${DEEP_TEXT.slice(21)}`)], [1, 40, 1])),
  new RowSpec(addition('repeated-subtrees-spanning-delete',
    'A delete spanning a tree whose equal subtrees repeat: each occurrence is cut on its own, and the edit commits'),
  [buffer('repeated-subtrees-spanning-delete', head(balanced(REPEATED_LEAVES)))],
  invoke(3n, 27n, 'b'),
  new ExpectCommitted([utf8(REPEATED_LEAVES.join('')), utf8(`aaab${'a'.repeat(5)}`)], [2, 1, 1, 1, 2, 2])),
  new RowSpec(addition('shared-head-two-buffers',
    'Positive shared Head: two Buffers share one content-identical Head; editing one leaves the other attached',
    'Both buffers import the same file, so their heads are one node. Sharing is valid; only the edited '
    + 'buffer\'s slot moves.'),
  [buffer('shared-head-left', head(leaf('shared'))),
    buffer('shared-head-right', head(leaf('shared')), { importFrom: 'shared-head-left' })],
  invoke(0n, 0n, 'x', { buffer: 'shared-head-left' }),
  new ExpectCommitted([utf8('shared'), utf8('xshared')], [7])),
  new RowSpec(addition('equal-leaf-second-position',
    '"aa" stored as one shared leaf; editing the second "a" addresses the second position'),
  [buffer('equal-leaf-second-position', head(branch(SHARED_LEAF, SHARED_LEAF)))],
  invoke(1n, 2n, 'b'),
  new ExpectCommitted([utf8('aa'), utf8('ab')], [1, 1], [utf8('a')])),
  // An equal-length replacement that differs in the first leaf: the no-op
  // comparison stops at the first difference and must not refuse the edit.
  new RowSpec(addition('equal-length-differs-in-first-leaf',
    'Equal-length replacement over two leaves that differs in the first: the no-op check stops early and the edit commits'),
  [buffer('equal-length-differs-in-first-leaf', head(branch(leaf('AAAA'), leaf('BBBB'))))],
  invoke(0n, 8n, 'XAAABBBB'),
  new ExpectCommitted([utf8('AAAABBBB'), utf8('XAAABBBB')], [8])),
  // An equal-length replacement whose range holds whole interior branches
  // below the outer spines (#432 F-2): only the no-op range expansion reaches
  // them. With a witness the intent must not need the leaves inside the range.
  new RowSpec(addition('equal-length-spans-interior-branches',
    'Equal-length replacement whose range holds whole interior branches, differing at its first byte: the edit commits'),
  [buffer('equal-length-spans-interior-branches', head(balanced(INTERIOR_LEAVES)))],
  invoke(1n, 63n, `x${INTERIOR_TEXT.slice(2, 63)}`),
  new ExpectCommitted([utf8(INTERIOR_TEXT), utf8(`${INTERIOR_TEXT[0]}x${INTERIOR_TEXT.slice(2)}`)], [1, 62, 1])),
  // The same range, but the first difference lies in leaf 10 (offset 20),
  // which no boundary path or sibling spine reaches (#437 review).
  new RowSpec(addition('equal-length-differs-in-interior-leaf',
    'Equal-length replacement whose range holds whole interior branches, differing first in an interior leaf: the edit commits'),
  [buffer('equal-length-differs-in-interior-leaf', head(balanced(INTERIOR_LEAVES)))],
  invoke(1n, 63n, `${INTERIOR_TEXT.slice(1, 20)}x${INTERIOR_TEXT.slice(21, 63)}`),
  new ExpectCommitted([utf8(INTERIOR_TEXT), utf8(`${INTERIOR_TEXT.slice(0, 20)}x${INTERIOR_TEXT.slice(21)}`)], [1, 62, 1])),
  // A genuine no-op over the same interior range: the schedule must carry the
  // range so the comparison can prove NoOp (#434 external review, gap c).
  new RowSpec(addition('equal-length-no-op-spans-interior-branches',
    'Equal-length replacement over whole interior branches that equals the bytes it replaces: NoOp'),
  [buffer('equal-length-no-op-spans-interior-branches', head(balanced(INTERIOR_LEAVES)))],
  invoke(1n, 63n, INTERIOR_TEXT.slice(1, 63)),
  new ExpectObstructed('NoOp', 'no-op')),
  new RowSpec(addition('equal-content-new-leaves',
    'Two equal new leaves: the proposal ensures one node, and both text positions remain'),
  [buffer('equal-content-new-leaves', head(null))],
  invoke(0n, 0n, repeat('z', 8192)),
  // Decision (#296 intermediate v1 envelope): 8,192 inserted bytes exceed 4,201.
  new ExpectObstructed('ResourceLimitExceeded', 'envelope')),
  // jedit#296, echo#1123: equal content inside the envelope. The proposal
  // ensures each repeated id once; Echo refuses a node ensured twice.
  new RowSpec(addition('equal-content-new-leaves-in-envelope',
    'Two equal new leaves inside the envelope: the proposal ensures one leaf node, and both text positions remain'),
  [buffer('equal-content-new-leaves-in-envelope', head(null))],
  invoke(0n, 0n, repeat('z', 4200)),
  new ExpectCommitted([utf8(''), repeat('z', 4200)], [2100, 2100])),
  new RowSpec(addition('equal-content-new-branches',
    'Equal new branches: inserting four equal leaves\' worth between two equal stored leaves builds two fresh '
    + 'branches with equal content; the proposal ensures that branch once'),
  [buffer('equal-content-new-branches', head(branch(EQUAL_LEAF, EQUAL_LEAF)))],
  invoke(2100n, 2100n, repeat('z', 4200)),
  new ExpectCommitted([repeat('z', 4200), repeat('z', 8400)], [2100, 2100, 2100, 2100], [repeat('z', 2100)])),
  ...[4097, 8193, 8194].map((length) => new RowSpec(addition(`constructor-${length}-bytes`,
    `fromBytes over ${length} bytes: leaf and branch counts follow the constructor, not ceil(n / 4096)`),
  [buffer(`constructor-${length}-bytes`, head(null))],
  invoke(0n, 0n, alphabet(length)),
  // Decision (#296 intermediate v1 envelope): above 4,201 inserted bytes is an envelope refusal.
  length > MAX_INSERTED_BYTES ? new ExpectObstructed('ResourceLimitExceeded', 'envelope')
    : new ExpectCommitted([utf8(''), alphabet(length)], CONSTRUCTOR_LEAVES.get(length)!))),
  new RowSpec(addition('invalid-utf8-replacement',
    'Invalid UTF-8 replacement bytes: typed outcome at the replacement check'),
  [buffer('invalid-utf8-replacement', head(leaf('abc')))],
  invoke(0n, 1n, Uint8Array.of(0xff)),
  new ExpectObstructed('ReplacementNotUtf8', 'replacement')),
  new RowSpec(addition('branch-missing-right-edge',
    'A branch stored without its right edge; its id is its true address, so admission allows it',
    SCHEDULE_V1_IDENTITY),
  [buffer('branch-missing-right-edge', head(branch(leaf('ab'), leaf('cd'), { edges: [['left', leaf('ab')]] })))],
  invoke(0n, 1n, 'x'),
  new ExpectObstructed('ContentIdentityMismatch', 'closure-validation')),
  new RowSpec(addition('branch-duplicate-left-edge',
    'A branch with two left edges to different targets; distinct edges, so admission allows it',
    SCHEDULE_V1_IDENTITY),
  [buffer('branch-duplicate-left-edge', head(branch(leaf('ab'), leaf('cd'),
    { edges: [['left', leaf('ab')], ['left', leaf('zz')], ['right', leaf('cd')]] })))],
  invoke(0n, 1n, 'x'),
  new ExpectObstructed('ContentIdentityMismatch', 'closure-validation')),
  new RowSpec(addition('branch-wrong-type-edge',
    'A branch whose second child hangs from a root-typed edge instead of right',
    'Marked bridge-admissible by identity alone; whether Echo\'s graph schema admits a Branch-to-root edge depends on '
    + 'the unpublished jedit.text@2 schema, which may refuse it earlier with SchemaViolation. '
    + SCHEDULE_V1_IDENTITY),
  [buffer('branch-wrong-type-edge', head(branch(leaf('ab'), leaf('cd'),
    { edges: [['left', leaf('ab')], ['root', leaf('cd')]] })))],
  invoke(0n, 1n, 'x'),
  new ExpectObstructed('ContentIdentityMismatch', 'closure-validation')),
  new RowSpec(addition('branch-height-exceeds-u8',
    'Codec half of branch-height-u32-max-at-zero: a U32::MAX height does not decode as U8'),
  [buffer('branch-height-exceeds-u8', head(branch(leaf(repeat('a', 4096)), leaf('b'), {
    atom: encodeFact(new Map([['byteLength', 4097n], ['lineBreaks', 0n], ['height', 0xffff_ffffn]])),
    claims: claims({ height: 2n }) })))],
  invoke(0n, 0n, 'x'),
  new ExpectObstructed('FactMalformed', 'closure-validation')),
  new RowSpec(addition('malformed-closure-masks-no-op',
    'A malformed closure whose claimed bytes would make the edit a NoOp is still MalformedRope',
    'The retained no-op-mask rows cannot reach NoOp in schema 2 (their lengths differ). Here the replacement '
    + 'equals the bytes it replaces, so an implementation that checked no-op before validating would report NoOp.'),
  [buffer('malformed-closure-masks-no-op', head(branch(leaf(repeat('a', 4096)), leaf('b'),
    { claims: claims({ byteLength: 4098n }) })))],
  invoke(0n, 1n, 'a'),
  new ExpectObstructed('MalformedRope', 'closure-validation', ['no-op'])),
  new RowSpec(addition('empty-root-masks-no-op',
    'An empty root claiming one byte is MalformedRope even for an edit that is trivially NoOp',
    'An empty range with an empty replacement is NoOp on any valid rope; validation must come first.'),
  [buffer('empty-root-masks-no-op', head(null, { claims: claims({ byteLength: 1n }) }))],
  invoke(0n, 0n, ''),
  new ExpectObstructed('MalformedRope', 'closure-validation', ['no-op'])),
  new RowSpec(addition('new-head-line-count-overflow',
    'The edit\'s own new head: inserting a line break past U64::MAX lines is ArithmeticOverflow at counters',
    'An untouched sibling claims U64::MAX - 1 line breaks; the root and head agree with it, so validation passes.'),
  [buffer('new-head-line-count-overflow', head(branch(
    branch(leaf('a'), leaf('b'), { claims: claims({ lineBreaks: U64_MAX - 1n }) }), leaf('c'))))],
  invoke(3n, 3n, '\n'),
  new ExpectObstructed('ArithmeticOverflow', 'counters')),
  new RowSpec(addition('new-head-extent-overflow',
    'The edit\'s own new head: growing the text past U64::MAX bytes is ArithmeticOverflow at counters',
    'An untouched sibling claims U64::MAX - 1 bytes; the edit appends one byte at the claimed end.'),
  [buffer('new-head-extent-overflow', head(branch(
    branch(leaf('a'), leaf('b'), { claims: claims({ byteLength: U64_MAX - 1n }) }), leaf('c'))))],
  invoke(U64_MAX, U64_MAX, 'x'),
  new ExpectObstructed('ArithmeticOverflow', 'counters')),
  new RowSpec(addition('branch-extra-edge-type',
    'A branch whose id is its true address over left, right and an extra anchor edge',
    'Echo admission hashes the complete edge set, so the id is lawful and the node is admitted. '
    + 'Echo\'s graph schema may refuse the anchor edge from a Branch earlier, with SchemaViolation. '
    + SCHEDULE_V1_IDENTITY),
  [buffer('branch-extra-edge-type', head(branch(leaf('ab'), leaf('cd'),
    { edges: [['left', leaf('ab')], ['right', leaf('cd')], ['anchor', leaf('zz')]] })))],
  invoke(0n, 1n, 'x'),
  new ExpectObstructed('ContentIdentityMismatch', 'closure-validation')),
  new RowSpec(addition('leaf-with-edge',
    'A leaf whose id is its true address over one outgoing edge; leaves have none',
    'Echo admission hashes the complete edge set, so the id is lawful and the node is admitted. '
    + 'Echo\'s graph schema may refuse a Leaf edge earlier, with SchemaViolation. '
    + SCHEDULE_V1_IDENTITY),
  [buffer('leaf-with-edge', head(branch(leaf('ab', { edges: [['left', leaf('zz')]] }), leaf('cd'))))],
  invoke(3n, 4n, 'x'),
  new ExpectObstructed('ContentIdentityMismatch', 'closure-validation')),
  new RowSpec(addition('head-sequence-at-limit-no-op',
    'A NoOp at U64::MAX sequence is still NoOp: no-op precedes the counter checks',
    'Pins the order of the no-op and counter checks with a fixture that fails both.'),
  [buffer('head-sequence-at-limit-no-op', head(leaf('abc'), { claims: claims({ sequence: U64_MAX }) }))],
  invoke(1n, 1n, ''),
  new ExpectObstructed('NoOp', 'no-op', ['counters'])),
];
