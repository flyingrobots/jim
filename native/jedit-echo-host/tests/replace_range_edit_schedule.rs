//! Jim's edit-schedule builder (jedit#432 R5) against the reference TS
//! builder: for every schema-2 fixture case, the rope rows are installed in a
//! real Echo `GraphStore`, Jim's builder walks them, and the canonical
//! invocation input must equal the committed vector byte for byte.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "test code fails loudly"
)]

use bytes::Bytes;
#[path = "support/edit_schedule/mod.rs"]
pub mod edit_schedule;
use edit_schedule::{edit_schedule, encode_input, ScheduleEdit, ScheduleError, ScheduleTypes};
use serde_json::Value;
use warp_core::{
    AtomPayload, AttachmentValue, EdgeId, EdgeRecord, GraphStore, NodeId, NodeRecord, TypeId,
    WarpId,
};

const FIXTURES: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../contracts/jedit/acceptance/replace-range-schema-2/replace-range-schema-2.fixtures.json"
));
const VECTORS: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../contracts/jedit/acceptance/replace-range-schema-2/edit-schedule-v1.vectors.json"
));

const DEEP_VECTORS: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../contracts/jedit/acceptance/replace-range-schema-2/edit-schedule-v1.deep-vectors.json"
));

const CAP_VECTORS: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../contracts/jedit/acceptance/replace-range-schema-2/edit-schedule-v1.cap-vectors.json"
));

fn id(value: &Value) -> [u8; 32] {
    hex::decode(value.as_str().expect("hex id"))
        .expect("hex")
        .try_into()
        .expect("32 bytes")
}

fn store(profile: &Value, basis: &Value) -> GraphStore {
    let mut graph = GraphStore::new(WarpId(id(&profile["warp"]["id"])));
    for node in basis["nodes"].as_array().expect("nodes") {
        let kind = node["type"].as_str().expect("type");
        let node_id = NodeId(id(&node["id"]));
        graph.insert_node(
            node_id,
            NodeRecord {
                ty: TypeId(id(&profile["nodeTypes"][kind]["id"])),
            },
        );
        let atom = hex::decode(node["atomHex"].as_str().expect("atom")).expect("atom hex");
        let payload = AtomPayload {
            type_id: TypeId(id(&profile["atomTypes"][kind]["id"])),
            bytes: Bytes::from(atom),
        };
        graph.set_node_attachment(node_id, Some(AttachmentValue::Atom(payload)));
    }
    for edge in basis["edges"].as_array().expect("edges") {
        let kind = edge["type"].as_str().expect("type");
        let from = NodeId(id(&edge["from"]));
        graph.insert_edge(
            from,
            EdgeRecord {
                id: EdgeId(id(&edge["id"])),
                from,
                to: NodeId(id(&edge["to"])),
                ty: TypeId(id(&profile["edgeTypes"][kind]["id"])),
            },
        );
    }
    graph
}

#[test]
fn jims_builder_writes_the_reference_schedule_for_every_fixture_case() {
    let fixtures: Value = serde_json::from_str(FIXTURES).expect("fixtures");
    let vectors: Value = serde_json::from_str(VECTORS).expect("vectors");
    let profile = &fixtures["profile"];
    let ty = |group: &str, kind: &str| TypeId(id(&profile[group][kind]["id"]));
    let types = ScheduleTypes {
        leaf: ty("nodeTypes", "Leaf"),
        branch: ty("nodeTypes", "Branch"),
        root: ty("edgeTypes", "root"),
        left: ty("edgeTypes", "left"),
        right: ty("edgeTypes", "right"),
    };
    let rows = fixtures["rows"].as_array().expect("rows").iter();
    let cases: Vec<&Value> = rows
        .chain(fixtures["additions"].as_array().expect("additions"))
        .collect();
    let expected = vectors["vectors"].as_array().expect("vectors");
    assert_eq!(cases.len(), expected.len(), "one vector per fixture case");
    assert!(cases.len() >= 64);
    let mut refused = 0;
    for (case, vector) in cases.iter().zip(expected) {
        assert_eq!(case["id"], vector["id"], "vectors follow the fixture order");
        let graph = store(profile, &case["basis"]);
        let invocation = &case["invocation"];
        let replacement = hex::decode(invocation["replacementHex"].as_str().unwrap()).unwrap();
        let edit = ScheduleEdit {
            buffer_id: NodeId(id(&invocation["bufferId"])),
            basis_head_id: NodeId(id(&invocation["basisHeadId"])),
            start_byte: invocation["startByte"].as_str().unwrap().parse().unwrap(),
            end_byte: invocation["endByte"].as_str().unwrap().parse().unwrap(),
            replacement: &replacement,
        };
        let built = edit_schedule(&graph, types, &edit);
        // A plan past capacity is refused (#446); the vector still carries
        // the truncated input the operation is tested to refuse.
        if let Some(kind) = vector["builderError"].as_str() {
            assert_eq!(
                built.map_err(|error| kind_of(&error)),
                Err(kind),
                "case {}",
                case["id"]
            );
            refused += 1;
            continue;
        }
        let schedule = built.expect("schedule");
        let input = encode_input(graph.warp_id(), &edit, &schedule);
        assert_eq!(
            hex::encode(input),
            vector["inputHex"].as_str().unwrap(),
            "case {}",
            case["id"]
        );
    }
    assert_eq!(refused, 1, "cyclic-right-endpoint is refused");
}

fn kind_of(error: &ScheduleError) -> &'static str {
    match error {
        ScheduleError::TooManyRows(_) => "TooManyRows",
        ScheduleError::TooManyEdges(_) => "TooManyEdges",
        ScheduleError::TooManyOccurrences(_) => "TooManyOccurrences",
    }
}

fn count_of(error: &ScheduleError) -> usize {
    match error {
        ScheduleError::TooManyRows(n)
        | ScheduleError::TooManyEdges(n)
        | ScheduleError::TooManyOccurrences(n) => *n,
    }
}

/// Capacity (#446): exactly 128 occurrences build, one more is refused with
/// `TooManyOccurrences` instead of a truncated schedule, over distinct and
/// repeated subtrees alike. Same bytes or same error as the TS builder.
#[test]
fn jims_builder_refuses_a_plan_past_capacity() {
    use sha2::{Digest, Sha256};
    let fixtures: Value = serde_json::from_str(FIXTURES).expect("fixtures");
    let cap: Value = serde_json::from_str(CAP_VECTORS).expect("cap vectors");
    let profile = &fixtures["profile"];
    let ty = |group: &str, kind: &str| TypeId(id(&profile[group][kind]["id"]));
    let types = ScheduleTypes {
        leaf: ty("nodeTypes", "Leaf"),
        branch: ty("nodeTypes", "Branch"),
        root: ty("edgeTypes", "root"),
        left: ty("edgeTypes", "left"),
        right: ty("edgeTypes", "right"),
    };
    let shapes = cap["shapes"].as_array().expect("shapes");
    assert_eq!(shapes.len(), 4);
    for shape in shapes {
        let graph = store(profile, &shape["basis"]);
        let invocation = &shape["invocation"];
        let edit = ScheduleEdit {
            buffer_id: NodeId(id(&invocation["bufferId"])),
            basis_head_id: NodeId(id(&invocation["basisHeadId"])),
            start_byte: invocation["startByte"].as_str().unwrap().parse().unwrap(),
            end_byte: invocation["endByte"].as_str().unwrap().parse().unwrap(),
            replacement: &[],
        };
        let built = edit_schedule(&graph, types, &edit);
        if let Some(error) = shape.get("error") {
            let got = built.expect_err("a plan past capacity is refused");
            assert_eq!(
                (kind_of(&got), count_of(&got) as u64),
                (
                    error["kind"].as_str().unwrap(),
                    error["count"].as_u64().unwrap()
                ),
                "shape {}",
                shape["shape"]
            );
            continue;
        }
        let schedule = built.expect("an exact-cap plan builds");
        assert_eq!(
            (
                schedule.occurrences.len() as u64,
                schedule.edges.len() as u64
            ),
            (
                shape["occurrences"].as_u64().unwrap(),
                shape["edges"].as_u64().unwrap()
            ),
            "shape {}",
            shape["shape"]
        );
        let input = encode_input(graph.warp_id(), &edit, &schedule);
        assert_eq!(
            (input.len() as u64, hex::encode(Sha256::digest(&input))),
            (
                shape["inputBytes"].as_u64().unwrap(),
                shape["inputSha256"].as_str().unwrap().to_owned()
            ),
            "shape {}",
            shape["shape"]
        );
    }
}

/// Deep ropes (jedit#440): the tightened selection's joins, rotations,
/// spanning cuts, witnesses and no-op comparisons must match the reference
/// builder byte for byte (by SHA-256 and length of the whole input).
#[test]
fn jims_builder_matches_the_reference_on_deep_ropes() {
    use sha2::{Digest, Sha256};
    let fixtures: Value = serde_json::from_str(FIXTURES).expect("fixtures");
    let deep: Value = serde_json::from_str(DEEP_VECTORS).expect("deep vectors");
    let profile = &fixtures["profile"];
    let ty = |group: &str, kind: &str| TypeId(id(&profile[group][kind]["id"]));
    let types = ScheduleTypes {
        leaf: ty("nodeTypes", "Leaf"),
        branch: ty("nodeTypes", "Branch"),
        root: ty("edgeTypes", "root"),
        left: ty("edgeTypes", "left"),
        right: ty("edgeTypes", "right"),
    };
    let mut count = 0;
    for shape in deep["shapes"].as_array().expect("shapes") {
        let graph = store(profile, &shape["basis"]);
        for case in shape["cases"].as_array().expect("cases") {
            let invocation = &case["invocation"];
            let replacement = hex::decode(invocation["replacementHex"].as_str().unwrap()).unwrap();
            let edit = ScheduleEdit {
                buffer_id: NodeId(id(&invocation["bufferId"])),
                basis_head_id: NodeId(id(&invocation["basisHeadId"])),
                start_byte: invocation["startByte"].as_str().unwrap().parse().unwrap(),
                end_byte: invocation["endByte"].as_str().unwrap().parse().unwrap(),
                replacement: &replacement,
            };
            let schedule = edit_schedule(&graph, types, &edit).expect("schedule");
            let input = encode_input(graph.warp_id(), &edit, &schedule);
            assert_eq!(
                (input.len() as u64, hex::encode(Sha256::digest(&input))),
                (
                    case["inputBytes"].as_u64().unwrap(),
                    case["inputSha256"].as_str().unwrap().to_owned()
                ),
                "case {}",
                case["id"]
            );
            count += 1;
        }
    }
    assert_eq!(count, 75);
}

/// A Branch whose children are itself: the witness text walk must stay
/// bounded (Baker Street F-1 on #434). Unbounded, it visits about 2^64 paths.
#[test]
fn a_self_referencing_branch_keeps_the_witness_walk_bounded() {
    struct Loop {
        head: NodeId,
        branch: NodeId,
        types: ScheduleTypes,
    }
    impl edit_schedule::RopeRows for Loop {
        fn node_type(&self, id: &NodeId) -> Option<TypeId> {
            (*id == self.branch).then_some(self.types.branch)
        }
        fn atom(&self, _: &NodeId) -> Option<(TypeId, &[u8])> {
            None
        }
        fn targets(&self, id: &NodeId, ty: &TypeId) -> Vec<NodeId> {
            let root = *id == self.head && *ty == self.types.root;
            let child = *id == self.branch && (*ty == self.types.left || *ty == self.types.right);
            if root || child {
                vec![self.branch]
            } else {
                Vec::new()
            }
        }
    }
    let types = ScheduleTypes {
        leaf: TypeId([1; 32]),
        branch: TypeId([2; 32]),
        root: TypeId([3; 32]),
        left: TypeId([4; 32]),
        right: TypeId([5; 32]),
    };
    let rows = Loop {
        head: NodeId([6; 32]),
        branch: NodeId([7; 32]),
        types,
    };
    let edit = ScheduleEdit {
        buffer_id: NodeId([8; 32]),
        basis_head_id: rows.head,
        start_byte: 0,
        end_byte: 1,
        replacement: b"x",
    };
    let schedule = edit_schedule(&rows, types, &edit).expect("schedule");
    assert_eq!(schedule.witness, None);
}
