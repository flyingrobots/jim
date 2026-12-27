//! Proof fixture for the checked edit schedule (jedit#432, rope-pains §6d Q2),
//! schedule version 1.
//!
//! The proof sends the schedule inside the authored `ReplaceRange` invocation input.
//! It names every node row the intent may visit, so the intent reads no tree.
//! This builder walks Jim's own schema-2 rope rows in the graph store, from
//! the basis Head, with the expansion rule of the retired closure selector:
//! boundary paths, both outer spines of each sibling hanging off a boundary
//! path, and every branch inside [start, end] of an equal-length edit unless
//! its first differing byte lies in a boundary leaf (#432 item 2). The
//! walk is breadth-first: arena position `p` is edge row `p`, occurrence 0 is
//! the Head, and the k-th expanded branch's children are edge rows `2k - 1`
//! and `2k`. Rows are unique values; a row that occurs twice is one row with
//! two occurrences. For an equal-length edit it also names a witness: the
//! first offset in [start, end) whose basis byte differs from the
//! replacement.
//!
//! It decides nothing. A malformed graph gives the schedule the graph has,
//! and the intent's checks decide the outcome. It must produce exactly the
//! schedule of the reference builder
//! `tests/support/replace-range-schema-2/edit-schedule.mts`; the test
//! `replace_range_edit_schedule` holds both to the same vectors.
#![deny(clippy::arithmetic_side_effects)]

use std::collections::BTreeMap;

mod consumed;

use warp_core::{AttachmentValue, GraphStore, GraphView, NodeId, TypeId, WarpId};

/// The schedule version this builder writes.
pub const SCHEDULE_VERSION: u64 = 1;
const MAX_NODES: usize = 256;
const MAX_EDGES: usize = 256;
const MAX_OCCURRENCES: usize = 128;
const MAX_LEAF_BYTES: usize = 4096;
const MAX_TEXT_DEPTH: usize = 64;
/// The witness seek visits at most this many nodes and compares at most
/// [`MAX_TEXT_BYTES`]; past either it finds no witness and the intent's own
/// comparison decides. A shared or self-referencing child cannot blow it up.
const MAX_TEXT_NODES: usize = 1 << 16;
const MAX_TEXT_BYTES: usize = 1 << 26;
const ABSENT: [u8; 32] = [0; 32];

const BOUNDARY: u8 = 0;
const LEFT_SPINE: u8 = 1;
const RIGHT_SPINE: u8 = 2;
const SIBLING: u8 = 3;
const RANGE: u8 = 4;
const LEFT_SLOT: u8 = 1;
const RIGHT_SLOT: u8 = 2;

/// The schema-2 type ids the builder walks by.
#[derive(Clone, Copy, Debug)]
pub struct ScheduleTypes {
    /// Node type of a `Leaf`.
    pub leaf: TypeId,
    /// Node type of a `Branch`.
    pub branch: TypeId,
    /// Edge type Head → root node.
    pub root: TypeId,
    /// Edge type Branch → left child.
    pub left: TypeId,
    /// Edge type Branch → right child.
    pub right: TypeId,
}

/// The edit the schedule is for.
#[derive(Clone, Debug)]
pub struct ScheduleEdit<'a> {
    /// The buffer being edited.
    pub buffer_id: NodeId,
    /// The basis Head the edit applies to.
    pub basis_head_id: NodeId,
    /// First byte replaced.
    pub start_byte: u64,
    /// One past the last byte replaced.
    pub end_byte: u64,
    /// The replacement bytes.
    pub replacement: &'a [u8],
}

/// One unique node row of the schedule.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ScheduleRow {
    /// The node's atom bytes, empty when the node is absent.
    pub atom: Vec<u8>,
    /// The atom's type id, zero when absent.
    pub atom_type: [u8; 32],
    /// The node id.
    pub node_id: [u8; 32],
    /// The node type id, zero when absent.
    pub node_type: [u8; 32],
    /// A branch's left child, zero otherwise.
    pub left: [u8; 32],
    /// A branch's right child, zero otherwise.
    pub right: [u8; 32],
}

/// One edge row: the child in `slot` of occurrence `from` is row `node`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ScheduleEdge {
    /// The parent occurrence.
    pub from: u64,
    /// The child row.
    pub node: u64,
    /// 0 for the root edge, 1 left, 2 right.
    pub slot: u64,
}

/// One expanded occurrence: edge row `edge` names row `node`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ScheduleOccurrence {
    /// The edge row that reaches this occurrence.
    pub edge: u64,
    /// The row.
    pub node: u64,
}

/// The version-1 checked edit schedule.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct EditSchedule {
    /// Always [`SCHEDULE_VERSION`].
    pub version: u64,
    /// Unique node rows.
    pub nodes: Vec<ScheduleRow>,
    /// Edge rows in arena order.
    pub edges: Vec<ScheduleEdge>,
    /// Expanded occurrences in walk order.
    pub occurrences: Vec<ScheduleOccurrence>,
    /// The equal-length non-no-op witness offset, if one exists.
    pub witness: Option<u64>,
}

/// Why no schedule could be built.
#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum ScheduleError {
    /// The walk named more unique rows than the input type admits.
    #[error("schedule names {0} rows, more than {MAX_NODES}")]
    TooManyRows(usize),
    /// The plan needs more edges than the input type admits: the count is
    /// the total an expansion would have reached (#446).
    #[error("schedule names {0} edges, more than {MAX_EDGES}")]
    TooManyEdges(usize),
    /// The plan needs more occurrences than the input type admits: the count
    /// is the total an expansion would have reached (#446).
    #[error("schedule names {0} occurrences, more than {MAX_OCCURRENCES}")]
    TooManyOccurrences(usize),
}

/// The rows the builder reads: Echo's graph store or a view of it.
pub trait RopeRows {
    /// The node's type, if the node exists.
    fn node_type(&self, id: &NodeId) -> Option<TypeId>;
    /// The node's atom, if it has one.
    fn atom(&self, id: &NodeId) -> Option<(TypeId, &[u8])>;
    /// The targets of `id`'s outgoing edges of type `ty`.
    fn targets(&self, id: &NodeId, ty: &TypeId) -> Vec<NodeId>;
}

fn atom_of(value: Option<&AttachmentValue>) -> Option<(TypeId, &[u8])> {
    match value? {
        AttachmentValue::Atom(payload) => Some((payload.type_id, payload.bytes.as_ref())),
        AttachmentValue::Descend(_) => None,
    }
}

impl RopeRows for GraphStore {
    fn node_type(&self, id: &NodeId) -> Option<TypeId> {
        self.node(id).map(|record| record.ty)
    }
    fn atom(&self, id: &NodeId) -> Option<(TypeId, &[u8])> {
        atom_of(self.node_attachment(id))
    }
    fn targets(&self, id: &NodeId, ty: &TypeId) -> Vec<NodeId> {
        self.edges_from(id)
            .filter(|edge| edge.ty == *ty)
            .map(|edge| edge.to)
            .collect()
    }
}

impl RopeRows for GraphView<'_> {
    fn node_type(&self, id: &NodeId) -> Option<TypeId> {
        self.node(id).map(|record| record.ty)
    }
    fn atom(&self, id: &NodeId) -> Option<(TypeId, &[u8])> {
        atom_of(self.node_attachment(id))
    }
    fn targets(&self, id: &NodeId, ty: &TypeId) -> Vec<NodeId> {
        self.edges_from(id)
            .filter(|edge| edge.ty == *ty)
            .map(|edge| edge.to)
            .collect()
    }
}

#[derive(Clone, Copy, Debug)]
struct Guide {
    lo: u64,
    hi: u64,
    mode: u8,
    start: u64,
    end: u64,
    range: bool,
}

#[derive(Clone, Copy, Debug)]
struct Claim {
    length: u64,
    branch: bool,
    ok: bool,
}

const NO_CLAIM: Claim = Claim {
    length: 0,
    branch: false,
    ok: false,
};

struct View<'a, G: RopeRows> {
    rows: &'a G,
    types: ScheduleTypes,
}

impl<G: RopeRows> View<'_, G> {
    fn child(&self, from: &NodeId, ty: &TypeId) -> Option<NodeId> {
        match self.rows.targets(from, ty).as_slice() {
            [only] => Some(*only),
            _ => None,
        }
    }

    fn leaf_bytes(&self, id: &NodeId) -> Option<&[u8]> {
        if self.rows.node_type(id)? != self.types.leaf {
            return None;
        }
        let (_, atom) = self.rows.atom(id)?;
        fact::leaf_bytes(atom)
    }

    fn claim(&self, id: &NodeId) -> Claim {
        let Some(ty) = self.rows.node_type(id) else {
            return NO_CLAIM;
        };
        if ty == self.types.branch {
            let length = self
                .rows
                .atom(id)
                .and_then(|(_, atom)| fact::branch_length(atom));
            return length.map_or(NO_CLAIM, |length| Claim {
                length,
                branch: true,
                ok: true,
            });
        }
        if ty == self.types.leaf {
            return self.leaf_bytes(id).map_or(NO_CLAIM, |bytes| Claim {
                length: u64::try_from(bytes.len()).unwrap_or(u64::MAX),
                branch: false,
                ok: true,
            });
        }
        NO_CLAIM
    }

    /// The first offset in `[start, end)` whose basis byte differs from
    /// `replacement`, found locally: it seeks to `start` by the stated child
    /// extents, visits only the subtrees that meet `[start, end)` and stops
    /// at the first difference. Every occurrence is visited on its own. Any
    /// malformed or over-budget node on that path gives no witness. The flag
    /// says the witness leaf holds `start` or `end - 1`.
    fn seek(
        &self,
        root: Option<NodeId>,
        start: u64,
        end: u64,
        replacement: &[u8],
        nodes: &mut usize,
    ) -> Option<(u64, bool)> {
        let root = root?;
        let top = self.claim(&root);
        if !top.ok || end > top.length || end.saturating_sub(start) > as_u64(MAX_TEXT_BYTES) {
            return None;
        }
        let mut seek = Seek {
            view: self,
            start,
            end,
            replacement,
            nodes,
            found: None,
        };
        seek.go(Some(root), 0, 0);
        seek.found
    }
}

struct Seek<'v, 'r, 'g, G: RopeRows> {
    view: &'v View<'g, G>,
    start: u64,
    end: u64,
    replacement: &'r [u8],
    nodes: &'v mut usize,
    found: Option<(u64, bool)>,
}

impl<G: RopeRows> Seek<'_, '_, '_, G> {
    /// `true` to keep scanning, `false` once a difference is found or the
    /// path is malformed or over budget.
    fn go(&mut self, id: Option<NodeId>, lo: u64, depth: usize) -> bool {
        let Some(id) = id else { return false };
        if depth > MAX_TEXT_DEPTH {
            return false;
        }
        let Some(left_nodes) = self.nodes.checked_sub(1) else {
            return false;
        };
        *self.nodes = left_nodes;
        let view = self.view;
        let ty = view.rows.node_type(&id);
        if ty == Some(view.types.leaf) {
            let Some(bytes) = view.leaf_bytes(&id) else {
                return false;
            };
            let hi = lo.saturating_add(as_u64(bytes.len()));
            let last = self.end.saturating_sub(1);
            let mut offset = lo.max(self.start);
            while offset < hi && offset < self.end {
                let old = usize::try_from(offset.saturating_sub(lo))
                    .ok()
                    .and_then(|at| bytes.get(at));
                let new = usize::try_from(offset.saturating_sub(self.start))
                    .ok()
                    .and_then(|at| self.replacement.get(at));
                if old != new {
                    let boundary =
                        (lo <= self.start && self.start < hi) || (lo <= last && last < hi);
                    self.found = Some((offset, boundary));
                    return false;
                }
                offset = offset.saturating_add(1);
            }
            return true;
        }
        if ty != Some(view.types.branch) {
            return false;
        }
        let Some(left) = view.child(&id, &view.types.left) else {
            return false;
        };
        let claim = view.claim(&left);
        if !claim.ok {
            return false;
        }
        let mid = lo.saturating_add(claim.length);
        let next = depth.saturating_add(1);
        if self.start < mid && !self.go(Some(left), lo, next) {
            return false;
        }
        if self.end > mid && !self.go(view.child(&id, &view.types.right), mid, next) {
            return false;
        }
        true
    }
}

const fn holds(lo: u64, hi: u64, offset: u64) -> bool {
    lo <= offset && offset <= hi
}

fn child_mode(g: &Guide, slot: u8, lo: u64, hi: u64) -> u8 {
    if matches!(g.mode, LEFT_SPINE | RIGHT_SPINE | RANGE) {
        return g.mode;
    }
    if g.mode == SIBLING {
        return if slot == LEFT_SLOT {
            LEFT_SPINE
        } else {
            RIGHT_SPINE
        };
    }
    if holds(lo, hi, g.start) || holds(lo, hi, g.end) {
        return BOUNDARY;
    }
    if g.range && g.start <= lo && hi <= g.end {
        return RANGE;
    }
    SIBLING
}

const fn wanted(mode: u8, slot: u8) -> bool {
    !((mode == LEFT_SPINE && slot == RIGHT_SLOT) || (mode == RIGHT_SPINE && slot == LEFT_SLOT))
}

/// The retired selector's decision for a child in a slot under its parent's guide.
fn select(g: &Guide, slot: u8, child: Claim) -> (bool, Guide) {
    let span = g.hi.saturating_sub(g.lo);
    let fits = child.ok && g.lo <= g.hi && child.length <= span;
    let lo = if slot == RIGHT_SLOT {
        g.hi.saturating_sub(child.length)
    } else {
        g.lo
    };
    let hi = if slot == RIGHT_SLOT {
        g.hi
    } else {
        g.lo.checked_add(child.length).unwrap_or(g.hi)
    };
    let mode = child_mode(g, slot, lo, hi);
    let parent_mode = if matches!(g.mode, LEFT_SPINE | RIGHT_SPINE) {
        g.mode
    } else {
        BOUNDARY
    };
    let expand = fits && child.branch && wanted(parent_mode, slot);
    (expand, Guide { lo, hi, mode, ..*g })
}

fn as_u64(value: usize) -> u64 {
    u64::try_from(value).unwrap_or(u64::MAX)
}

struct Rows<'a, G: RopeRows> {
    view: &'a View<'a, G>,
    nodes: Vec<ScheduleRow>,
    index: BTreeMap<NodeId, usize>,
}

impl<G: RopeRows> Rows<'_, G> {
    fn row_of(&mut self, id: NodeId) -> u64 {
        if let Some(known) = self.index.get(&id) {
            return as_u64(*known);
        }
        let view = self.view;
        let node_type = view.rows.node_type(&id);
        let branch = node_type == Some(view.types.branch);
        let child = |ty: &TypeId| {
            if branch {
                view.child(&id, ty).map_or(ABSENT, |c| c.0)
            } else {
                ABSENT
            }
        };
        let (atom_type, atom) = view
            .rows
            .atom(&id)
            .map_or((ABSENT, Vec::new()), |(ty, bytes)| (ty.0, bytes.to_vec()));
        self.nodes.push(ScheduleRow {
            atom,
            atom_type: if node_type.is_some() {
                atom_type
            } else {
                ABSENT
            },
            node_id: id.0,
            node_type: node_type.map_or(ABSENT, |ty| ty.0),
            left: child(&view.types.left),
            right: child(&view.types.right),
        });
        let at = self.nodes.len().saturating_sub(1);
        self.index.insert(id, at);
        as_u64(at)
    }
}

/// Admit one expansion (an occurrence and its `children` edges) over a
/// schedule that already holds `occurrences` and `edges`, or refuse it. A
/// plan that needs more is refused, never sent truncated (#446).
const fn admit_expansion(
    occurrences: usize,
    edges: usize,
    children: usize,
) -> Result<(), ScheduleError> {
    let occurrences = occurrences.saturating_add(1);
    if occurrences > MAX_OCCURRENCES {
        return Err(ScheduleError::TooManyOccurrences(occurrences));
    }
    let edges = edges.saturating_add(children);
    if edges > MAX_EDGES {
        return Err(ScheduleError::TooManyEdges(edges));
    }
    Ok(())
}

/// Build the version-1 schedule for one edit over Jim's rope rows.
///
/// # Errors
/// [`ScheduleError::TooManyOccurrences`] or [`ScheduleError::TooManyEdges`]
/// when the plan needs more occurrences or edges than the input type admits,
/// checked before each expansion; [`ScheduleError::TooManyRows`] when the
/// walk names more rows than it admits.
pub fn edit_schedule<G: RopeRows>(
    rows: &G,
    types: ScheduleTypes,
    edit: &ScheduleEdit<'_>,
) -> Result<EditSchedule, ScheduleError> {
    let view = View { rows, types };
    let (start, end) = (edit.start_byte, edit.end_byte);
    let equal_length =
        start <= end && end.checked_sub(start) == Some(as_u64(edit.replacement.len()));
    let mut table = Rows {
        view: &view,
        nodes: Vec::new(),
        index: BTreeMap::new(),
    };

    let head = edit.basis_head_id;
    let mut occurrences = vec![ScheduleOccurrence {
        edge: 0,
        node: table.row_of(head),
    }];
    let mut edges: Vec<ScheduleEdge> = Vec::new();
    let mut queue: Vec<(NodeId, bool, Guide, String)> = Vec::new();
    let root = view.child(&head, &types.root);
    let mut witness = None;
    let mut boundary = false;
    if equal_length && start < end {
        let mut nodes = MAX_TEXT_NODES;
        if let Some((offset, at_boundary)) =
            view.seek(root, start, end, edit.replacement, &mut nodes)
        {
            witness = Some(offset);
            boundary = at_boundary;
        }
    }
    // Expand the edited range unless the witness lies in a boundary leaf (the
    // leaf holding start or end - 1): then the intent reads the witness from a
    // boundary path and never reaches the range rows (#432 item 2, first cut).
    // A witness in an interior leaf still needs the range (#437 review).
    let range = equal_length && !boundary;
    // The tightened selection (jedit#440): expand exactly the branches the
    // plan opens; a malformed consumed path keeps the retired selector.
    let consumed = consumed::consumed_branches(rows, types, head, start, end, edit.replacement);
    // Decided per occurrence (its slot path from the root), so a repeated
    // subtree is expanded only where the plan reaches it.
    let decide = |path: &str, picked: (bool, Guide)| match &consumed {
        Some(set) => (set.contains(path), picked.1),
        None => picked,
    };
    if let Some(root) = root {
        let head_guide = Guide {
            lo: 0,
            hi: u64::MAX,
            mode: BOUNDARY,
            start,
            end,
            range,
        };
        let (expand, guide) = decide("", select(&head_guide, 0, view.claim(&root)));
        edges.push(ScheduleEdge {
            from: 0,
            node: table.row_of(root),
            slot: 0,
        });
        queue.push((root, expand, guide, String::new()));
    }
    let mut p = 0;
    while p < queue.len() {
        let Some((id, expand, guide, path)) = queue.get(p).cloned() else {
            break;
        };
        let position = as_u64(p);
        p = p.saturating_add(1);
        if !expand {
            continue;
        }
        let children: Vec<(u8, NodeId)> = [(LEFT_SLOT, types.left), (RIGHT_SLOT, types.right)]
            .into_iter()
            .filter_map(|(slot, ty)| view.child(&id, &ty).map(|child| (slot, child)))
            .collect();
        // Capacity is checked before the expansion is admitted (#446).
        admit_expansion(occurrences.len(), edges.len(), children.len())?;
        let k = as_u64(occurrences.len());
        occurrences.push(ScheduleOccurrence {
            edge: position,
            node: table.row_of(id),
        });
        for (slot, child) in children {
            edges.push(ScheduleEdge {
                from: k,
                node: table.row_of(child),
                slot: u64::from(slot),
            });
            let at = format!("{path}{}", if slot == LEFT_SLOT { 'L' } else { 'R' });
            let (expand, next) = decide(&at, select(&guide, slot, view.claim(&child)));
            queue.push((child, expand, next, at));
        }
    }
    if table.nodes.len() > MAX_NODES {
        return Err(ScheduleError::TooManyRows(table.nodes.len()));
    }

    Ok(EditSchedule {
        version: SCHEDULE_VERSION,
        nodes: table.nodes,
        edges,
        occurrences,
        witness,
    })
}

/// The canonical CBOR invocation input of the authored `ReplaceRange`,
/// schedule included, exactly as Jim sends it.
pub fn encode_input(warp: WarpId, edit: &ScheduleEdit<'_>, schedule: &EditSchedule) -> Vec<u8> {
    use cbor::Value as V;
    let rows = V::map(vec![
        (
            "nodes",
            V::List(
                schedule
                    .nodes
                    .iter()
                    .map(|row| {
                        V::map(vec![
                            ("atomBytes", V::Bytes(row.atom.clone())),
                            ("atomType", V::Bytes(row.atom_type.to_vec())),
                            ("nodeId", V::Bytes(row.node_id.to_vec())),
                            ("nodeType", V::Bytes(row.node_type.to_vec())),
                            ("left", V::Bytes(row.left.to_vec())),
                            ("right", V::Bytes(row.right.to_vec())),
                        ])
                    })
                    .collect(),
            ),
        ),
        (
            "edges",
            V::List(
                schedule
                    .edges
                    .iter()
                    .map(|edge| {
                        V::map(vec![
                            ("from", V::Uint(edge.from)),
                            ("node", V::Uint(edge.node)),
                            ("slot", V::Uint(edge.slot)),
                        ])
                    })
                    .collect(),
            ),
        ),
        (
            "occurrences",
            V::List(
                schedule
                    .occurrences
                    .iter()
                    .map(|occ| {
                        V::map(vec![
                            ("edge", V::Uint(occ.edge)),
                            ("node", V::Uint(occ.node)),
                        ])
                    })
                    .collect(),
            ),
        ),
    ]);
    let value = V::map(vec![
        ("warpId", V::Bytes(warp.0.to_vec())),
        ("bufferId", V::Bytes(edit.buffer_id.0.to_vec())),
        ("basisHeadId", V::Bytes(edit.basis_head_id.0.to_vec())),
        ("startByte", V::Uint(edit.start_byte)),
        ("endByte", V::Uint(edit.end_byte)),
        ("replacement", V::Bytes(edit.replacement.to_vec())),
        (
            "schedule",
            V::map(vec![
                ("version", V::Uint(schedule.version)),
                ("rows", rows),
                (
                    "witness",
                    V::map(vec![
                        ("given", V::Bool(schedule.witness.is_some())),
                        ("offset", V::Uint(schedule.witness.unwrap_or(0))),
                    ]),
                ),
            ]),
        ),
    ]);
    let mut out = Vec::new();
    value.encode(&mut out);
    out
}

/// The canonical CBOR subset the input uses: records are maps with text keys
/// sorted by their encoded bytes, lists are arrays, `Bool` is a simple value
/// and `U64` an unsigned integer.
mod cbor {
    pub(super) enum Value {
        Uint(u64),
        Bool(bool),
        Bytes(Vec<u8>),
        List(Vec<Value>),
        Map(Vec<(String, Value)>),
    }

    impl Value {
        pub(super) fn map(entries: Vec<(&str, Value)>) -> Self {
            Self::Map(
                entries
                    .into_iter()
                    .map(|(key, value)| (key.to_owned(), value))
                    .collect(),
            )
        }

        pub(super) fn encode(&self, out: &mut Vec<u8>) {
            match self {
                Self::Uint(value) => head(out, 0, *value),
                Self::Bool(value) => out.push(if *value { 0xf5 } else { 0xf4 }),
                Self::Bytes(bytes) => {
                    head(out, 2, super::as_u64(bytes.len()));
                    out.extend_from_slice(bytes);
                }
                Self::List(items) => {
                    head(out, 4, super::as_u64(items.len()));
                    items.iter().for_each(|item| item.encode(out));
                }
                Self::Map(entries) => {
                    let mut pairs: Vec<(Vec<u8>, Vec<u8>)> = entries
                        .iter()
                        .map(|(key, value)| {
                            let mut k = Vec::new();
                            head(&mut k, 3, super::as_u64(key.len()));
                            k.extend_from_slice(key.as_bytes());
                            let mut v = Vec::new();
                            value.encode(&mut v);
                            (k, v)
                        })
                        .collect();
                    pairs.sort();
                    head(out, 5, super::as_u64(pairs.len()));
                    for (key, value) in pairs {
                        out.extend_from_slice(&key);
                        out.extend_from_slice(&value);
                    }
                }
            }
        }
    }

    fn head(out: &mut Vec<u8>, major: u8, argument: u64) {
        let major = major << 5;
        match argument {
            0..=23 => out.push(major | u8::try_from(argument).unwrap_or(0)),
            24..=0xff => {
                out.push(major | 24);
                out.push(u8::try_from(argument).unwrap_or(0));
            }
            0x100..=0xffff => {
                out.push(major | 25);
                out.extend_from_slice(&u16::try_from(argument).unwrap_or(0).to_be_bytes());
            }
            0x1_0000..=0xffff_ffff => {
                out.push(major | 26);
                out.extend_from_slice(&u32::try_from(argument).unwrap_or(0).to_be_bytes());
            }
            _ => {
                out.push(major | 27);
                out.extend_from_slice(&argument.to_be_bytes());
            }
        }
    }
}

/// Strict decoding of the two schema-2 facts the walk needs. A fact decodes
/// only when it is canonical CBOR and exactly its closed record, with every
/// bound held; anything else claims nothing.
mod fact {
    use super::MAX_LEAF_BYTES;

    enum Item<'a> {
        Uint(u64),
        Bytes(&'a [u8]),
        Other,
    }

    struct Reader<'a> {
        bytes: &'a [u8],
        at: usize,
    }

    impl<'a> Reader<'a> {
        fn take(&mut self, count: usize) -> Option<&'a [u8]> {
            let end = self.at.checked_add(count)?;
            let out = self.bytes.get(self.at..end)?;
            self.at = end;
            Some(out)
        }

        /// A canonical (shortest-form, definite-length) head.
        fn head(&mut self) -> Option<(u8, u64)> {
            let first = *self.take(1)?.first()?;
            let (major, info) = (first >> 5, first & 0x1f);
            let argument = match info {
                0..=23 => u64::from(info),
                24 => u64::from(*self.take(1)?.first()?),
                25 => u64::from(u16::from_be_bytes(self.take(2)?.try_into().ok()?)),
                26 => u64::from(u32::from_be_bytes(self.take(4)?.try_into().ok()?)),
                27 => u64::from_be_bytes(self.take(8)?.try_into().ok()?),
                _ => return None,
            };
            let minimum = match info {
                24 => 24,
                25 => 0x100,
                26 => 0x1_0000,
                27 => 0x1_0000_0000,
                _ => 0,
            };
            (argument >= minimum).then_some((major, argument))
        }

        fn item(&mut self, depth: usize) -> Option<Item<'a>> {
            if depth > 16 {
                return None;
            }
            let (major, argument) = self.head()?;
            let length = usize::try_from(argument).ok();
            match major {
                0 => Some(Item::Uint(argument)),
                2 => Some(Item::Bytes(self.take(length?)?)),
                3 => {
                    std::str::from_utf8(self.take(length?)?).ok()?;
                    Some(Item::Other)
                }
                4 => {
                    for _ in 0..argument {
                        self.item(depth.saturating_add(1))?;
                    }
                    Some(Item::Other)
                }
                5 => {
                    let mut last: Option<&[u8]> = None;
                    for _ in 0..argument {
                        let key_start = self.at;
                        self.item(depth.saturating_add(1))?;
                        let key = self.bytes.get(key_start..self.at)?;
                        if last.is_some_and(|prior| prior >= key) {
                            return None;
                        }
                        last = Some(key);
                        self.item(depth.saturating_add(1))?;
                    }
                    Some(Item::Other)
                }
                7 => matches!(argument, 20..=22).then_some(Item::Other),
                _ => None,
            }
        }
    }

    /// The fields of a canonical top-level map with text keys, exactly `names`.
    fn record<'a>(atom: &'a [u8], names: &[&str]) -> Option<Vec<Item<'a>>> {
        let mut whole = Reader { bytes: atom, at: 0 };
        whole.item(0)?;
        if whole.at != atom.len() {
            return None;
        }
        let mut reader = Reader { bytes: atom, at: 0 };
        let (major, count) = reader.head()?;
        if major != 5 || usize::try_from(count).ok()? != names.len() {
            return None;
        }
        let mut sorted: Vec<&str> = names.to_vec();
        sorted.sort_by(|left, right| left.len().cmp(&right.len()).then(left.cmp(right)));
        let mut fields = Vec::new();
        for name in sorted {
            let (key_major, key_length) = reader.head()?;
            let key = reader.take(usize::try_from(key_length).ok()?)?;
            if key_major != 3 || key != name.as_bytes() {
                return None;
            }
            fields.push(reader.item(1)?);
        }
        Some(fields)
    }

    /// A Branch fact's `byteLength`.
    pub(super) fn branch_length(atom: &[u8]) -> Option<u64> {
        // Encoded-key order: height, byteLength, lineBreaks.
        match record(atom, &["byteLength", "lineBreaks", "height"])?.as_slice() {
            [Item::Uint(height), Item::Uint(length), Item::Uint(_)] if *height <= 0xff => {
                Some(*length)
            }
            _ => None,
        }
    }

    /// A Branch fact's `byteLength`, `lineBreaks` and `height`.
    pub(super) fn branch_metrics(atom: &[u8]) -> Option<(u64, u64, u64)> {
        match record(atom, &["byteLength", "lineBreaks", "height"])?.as_slice() {
            [Item::Uint(height), Item::Uint(length), Item::Uint(breaks)] if *height <= 0xff => {
                Some((*length, *breaks, *height))
            }
            _ => None,
        }
    }

    /// A Leaf fact's `bytes` and `lineBreaks`.
    pub(super) fn leaf_fact(atom: &[u8]) -> Option<(&[u8], u64)> {
        match record(atom, &["bytes", "lineBreaks"])?.as_slice() {
            [Item::Bytes(bytes), Item::Uint(breaks)] if bytes.len() <= MAX_LEAF_BYTES => {
                Some((bytes, *breaks))
            }
            _ => None,
        }
    }

    /// A Leaf fact's `bytes`.
    pub(super) fn leaf_bytes(atom: &[u8]) -> Option<&[u8]> {
        // Encoded-key order: bytes, lineBreaks.
        match record(atom, &["bytes", "lineBreaks"])?.as_slice() {
            [Item::Bytes(bytes), Item::Uint(_)] if bytes.len() <= MAX_LEAF_BYTES => Some(bytes),
            _ => None,
        }
    }
}

#[cfg(test)]
mod capacity_tests {
    use super::{admit_expansion, ScheduleError, MAX_EDGES, MAX_OCCURRENCES};

    #[test]
    fn admission_takes_the_last_occurrence_and_refuses_one_more() {
        assert_eq!(admit_expansion(MAX_OCCURRENCES - 1, 0, 2), Ok(()));
        assert_eq!(
            admit_expansion(MAX_OCCURRENCES, 0, 0),
            Err(ScheduleError::TooManyOccurrences(MAX_OCCURRENCES + 1))
        );
    }

    /// Both children are counted before either edge is appended: 255 edges
    /// plus two is refused at 257, not appended past the cap.
    #[test]
    fn admission_takes_the_last_edge_and_refuses_one_more() {
        assert_eq!(admit_expansion(10, MAX_EDGES - 2, 2), Ok(()));
        assert_eq!(admit_expansion(10, MAX_EDGES - 1, 1), Ok(()));
        assert_eq!(
            admit_expansion(10, MAX_EDGES - 1, 2),
            Err(ScheduleError::TooManyEdges(MAX_EDGES + 1))
        );
    }
}
