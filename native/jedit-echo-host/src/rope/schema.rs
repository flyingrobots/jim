//! Adapter for the canonical schema-2 graph consumed by authored operations.
mod reading;
use super::{buffer_node_id, MAX_LEAF_BYTES};
use crate::error::{HostError, HostResult};
use serde::Serialize;
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub(crate) enum ImportHostBasis {
    File { sha256: [u8; 32], byte_length: u64 },
}
use echo_edict_canonical::{
    decode_canonical_cbor_v1 as decode, encode_canonical_cbor_v1 as encode, CanonicalValueV1 as V,
};
pub(crate) use reading::{projection, support};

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
    nodes: BTreeMap<NodeId, (TypeId, AtomPayload)>,
    edges: BTreeMap<EdgeId, EdgeRecord>,
}
const BRANCH_HEIGHT: u64 = 2;
impl Seed {
    fn leaf(&mut self, value: &str) -> HostResult<NodeId> {
        let breaks = u64::try_from(value.matches('\n').count()).map_err(|_| bad())?;
        self.put(
            "Leaf",
            fields(vec![
                ("bytes", V::Bytes(value.as_bytes().to_vec())),
                ("lineBreaks", uint(breaks)),
            ])?,
            &[],
        )
    }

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
}
pub(crate) fn seed(
    view: &GraphStore,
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
        nodes: BTreeMap::new(),
        edges: BTreeMap::new(),
    };
    let coordinate = text(path.unwrap_or(key));
    let digest = V::Bytes(match basis {
        ImportHostBasis::File { sha256, .. } => sha256.to_vec(),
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

    let (left, right) = super::split_import(initial).ok_or_else(bad)?;
    let length = u64::try_from(initial.len()).map_err(|_| bad())?;
    let breaks = u64::try_from(initial.matches('\n').count()).map_err(|_| bad())?;
    let line_count = breaks.checked_add(1).ok_or_else(bad)?;
    if !left.is_empty() {
        let first = plan.leaf(left)?;
        let root = if right.is_empty() {
            first
        } else {
            let second = plan.leaf(right)?;
            plan.put(
                "Branch",
                fields(vec![
                    ("height", uint(BRANCH_HEIGHT)),
                    ("byteLength", uint(length)),
                    ("lineBreaks", uint(breaks)),
                ])?,
                &[("left", first), ("right", second)],
            )?
        };
        links.push(("root", root));
    }

    let head_id = plan.put(
        "Head",
        fields(vec![
            ("byteLength", uint(length)),
            ("lineCount", uint(line_count)),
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
    plan.slot("canonicalHead", head_id);
    plan.slot("acceptedHostBasis", host);
    Ok(plan)
}

pub(crate) fn is(source: &GraphStore, id: NodeId, kind: &str) -> bool {
    source.node(&id).is_some_and(|r| r.ty == node(kind))
}
fn read(source: &GraphStore, id: NodeId, kind: &str) -> HostResult<V> {
    if !is(source, id, kind) {
        return Err(bad());
    }
    match source.node_attachment(&id) {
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
#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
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
