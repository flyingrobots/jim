//! Direct file genesis and committed one-leaf reads.
use super::*;
impl Seed {
    /// Materialize the immutable graph before the realm exists.
    pub(crate) fn into_store(self) -> GraphStore {
        let mut store = GraphStore::new(self.warp);
        for (id, (ty, atom)) in self.nodes {
            store.insert_node(id, NodeRecord { ty });
            store.set_node_attachment(id, Some(AttachmentValue::Atom(atom)));
        }
        for edge in self.edges.into_values() {
            store.insert_edge(edge.from, edge);
        }
        store
    }
}

/// Read the one-leaf profile directly from the verified worldline.
pub(crate) fn one_leaf(
    s: &GraphStore,
    buffer: NodeId,
) -> HostResult<(NodeId, NodeId, u64, Vec<u8>)> {
    let head = link(s, buffer, "canonicalHead")?;
    let fact = read(s, head, "Head")?;
    let root = s.child(head, edge("root"));
    let bytes = if let Some(id) = root {
        let leaf = read(s, id, "Leaf")?;
        let V::Bytes(bytes) = get(&leaf, "bytes")? else {
            return Err(bad());
        };
        bytes.clone()
    } else {
        Vec::new()
    };
    if bytes.len() > MAX_LEAF_BYTES
        || u64::try_from(bytes.len()).ok() != Some(number(&fact, "byteLength")?)
    {
        return Err(bad());
    }
    Ok((
        head,
        root.unwrap_or(head),
        number(&fact, "sequence")?,
        bytes,
    ))
}
