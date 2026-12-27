//! Read against the fenced worldline without constructing a full projection.
use super::{
    b, encode, map, observer::Observer, t, Hash, Result, Session, INVALID, STALE_BASIS, V,
};
use crate::rope::schema;
use std::ops::Range;
use warp_core::GraphStore;

const BRANCH: &[u8] = include_bytes!("../../tests/fixtures/observer/BranchWindow.cbor");
const LEAF: &[u8] = include_bytes!("../../tests/fixtures/observer/TextWindow.cbor");
const REFUSED: &str = "window-refused";

impl Session {
    pub(super) fn window_graph(&self) -> Result<&GraphStore> {
        let world = self
            .realm
            .host()
            .runtime()
            .worldlines()
            .get(&self.head.worldline_id)
            .ok_or(INVALID)?
            .state();
        world
            .store(&world.root().warp_id)
            .ok_or_else(|| INVALID.into())
    }

    /// Return the canonical text head used to request a bounded reading.
    ///
    /// # Errors
    /// Refuses missing or ambiguous support.
    pub fn window_head(&self) -> Result<Hash> {
        Ok(schema::support(self.window_graph()?, self.buffer)
            .map_err(|_| INVALID)?
            .head
            .0)
    }

    /// Read an exact half-open UTF-8 interval at a previously observed head.
    ///
    /// # Errors
    /// Refuses stale heads, incomplete support, invalid boundaries and budget overruns.
    pub fn window(&self, head: Hash, range: Range<u64>, maximum: u64) -> Result<String> {
        let ids = schema::support(self.window_graph()?, self.buffer).map_err(|_| INVALID)?;
        if head != ids.head.0 {
            return Err(STALE_BASIS.into());
        }
        let mut fields = vec![
            ("warpId", b(self.realm.fence().realm)),
            ("bufferId", b(self.buffer.0)),
            ("basisHeadId", b(head)),
            ("supportId", b(ids.root.0)),
            ("startByte", V::Integer(range.start.into())),
            ("endByte", V::Integer(range.end.into())),
            ("maxBytes", V::Integer(maximum.into())),
        ];
        let observer = if let Some([left, right]) = ids.children {
            fields.extend([("leftId", b(left.0)), ("rightId", b(right.0))]);
            Observer {
                bytes: BRANCH,
                coordinate: "jedit.text.branchWindow@2.branchWindow",
                units: 1_650_063,
                digest: "7272918ade9e018f2e0ac7dbaaf1e57bf7d43436a2f302e05397a93d3ac46d5a",
            }
        } else {
            Observer {
                bytes: LEAF,
                coordinate: "jedit.text.textWindow@2.textWindow",
                units: 929_620,
                digest: "f54d3950d9923dd03dc5ccaee9d6604f453183ea75f04173cc040a96c7d9e0e7",
            }
        };
        let input = encode(&map(fields))?;
        let output = observer.evaluate(self, &input).map_err(|_| REFUSED)?;
        let V::Map(values) = super::decode_canonical_cbor_v1(&output).map_err(|_| INVALID)? else {
            return Err(REFUSED.into());
        };
        let field = |key: &str| {
            values
                .iter()
                .find(|(k, _)| k == &t(key))
                .map(|(_, v)| v)
                .ok_or(REFUSED)
        };
        let V::Bytes(bytes) = field("bytes")? else {
            return Err(REFUSED.into());
        };
        let length = u64::try_from(bytes.len()).map_err(|_| INVALID)?;
        if field("complete")? != &V::Bool(true)
            || field("basisHeadId")? != &b(head)
            || field("supportId")? != &b(ids.root.0)
            || field("startByte")? != &V::Integer(range.start.into())
            || field("endByte")? != &V::Integer(range.end.into())
            || field("maxBytes")? != &V::Integer(maximum.into())
            || length > maximum
            || range.end.checked_sub(range.start) != Some(length)
        {
            return Err(REFUSED.into());
        }
        String::from_utf8(bytes.clone()).map_err(|_| INVALID.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jim::{release, state};
    use warp_core::{
        fenced_realm::Realm, make_head_id, WorldlineId, WorldlineState, WriterHeadKey,
    };
    #[test]
    fn missing_right_atom_refuses_even_a_left_only_read() {
        let dir = tempfile::tempdir().unwrap();
        let realm = [7; 32];
        let seed = "x".repeat(crate::rope::MAX_LEAF_BYTES) + "tail";
        let (world, buffer) = state::genesis(realm, &seed).unwrap();
        let root = world.root();
        let mut graph = world.store(&root.warp_id).unwrap().clone();
        let support = schema::support(&graph, buffer).unwrap();
        let [left, right] = support.children.unwrap();
        assert_ne!(left, right);
        graph.set_node_attachment(right, None);
        assert!(schema::projection(&graph, buffer).is_err());
        let state = WorldlineState::from_root_store(graph, root.local_id).unwrap();
        let head = WriterHeadKey {
            worldline_id: WorldlineId::from_bytes(realm),
            head_id: make_head_id("jim.terminal"),
        };
        let (genesis, release) = release::admit(realm, head, state).unwrap();
        let session = Session {
            realm: Realm::create(dir.path(), genesis).unwrap(),
            release,
            head,
            buffer,
            material_dir: dir.path().to_owned(),
        };
        assert_eq!(
            session.window(support.head.0, 0..1, 1).unwrap_err(),
            REFUSED
        );
    }
}
