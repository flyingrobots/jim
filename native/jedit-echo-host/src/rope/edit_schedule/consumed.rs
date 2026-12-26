//! The stored branches the authored `ReplaceRange` opens for one edit
//! (jedit#440, comparison (a)). It mirrors
//! `tests/support/replace-range-schema-2/consumed-nodes.mts` exactly: the
//! tightened schedule expands these branches and no others.
//!
//! The walk follows `Plan.edict`: `build.locate` and the leaf rewrite, or
//! `rope.find` at both ends, the prefix and suffix cuts and the joins; then
//! `plan.splits` (`find` after, at both ends); then the witness `find`, or
//! the `sameBytes` chunks up to the first difference. It reads only claims:
//! a node's decoded atom and a branch's single left and right child. A
//! branch opens only if its claims agree with its children's (sums, height,
//! balance) and its height is 2..=64; a leaf holds 1..=4,096 bytes. Anything
//! else is malformed, and the caller keeps the retired selector.

use std::collections::{BTreeMap, BTreeSet};
use std::rc::Rc;

use warp_core::{NodeId, TypeId};

use super::{fact, RopeRows, ScheduleTypes, MAX_LEAF_BYTES};

struct Malformed;

/// The intent's `sameBytes` fold compares at most this many leaf chunks.
const COMPARE_CHUNKS: u32 = 64;
type Walk<T> = Result<T, Malformed>;

#[derive(Clone)]
struct Stored<'g> {
    id: NodeId,
    /// This occurrence's slots from the root, `L` or `R` each.
    path: String,
    leaf: bool,
    length: u64,
    breaks: u64,
    height: u64,
    bytes: &'g [u8],
}

#[derive(Clone)]
enum Rope<'g> {
    Stored(Stored<'g>),
    Leaf(u64),
    Branch(Rc<(Rope<'g>, Rope<'g>)>, u64, u64),
}

impl Rope<'_> {
    fn length(&self) -> u64 {
        match self {
            Rope::Stored(node) => node.length,
            Rope::Leaf(length) | Rope::Branch(_, length, _) => *length,
        }
    }
    fn height(&self) -> u64 {
        match self {
            Rope::Stored(node) => node.height,
            Rope::Leaf(_) => 1,
            Rope::Branch(_, _, height) => *height,
        }
    }
    fn is_leaf(&self) -> bool {
        match self {
            Rope::Stored(node) => node.leaf,
            Rope::Leaf(_) => true,
            Rope::Branch(..) => false,
        }
    }
}

fn branch<'g>(left: Rope<'g>, right: Rope<'g>) -> Walk<Rope<'g>> {
    let length = left.length().checked_add(right.length()).ok_or(Malformed)?;
    let height = left
        .height()
        .max(right.height())
        .checked_add(1)
        .ok_or(Malformed)?;
    Ok(Rope::Branch(Rc::new((left, right)), length, height))
}

struct Claims<'g, G: RopeRows> {
    rows: &'g G,
    types: ScheduleTypes,
    cache: BTreeMap<String, (Stored<'g>, Stored<'g>)>,
    opened: BTreeSet<String>,
}

impl<'g, G: RopeRows> Claims<'g, G> {
    fn child(&self, from: &NodeId, ty: &TypeId) -> Walk<NodeId> {
        match self.rows.targets(from, ty).as_slice() {
            [only] => Ok(*only),
            _ => Err(Malformed),
        }
    }

    fn describe(&self, id: NodeId) -> Walk<Stored<'g>> {
        let ty = self.rows.node_type(&id).ok_or(Malformed)?;
        let (_, atom) = self.rows.atom(&id).ok_or(Malformed)?;
        if ty == self.types.branch {
            let (length, breaks, height) = fact::branch_metrics(atom).ok_or(Malformed)?;
            if !(2..=64).contains(&height) {
                return Err(Malformed);
            }
            return Ok(Stored {
                id,
                path: String::new(),
                leaf: false,
                length,
                breaks,
                height,
                bytes: &[],
            });
        }
        if ty == self.types.leaf {
            let (bytes, breaks) = fact::leaf_fact(atom).ok_or(Malformed)?;
            if bytes.is_empty() || bytes.len() > MAX_LEAF_BYTES {
                return Err(Malformed);
            }
            let length = u64::try_from(bytes.len()).map_err(|_| Malformed)?;
            return Ok(Stored {
                id,
                path: String::new(),
                leaf: true,
                length,
                breaks,
                height: 1,
                bytes,
            });
        }
        Err(Malformed)
    }

    fn expand(&mut self, node: &Stored<'g>, record: bool) -> Walk<(Stored<'g>, Stored<'g>)> {
        if record {
            self.opened.insert(node.path.clone());
        }
        if let Some(known) = self.cache.get(&node.path) {
            return Ok(known.clone());
        }
        if node.leaf {
            return Err(Malformed);
        }
        let mut left = self.describe(self.child(&node.id, &self.types.left)?)?;
        let mut right = self.describe(self.child(&node.id, &self.types.right)?)?;
        left.path = format!("{}L", node.path);
        right.path = format!("{}R", node.path);
        let length = left.length.checked_add(right.length);
        let breaks = left.breaks.checked_add(right.breaks);
        let tallest = left.height.max(right.height);
        let skew = left.height.abs_diff(right.height);
        if length != Some(node.length)
            || breaks != Some(node.breaks)
            || tallest.checked_add(1) != Some(node.height)
            || skew > 1
        {
            return Err(Malformed);
        }
        self.cache
            .insert(node.path.clone(), (left.clone(), right.clone()));
        Ok((left, right))
    }

    // ---- rope-build.mts: prefix, suffix and AVL join ----

    fn children(&mut self, rope: &Rope<'g>) -> Walk<(Rope<'g>, Rope<'g>)> {
        match rope {
            Rope::Branch(pair, ..) => Ok((pair.0.clone(), pair.1.clone())),
            Rope::Leaf(_) => Err(Malformed),
            Rope::Stored(node) => {
                let (left, right) = self.expand(node, true)?;
                Ok((Rope::Stored(left), Rope::Stored(right)))
            }
        }
    }

    fn prefix(&mut self, rope: Rope<'g>, offset: u64) -> Walk<Option<Rope<'g>>> {
        if offset == 0 {
            return Ok(None);
        }
        if offset == rope.length() {
            return Ok(Some(rope));
        }
        if rope.is_leaf() {
            return Ok(Some(Rope::Leaf(offset)));
        }
        let (left, right) = self.children(&rope)?;
        if offset <= left.length() {
            return self.prefix(left, offset);
        }
        let rest = self.prefix(right, offset.checked_sub(left.length()).ok_or(Malformed)?)?;
        self.join(Some(left), rest)
    }

    fn suffix(&mut self, rope: Rope<'g>, offset: u64) -> Walk<Option<Rope<'g>>> {
        if offset == 0 {
            return Ok(Some(rope));
        }
        if offset == rope.length() {
            return Ok(None);
        }
        if rope.is_leaf() {
            return Ok(Some(Rope::Leaf(
                rope.length().checked_sub(offset).ok_or(Malformed)?,
            )));
        }
        let (left, right) = self.children(&rope)?;
        if offset < left.length() {
            let rest = self.suffix(left, offset)?;
            return self.join(rest, Some(right));
        }
        self.suffix(right, offset.checked_sub(left.length()).ok_or(Malformed)?)
    }

    fn join(&mut self, left: Option<Rope<'g>>, right: Option<Rope<'g>>) -> Walk<Option<Rope<'g>>> {
        let (left, right) = match (left, right) {
            (None, other) | (other, None) => return Ok(other),
            (Some(left), Some(right)) => (left, right),
        };
        let (hl, hr) = (left.height(), right.height());
        if hl > hr.saturating_add(1) {
            return self.join_right(left, right).map(Some);
        }
        if hr > hl.saturating_add(1) {
            return self.join_left(left, right).map(Some);
        }
        branch(left, right).map(Some)
    }

    fn join_right(&mut self, tall: Rope<'g>, short: Rope<'g>) -> Walk<Rope<'g>> {
        let (left, inner) = self.children(&tall)?;
        if inner.height() <= short.height().saturating_add(1) {
            let joined = branch(inner, short)?;
            if joined.height() <= left.height().saturating_add(1) {
                return branch(left, joined);
            }
            let rotated = self.rotate_right(joined)?;
            let result = branch(left, rotated)?;
            return self.rotate_left(result);
        }
        let joined = self.join_right(inner, short)?;
        let fits = joined.height() <= left.height().saturating_add(1);
        let result = branch(left, joined)?;
        if fits {
            Ok(result)
        } else {
            self.rotate_left(result)
        }
    }

    fn join_left(&mut self, short: Rope<'g>, tall: Rope<'g>) -> Walk<Rope<'g>> {
        let (inner, right) = self.children(&tall)?;
        if inner.height() <= short.height().saturating_add(1) {
            let joined = branch(short, inner)?;
            if joined.height() <= right.height().saturating_add(1) {
                return branch(joined, right);
            }
            let rotated = self.rotate_left(joined)?;
            let result = branch(rotated, right)?;
            return self.rotate_right(result);
        }
        let joined = self.join_left(short, inner)?;
        let fits = joined.height() <= right.height().saturating_add(1);
        let result = branch(joined, right)?;
        if fits {
            Ok(result)
        } else {
            self.rotate_right(result)
        }
    }

    fn rotate_left(&mut self, rope: Rope<'g>) -> Walk<Rope<'g>> {
        let (left, right) = self.children(&rope)?;
        let (middle, outer) = self.children(&right)?;
        branch(branch(left, middle)?, outer)
    }

    fn rotate_right(&mut self, rope: Rope<'g>) -> Walk<Rope<'g>> {
        let (left, right) = self.children(&rope)?;
        let (outer, middle) = self.children(&left)?;
        branch(outer, branch(middle, right)?)
    }

    // ---- rope.find ----

    fn find(
        &mut self,
        root: &Stored<'g>,
        offset: u64,
        after: bool,
        record: bool,
    ) -> Walk<(Stored<'g>, u64)> {
        let (mut node, mut local) = (root.clone(), offset);
        let mut depth = 0_u32;
        while !node.leaf {
            if depth > 16 {
                return Err(Malformed);
            }
            depth = depth.saturating_add(1);
            let (left, right) = self.expand(&node, record)?;
            let go_left = if after {
                local < left.length
            } else {
                local <= left.length
            };
            if go_left {
                node = left;
            } else {
                local = local.checked_sub(left.length).ok_or(Malformed)?;
                node = right;
            }
        }
        Ok((node, local))
    }
}

/// `fromBytes(replacement)`'s shape: lengths and heights only.
fn from_bytes(bytes: &[u8]) -> Walk<Option<Rope<'static>>> {
    if bytes.is_empty() {
        return Ok(None);
    }
    if bytes.len() <= MAX_LEAF_BYTES {
        return Ok(Some(Rope::Leaf(
            u64::try_from(bytes.len()).map_err(|_| Malformed)?,
        )));
    }
    let mut middle = bytes.len().checked_div(2).unwrap_or(0);
    while middle > 0 && bytes.get(middle).is_some_and(|b| (0x80..=0xbf).contains(b)) {
        middle = middle.saturating_sub(1);
    }
    let (head, tail) = bytes.split_at(middle);
    let left = from_bytes(head)?.ok_or(Malformed)?;
    let right = from_bytes(tail)?.ok_or(Malformed)?;
    branch(left, right).map(Some)
}

/// The occurrences (slot paths from the root) of the stored branches the
/// plan opens for this edit, or `None` when the consumed paths are
/// malformed. A repeated subtree is opened only where the plan reaches it.
pub(super) fn consumed_branches<G: RopeRows>(
    rows: &G,
    types: ScheduleTypes,
    head: NodeId,
    start: u64,
    end: u64,
    replacement: &[u8],
) -> Option<BTreeSet<String>> {
    let mut claims = Claims {
        rows,
        types,
        cache: BTreeMap::new(),
        opened: BTreeSet::new(),
    };
    match walk(&mut claims, head, start, end, replacement) {
        Ok(true) => Some(claims.opened),
        Ok(false) | Err(Malformed) => None,
    }
}

fn walk<'g, G: RopeRows>(
    c: &mut Claims<'g, G>,
    head: NodeId,
    start: u64,
    end: u64,
    replacement: &[u8],
) -> Walk<bool> {
    let roots = c.rows.targets(&head, &c.types.root);
    let root = match roots.as_slice() {
        [] => return Ok(true),
        [only] => c.describe(*only)?,
        _ => return Ok(false),
    };
    if start > end || end > root.length {
        return Ok(false);
    }
    let width = end.checked_sub(start).ok_or(Malformed)?;
    let rep_len = u64::try_from(replacement.len()).map_err(|_| Malformed)?;

    // build.locate and the leaf case.
    let (mut node, mut s, mut e) = (root.clone(), start, end);
    let leaf_case;
    loop {
        if node.leaf {
            let length = i128::from(node.length)
                .checked_sub(i128::from(e.saturating_sub(s)))
                .and_then(|n| n.checked_add(i128::from(rep_len)))
                .unwrap_or(0);
            leaf_case = length > 0 && length <= 4096;
            break;
        }
        let (left, right) = c.expand(&node, true)?;
        if e <= left.length {
            node = left;
        } else if left.length <= s {
            s = s.checked_sub(left.length).ok_or(Malformed)?;
            e = e.checked_sub(left.length).ok_or(Malformed)?;
            node = right;
        } else {
            leaf_case = false;
            break;
        }
    }
    if !leaf_case {
        c.find(&root, start, false, true)?;
        c.find(&root, end, false, true)?;
        let prefix = c.prefix(Rope::Stored(root.clone()), start)?;
        let left = c.join(prefix, from_bytes(replacement)?)?;
        let suffix = c.suffix(Rope::Stored(root.clone()), end)?;
        c.join(left, suffix)?;
    }
    c.find(&root, start, true, true)?;
    c.find(&root, end, true, true)?;

    let equal_length = start < end && width == rep_len;
    let witness = if equal_length {
        first_difference(c, &root, start, end, replacement)?
    } else {
        None
    };
    if let Some(offset) = witness {
        c.find(&root, offset, true, true)?;
    } else if start < end {
        let mut pos = start;
        let mut chunks = 0;
        while pos < end && chunks < COMPARE_CHUNKS {
            chunks = chunks.saturating_add(1);
            let (leaf, local) = c.find(&root, pos, true, true)?;
            let chunk = leaf
                .length
                .saturating_sub(local)
                .min(end.saturating_sub(pos));
            if chunk == 0 {
                break;
            }
            let theirs = slice(leaf.bytes, local, chunk);
            let ours = slice(replacement, pos.saturating_sub(start), chunk);
            if !equal_length || theirs != ours {
                break;
            }
            pos = pos.saturating_add(chunk);
        }
    }
    Ok(true)
}

fn slice(bytes: &[u8], from: u64, count: u64) -> Option<&[u8]> {
    let from = usize::try_from(from).ok()?;
    let to = from.checked_add(usize::try_from(count).ok()?)?;
    bytes.get(from..to)
}

fn first_difference<'g, G: RopeRows>(
    c: &mut Claims<'g, G>,
    root: &Stored<'g>,
    start: u64,
    end: u64,
    replacement: &[u8],
) -> Walk<Option<u64>> {
    let mut pos = start;
    while pos < end {
        let (leaf, local) = c.find(root, pos, true, false)?;
        let chunk = leaf
            .length
            .saturating_sub(local)
            .min(end.saturating_sub(pos));
        if chunk == 0 {
            return Ok(None);
        }
        let mut i = 0;
        while i < chunk {
            let theirs = slice(leaf.bytes, local.saturating_add(i), 1);
            let ours = slice(replacement, pos.saturating_sub(start).saturating_add(i), 1);
            if theirs != ours {
                return Ok(Some(pos.saturating_add(i)));
            }
            i = i.saturating_add(1);
        }
        pos = pos.saturating_add(chunk);
    }
    Ok(None)
}
