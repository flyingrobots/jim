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
        let (genesis, release) = release::admit(realm, head, state, true).unwrap();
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

#[cfg(test)]
mod command_support {
    use super::*;
    use crate::jim::{decode_canonical_cbor_v1, release, state, Key};
    use warp_core::{
        edict_effects::{DeclaredEffectKeys, EffectKeyClass, EffectKeyDeclaration, EffectKeyMode},
        fenced_realm::Realm,
        make_head_id, WorldlineId, WriterHeadKey,
    };

    fn field(value: V, name: &str) -> V {
        let V::Map(fields) = value else {
            panic!("expected map")
        };
        fields
            .into_iter()
            .find(|(key, _)| key == &t(name))
            .unwrap()
            .1
    }

    fn selected(package: &[u8], input: &[u8]) -> DeclaredEffectKeys {
        let V::Bytes(program) = field(decode_canonical_cbor_v1(package).unwrap(), "program") else {
            panic!("expected program")
        };
        let decoded = decode_canonical_cbor_v1(&program).unwrap();
        let V::Bytes(keys) = field(decoded, "key_declaration") else {
            panic!("expected keys")
        };
        EffectKeyDeclaration::from_canonical_bytes(&keys)
            .unwrap()
            .select(input)
            .unwrap()
    }

    fn ranges(package: &[u8], input: &[u8]) -> Vec<warp_core::TypeId> {
        selected(package, input).range_edge_types()
    }

    #[test]
    fn selected_ranges() {
        let input = encode(&map([
            "warpId",
            "bufferId",
            "basisHeadId",
            "supportId",
            "leftId",
            "rightId",
        ]
        .map(|name| (name, b([7; 32])))
        .to_vec()))
        .unwrap();
        let observe = include_bytes!("../../../../edict/jim/packages/observe.cbor");
        let mut keys = ["canonicalHead", "anchor", "root"]
            .map(schema::edge)
            .to_vec();
        keys.sort_unstable();
        assert_eq!(ranges(observe, &input), keys);
        keys.extend(["left", "right"].map(schema::edge));
        keys.sort_unstable();
        assert_eq!(ranges(BRANCH, &input), keys);
    }

    #[test]
    fn branch_sequence_reserves_only_live_child_ranges_and_one_state_write() {
        let buffer = [1; 32];
        let head = [2; 32];
        let branch = [3; 32];
        let left = [4; 32];
        let right = [5; 32];
        let state = [6; 32];
        let warp = [7; 32];
        let event = map(vec![
            ("warpId", b(warp)),
            ("bufferId", b(buffer)),
            ("basisHeadId", b(head)),
            ("supportId", b(branch)),
            ("leftId", b(left)),
            ("rightId", b(right)),
            ("stateId", b(state)),
        ]);
        let input = encode(&event).unwrap();
        let nested = encode(&map(vec![("event", event)])).unwrap();
        let mut child_reads = Vec::new();
        let mut writes = Vec::new();
        let mut attachments = Vec::new();
        for (index, package) in release::branch_packages().into_iter().enumerate() {
            // Echo selects the entry, observation and resolver from the top-level
            // event. Subsequent sequence stages see the nested event envelope.
            let source = if matches!(index, 0 | 1 | 5) {
                &input
            } else {
                &nested
            };
            let keys = selected(package, source);
            for (path, mode) in keys.iter() {
                assert_eq!(path.warp.0, warp);
                if *mode == EffectKeyMode::Write {
                    writes.push((index, path.class, path.local));
                    continue;
                }
                match path.class.unwrap() {
                    EffectKeyClass::OutgoingRange => {
                        let local = path.local.unwrap();
                        let edge = path.sub.unwrap();
                        if local == branch {
                            child_reads.push((index, edge));
                        } else {
                            assert!([buffer, head].contains(&local));
                            assert!(["canonicalHead", "anchor", "root"]
                                .map(|k| schema::edge(k).0)
                                .contains(&edge));
                        }
                    }
                    EffectKeyClass::NodeAttachment => {
                        let local = path.local.unwrap();
                        if [left, right].contains(&local) {
                            attachments.push((index, local));
                        } else {
                            assert!([buffer, head, branch, state].contains(&local));
                        }
                    }
                    EffectKeyClass::Node => {}
                    _ => panic!("unexpected effect key"),
                }
            }
        }
        let mut ordered = ["left", "right"].map(|k| (1, schema::edge(k).0));
        ordered.sort_unstable();
        assert_eq!(child_reads, ordered);
        assert_eq!(attachments, [(1, left), (1, right)]);
        assert_eq!(
            writes,
            [(4, Some(EffectKeyClass::NodeAttachment), Some(state))]
        );
    }

    #[test]
    fn malformed_live_children() {
        let mut basis = String::new();
        for fault in ["valid", "missing", "swapped", "stale"] {
            let dir = tempfile::tempdir().unwrap();
            let realm = [7; 32];
            let seed = "a".repeat(crate::rope::MAX_LEAF_BYTES) + "b";
            let (world, buffer) = state::genesis(realm, &seed).unwrap();
            let warp = world.root().warp_id;
            let mut graph = world.store(&warp).unwrap().clone();
            let support = schema::support(&graph, buffer).unwrap();
            let trusted = state::snapshot(&graph, buffer).unwrap();
            let [left, right] = support.children.unwrap();
            let root = support.root;
            let edges = graph.edges_from(&root).cloned().collect::<Vec<_>>();
            for mut edge in edges {
                if fault == "missing" && edge.to == right {
                    assert!(graph.delete_edge_exact(root, edge.id));
                } else if fault == "swapped" {
                    assert!(graph.delete_edge_exact(root, edge.id));
                    edge.to = if edge.to == left { right } else { left };
                    graph.insert_edge(root, edge);
                }
            }
            if fault == "stale" {
                graph.set_node_attachment(right, graph.node_attachment(&left).cloned());
            }
            let head = WriterHeadKey {
                worldline_id: WorldlineId::from_bytes(realm),
                head_id: make_head_id("jim.terminal"),
            };
            let world =
                warp_core::WorldlineState::from_root_store(graph, world.root().local_id).unwrap();
            let (genesis, release) = release::admit(realm, head, world, true).unwrap();
            let mut session = Session {
                realm: Realm::create(dir.path(), genesis).unwrap(),
                release,
                head,
                buffer,
                material_dir: dir.path().to_owned(),
            };
            let input = encode(&map(vec![
                ("warpId", b(realm)),
                ("bufferId", b(buffer.0)),
                ("basisHeadId", b(support.head.0)),
                ("supportId", b(root.0)),
                ("leftId", b(left.0)),
                ("rightId", b(right.0)),
                ("startByte", V::Integer(0)),
                ("endByte", V::Integer(1)),
                ("maxBytes", V::Integer(1)),
            ]))
            .unwrap();
            let observer = Observer {
                bytes: BRANCH,
                coordinate: "jedit.text.branchWindow@2.branchWindow",
                units: 1_650_063,
                digest: "7272918ade9e018f2e0ac7dbaaf1e57bf7d43436a2f302e05397a93d3ac46d5a",
            };
            let observed = observer.evaluate(&session, &input);
            if fault == "valid" {
                let output = decode_canonical_cbor_v1(&observed.unwrap()).unwrap();
                assert_eq!(field(output, "bytes"), V::Bytes(vec![b'a']));
                basis = session.projection().unwrap().basis;
            } else {
                assert_eq!(observed.unwrap_err(), INVALID, "{fault}");
            }
            let event = Key {
                sequence: 1,
                basis: &basis,
                key: "l",
                modifiers: 0,
                composing: false,
                positions: None,
            };
            let attempt = event.identity(realm, session.release.id).unwrap();
            let position = session.realm.position();
            assert_eq!(position, 0);
            assert!(session.realm.terminal(attempt).is_none());
            // Replay the original IDs directly against the live graph, bypassing
            // ingress validation so only the admitted command can reject them.
            let candidate = session.prepare_on(&event, attempt, trusted);
            if fault == "valid" {
                assert!(candidate.is_ok());
                continue;
            }
            assert_eq!(
                candidate.err().as_deref(),
                Some("key-obstructed"),
                "{fault}"
            );
            let result = session.key(1, &basis, "l", 0, false);
            assert_eq!(result.err().as_deref(), Some(INVALID), "{fault}");
            assert_eq!(session.realm.position(), position, "{fault}");
            assert!(session.realm.terminal(attempt).is_none());
            assert_eq!(
                session
                    .window_graph()
                    .unwrap()
                    .edges_from(&buffer)
                    .find(|e| e.ty == schema::edge("canonicalHead"))
                    .unwrap()
                    .to,
                support.head
            );
        }
    }
}
