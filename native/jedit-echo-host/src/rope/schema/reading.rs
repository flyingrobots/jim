//! Direct file genesis and committed bounded projections.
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

pub(crate) struct Support {
    pub head: NodeId,
    pub root: NodeId,
    pub children: Option<[NodeId; 2]>,
}
fn unique(s: &GraphStore, id: NodeId, key: &str) -> HostResult<Option<NodeId>> {
    let mut links = s.edges_from(&id).filter(|e| e.ty == edge(key));
    let child = links.next().map(|e| e.to);
    if links.next().is_some() {
        return Err(bad());
    }
    Ok(child)
}
pub(crate) fn support(s: &GraphStore, buffer: NodeId) -> HostResult<Support> {
    let head = unique(s, buffer, "canonicalHead")?.ok_or_else(bad)?;
    let root = unique(s, head, "root")?.unwrap_or(head);
    let children = if is(s, root, "Branch") {
        Some([
            unique(s, root, "left")?.ok_or_else(bad)?,
            unique(s, root, "right")?.ok_or_else(bad)?,
        ])
    } else {
        None
    };
    Ok(Support {
        head,
        root,
        children,
    })
}
fn leaf(s: &GraphStore, id: NodeId) -> HostResult<Vec<u8>> {
    let fact = read(s, id, "Leaf")?;
    let V::Bytes(bytes) = get(&fact, "bytes")? else {
        return Err(bad());
    };
    let text = std::str::from_utf8(bytes).map_err(|_| bad())?;
    if bytes.is_empty()
        || bytes.len() > MAX_LEAF_BYTES
        || usize::try_from(number(&fact, "lineBreaks")?).ok() != Some(text.matches('\n').count())
    {
        return Err(bad());
    }
    Ok(bytes.clone())
}
// Only full projections materialize text. Window evaluation uses support directly.
pub(crate) fn projection(
    s: &GraphStore,
    buffer: NodeId,
) -> HostResult<(NodeId, NodeId, u64, Vec<u8>)> {
    let Support {
        head,
        root,
        children,
    } = support(s, buffer)?;
    let fact = read(s, head, "Head")?;
    let length = number(&fact, "byteLength")?;
    let lines = number(&fact, "lineCount")?;
    let sequence = number(&fact, "sequence")?;
    let bytes = if let Some([left, right]) = children {
        let branch = read(s, root, "Branch")?;
        if sequence != 0
            || number(&branch, "height")? != BRANCH_HEIGHT
            || number(&branch, "byteLength")? != length
            || number(&branch, "lineBreaks")?.checked_add(1) != Some(lines)
        {
            return Err(bad());
        }
        let mut bytes = leaf(s, left)?;
        let split = bytes.len();
        bytes.extend(leaf(s, right)?);
        let text = std::str::from_utf8(&bytes).map_err(|_| bad())?;
        if text.floor_char_boundary(MAX_LEAF_BYTES) != split {
            return Err(bad());
        }
        bytes
    } else if root == head {
        Vec::new()
    } else {
        leaf(s, root)?
    };
    if usize::try_from(length).ok() != Some(bytes.len())
        || usize::try_from(lines).ok()
            != bytes.iter().filter(|b| **b == b'\n').count().checked_add(1)
    {
        return Err(bad());
    }
    Ok((head, root, sequence, bytes))
}
