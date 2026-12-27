//! Adapter for the canonical schema-2 graph consumed by authored operations.
mod reading;
use super::{buffer_node_id, BufferSnapshot, GraphFacts, MAX_LEAF_BYTES};
use crate::{
    error::{HostError, HostResult},
    import_anchor::ImportHostBasis,
};
use echo_edict_canonical::{
    decode_canonical_cbor_v1 as decode, encode_canonical_cbor_v1 as encode, CanonicalValueV1 as V,
};
pub(crate) use reading::{projection, support};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use warp_core::{
    content_address_v1::{content_edge_id, content_node_id, slot_edge_id, OutgoingEdge},
    *,
};

pub(crate) fn node(kind: &str) -> TypeId {
    make_type_id(&format!("jedit.text.v2.{kind}"))
}
fn atom(kind: &str) -> TypeId {
    node(&format!("{kind}Fact"))
}
pub(crate) fn edge(kind: &str) -> TypeId {
    make_type_id(&format!("jedit.text.{kind}"))
}
fn bad() -> HostError {
    HostError::MalformedFact("invalid schema-2 rope".into())
}
fn uint(n: u64) -> V {
    V::Integer(n.into())
}
fn text(s: &str) -> V {
    V::Text(s.into())
}
fn fields(entries: Vec<(&str, V)>) -> HostResult<Vec<u8>> {
    encode(&V::Map(
        entries.into_iter().map(|(k, v)| (text(k), v)).collect(),
    ))
    .map_err(|_| bad())
}
pub(crate) struct Seed {
    warp: WarpId,
    pub buffer_id: NodeId,
    pub head_id: NodeId,
    nodes: BTreeMap<NodeId, (TypeId, AtomPayload)>,
    edges: BTreeMap<EdgeId, EdgeRecord>,
}
const BRANCH_HEIGHT: u64 = 2;
struct Tree {
    id: NodeId,
    len: u64,
    breaks: u64,
    height: u64,
}
impl Seed {
    fn put(&mut self, kind: &str, bytes: Vec<u8>, links: &[(&str, NodeId)]) -> HostResult<NodeId> {
        let outgoing: Vec<_> = links
            .iter()
            .map(|(k, to)| OutgoingEdge {
                edge_type: edge(k),
                to: *to,
            })
            .collect();
        let id = content_node_id(self.warp, node(kind), atom(kind), &bytes, &outgoing)
            .map_err(|_| bad())?;
        self.nodes
            .insert(id, (node(kind), AtomPayload::new(atom(kind), bytes.into())));
        for e in outgoing {
            let key = content_edge_id(self.warp, id, e.edge_type, e.to);
            self.edges.insert(
                key,
                EdgeRecord {
                    id: key,
                    from: id,
                    ty: e.edge_type,
                    to: e.to,
                },
            );
        }
        Ok(id)
    }
    fn slot(&mut self, kind: &str, to: NodeId) {
        let from = self.buffer_id;
        let ty = edge(kind);
        let id = slot_edge_id(self.warp, from, ty);
        self.edges.insert(id, EdgeRecord { id, from, ty, to });
    }
    fn tree(&mut self, chunks: &[&str]) -> HostResult<Tree> {
        if let [s] = chunks {
            let breaks = s.matches('\n').count() as u64;
            let id = self.put(
                "Leaf",
                fields(vec![
                    ("bytes", V::Bytes(s.as_bytes().to_vec())),
                    ("lineBreaks", uint(breaks)),
                ])?,
                &[],
            )?;
            return Ok(Tree {
                id,
                len: s.len() as u64,
                breaks,
                height: 1,
            });
        }
        let (left, right) = chunks.split_at(chunks.len() / 2);
        let a = self.tree(left)?;
        let b = self.tree(right)?;
        let len = a.len + b.len;
        let breaks = a.breaks + b.breaks;
        let height = a.height.max(b.height) + 1;
        let id = self.put(
            "Branch",
            fields(vec![
                ("byteLength", uint(len)),
                ("lineBreaks", uint(breaks)),
                ("height", uint(height)),
            ])?,
            &[("left", a.id), ("right", b.id)],
        )?;
        Ok(Tree {
            id,
            len,
            breaks,
            height,
        })
    }
    pub fn extend_footprint(&self, f: &mut Footprint) {
        f.n_read.insert_with_warp(self.warp, self.buffer_id);
        for id in self.nodes.keys() {
            f.n_write.insert_with_warp(self.warp, *id);
            f.a_write.insert(AttachmentKey::node_alpha(NodeKey {
                warp_id: self.warp,
                local_id: *id,
            }));
        }
        for id in self.edges.keys() {
            f.e_write.insert_with_warp(self.warp, *id);
        }
    }
    pub fn emit(&self, delta: &mut TickDelta) {
        for (id, (ty, value)) in &self.nodes {
            let node = NodeKey {
                warp_id: self.warp,
                local_id: *id,
            };
            delta.push(WarpOp::UpsertNode {
                node,
                record: NodeRecord { ty: *ty },
            });
            delta.push(WarpOp::SetAttachment {
                key: AttachmentKey::node_alpha(node),
                value: Some(AttachmentValue::Atom(value.clone())),
            });
        }
        for record in self.edges.values() {
            delta.push(WarpOp::UpsertEdge {
                warp_id: self.warp,
                record: record.clone(),
            });
        }
    }
}

pub(crate) fn seed(
    view: &impl GraphFacts,
    key: &str,
    initial: &str,
    path: Option<&str>,
    basis: &ImportHostBasis,
) -> HostResult<Seed> {
    let buffer_id = buffer_node_id(key);
    if view.node(&buffer_id).is_some() {
        return Err(HostError::InvalidRequest("buffer exists".into()));
    }
    let mut plan = Seed {
        warp: view.warp_id(),
        buffer_id,
        head_id: buffer_id,
        nodes: BTreeMap::new(),
        edges: BTreeMap::new(),
    };
    let coordinate = text(path.unwrap_or(key));
    let digest = V::Bytes(match basis {
        ImportHostBasis::File { sha256, .. } => sha256.to_vec(),
        // A missing coordinate has no file bytes. Commit the initial projection
        // while the observation and import anchor retain explicit absence.
        ImportHostBasis::Missing => Sha256::digest(initial.as_bytes()).to_vec(),
    });
    let evidence = serde_json::to_vec(&(key, path, basis)).map_err(|_| bad())?;
    let observation =
        V::Bytes(crate::identity::hash_bytes(b"jedit.text.import.v2\0", &evidence).to_vec());
    let anchor = plan.put(
        "Import",
        fields(vec![
            ("fileCoordinate", coordinate.clone()),
            ("hostDigest", digest.clone()),
            ("observation", observation.clone()),
        ])?,
        &[],
    )?;
    let host = plan.put(
        "HostBasis",
        fields(vec![
            ("fileCoordinate", coordinate),
            ("hostDigest", digest),
            ("evidence", observation),
            ("generation", uint(0)),
        ])?,
        &[],
    )?;
    let mut links = vec![("anchor", anchor)];
    let mut chunks = Vec::new();
    let mut rest = initial;
    while !rest.is_empty() {
        let mut end = rest.len().min(MAX_LEAF_BYTES);
        while !rest.is_char_boundary(end) {
            end -= 1;
        }
        chunks.push(&rest[..end]);
        rest = &rest[end..];
    }
    if !chunks.is_empty() {
        links.push(("root", plan.tree(&chunks)?.id));
    }
    plan.head_id = plan.put(
        "Head",
        fields(vec![
            ("byteLength", uint(initial.len() as u64)),
            ("lineCount", uint(initial.matches('\n').count() as u64 + 1)),
            ("sequence", uint(0)),
        ])?,
        &links,
    )?;
    let payload = fields(vec![("bufferKey", text(key)), ("version", uint(0))])?;
    plan.nodes.insert(
        buffer_id,
        (
            node("Buffer"),
            AtomPayload::new(atom("Buffer"), payload.into()),
        ),
    );
    plan.slot("canonicalHead", plan.head_id);
    plan.slot("acceptedHostBasis", host);
    Ok(plan)
}

pub(crate) fn is(source: &impl GraphFacts, id: NodeId, kind: &str) -> bool {
    source.node(&id).is_some_and(|r| r.ty == node(kind))
}
fn read(source: &impl GraphFacts, id: NodeId, kind: &str) -> HostResult<V> {
    if !is(source, id, kind) {
        return Err(bad());
    }
    match source.attachment(&id) {
        Some(AttachmentValue::Atom(a)) if a.type_id == atom(kind) => {
            decode(&a.bytes).map_err(|_| bad())
        }
        _ => Err(bad()),
    }
}
fn get<'a>(value: &'a V, key: &str) -> HostResult<&'a V> {
    let V::Map(items) = value else {
        return Err(bad());
    };
    items
        .iter()
        .find(|(k, _)| k == &text(key))
        .map(|(_, v)| v)
        .ok_or_else(bad)
}
fn number(value: &V, key: &str) -> HostResult<u64> {
    let V::Integer(n) = get(value, key)? else {
        return Err(bad());
    };
    u64::try_from(*n).map_err(|_| bad())
}
fn link(source: &impl GraphFacts, id: NodeId, key: &str) -> HostResult<NodeId> {
    source.child(id, edge(key)).ok_or_else(bad)
}
pub(crate) fn check(source: &impl GraphFacts, buffer: NodeId, head: NodeId) -> HostResult<()> {
    if source.node(&head).is_none() {
        return Err(HostError::MissingFact("basis head".into()));
    }
    let current = link(source, buffer, "canonicalHead")?;
    if !is(source, head, "Head")
        || link(source, current, "anchor")? != link(source, head, "anchor")?
    {
        return Err(HostError::InvalidRequest(
            "basis head belongs to another buffer".into(),
        ));
    }
    Ok(())
}
pub(crate) fn snapshot(
    source: &impl GraphFacts,
    buffer_id: NodeId,
    basis: Option<NodeId>,
) -> HostResult<BufferSnapshot> {
    let buffer = read(source, buffer_id, "Buffer")?;
    let V::Text(key) = get(&buffer, "bufferKey")? else {
        return Err(bad());
    };
    let head_id = basis.unwrap_or(link(source, buffer_id, "canonicalHead")?);
    check(source, buffer_id, head_id)?;
    let head = read(source, head_id, "Head")?;
    let anchor = crate::import_anchor::read_import_anchor(source, buffer_id)?;
    Ok(BufferSnapshot {
        buffer_id,
        buffer_key: key.clone(),
        projection_path: anchor.projection_path,
        head_id,
        root_node_id: source.child(head_id, edge("root")),
        byte_length: number(&head, "byteLength")?,
        line_count: number(&head, "lineCount")?,
        version: number(&buffer, "version")?,
    })
}

#[derive(Default)]
struct Slice {
    bytes: Vec<u8>,
    support: Vec<super::WindowSupport>,
    breaks: u64,
    offset: u64,
}
impl Slice {
    fn visit(
        &mut self,
        s: &impl GraphFacts,
        id: NodeId,
        range: &std::ops::Range<u64>,
        depth: u32,
    ) -> HostResult<()> {
        const MAX_HEIGHT: u32 = u64::BITS * 2;
        if depth > MAX_HEIGHT {
            return Err(bad());
        }
        if self.offset >= range.end {
            return Ok(());
        }
        let leaf = is(s, id, "Leaf");
        let value = read(s, id, if leaf { "Leaf" } else { "Branch" })?;
        let bytes = if leaf {
            let V::Bytes(b) = get(&value, "bytes")? else {
                return Err(bad());
            };
            Some(b)
        } else {
            None
        };
        let len = match bytes {
            Some(b) => b.len() as u64,
            None => number(&value, "byteLength")?,
        };
        let end = self.offset.checked_add(len).ok_or_else(bad)?;
        if end <= range.start {
            self.breaks = self
                .breaks
                .checked_add(number(&value, "lineBreaks")?)
                .ok_or_else(bad)?;
            self.offset = end;
        } else if let Some(b) = bytes {
            let start_byte = range.start.max(self.offset);
            let end_byte = range.end.min(end);
            let start = (start_byte - self.offset) as usize;
            let limit = (end_byte - self.offset) as usize;
            self.breaks += b[..start].iter().filter(|&&c| c == b'\n').count() as u64;
            self.bytes.extend_from_slice(&b[start..limit]);
            let leaf_id = crate::identity::node_id_hex(id);
            self.support.push(super::WindowSupport {
                blob_id: leaf_id.clone(),
                leaf_id,
                content_hash: hex::encode(crate::identity::hash_bytes(
                    crate::records::BLOB_CONTENT_HASH_DOMAIN,
                    b,
                )),
                start_byte,
                end_byte,
            });
            self.offset = end;
        } else {
            for side in ["left", "right"] {
                self.visit(s, link(s, id, side)?, range, depth + 1)?;
            }
        }
        Ok(())
    }
}
pub(super) fn window(
    s: &impl GraphFacts,
    buffer: NodeId,
    head: NodeId,
    start: u64,
    end: u64,
    max: u64,
) -> HostResult<super::WindowProjection> {
    use crate::identity::node_id_hex;
    let meta = snapshot(s, buffer, Some(head))?;
    if start > end || end > meta.byte_length {
        return Err(HostError::InvalidRequest("window exceeds buffer".into()));
    }
    let limit = end.min(start.saturating_add(max));
    let mut part = Slice::default();
    if let Some(root) = meta.root_node_id {
        part.visit(s, root, &(start..limit), 0)?;
    }
    if part.bytes.len() as u64 != limit - start {
        return Err(bad());
    }
    let (text, end_byte) = super::window::complete_utf8_prefix(part.bytes, start, limit)?;
    part.support.retain(|r| r.start_byte < end_byte);
    for row in &mut part.support {
        row.end_byte = row.end_byte.min(end_byte);
    }
    let lines = super::window::window_lines(&text, part.breaks, start)?;
    Ok(super::WindowProjection {
        buffer_id: node_id_hex(buffer),
        basis_head_id: node_id_hex(head),
        root_node_id: meta.root_node_id.map(node_id_hex),
        byte_length: meta.byte_length,
        line_count: meta.line_count,
        start_byte: start,
        end_byte,
        text,
        lines,
        support: part.support,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn import_and_accepted_host_basis_keep_the_raw_file_digest() {
        let raw = b"a\r\nb";
        let sha256 = Sha256::digest(raw).into();
        let plan = seed(
            &GraphStore::default(),
            "a",
            "a\nb",
            Some("a"),
            &ImportHostBasis::File {
                sha256,
                byte_length: raw.len() as u64,
            },
        )
        .unwrap();
        for kind in ["Import", "HostBasis"] {
            let (_, payload) = plan
                .nodes
                .values()
                .find(|(ty, _)| *ty == node(kind))
                .unwrap();
            let fact = decode(&payload.bytes).unwrap();
            assert_eq!(
                get(&fact, "hostDigest").unwrap(),
                &V::Bytes(sha256.to_vec()),
                "{kind}"
            );
        }
    }
}
