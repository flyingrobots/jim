//! Count logical graph bytes across real schema-2 Tick commits (#243).
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::print_stdout,
    dead_code,
    reason = "standalone witness shares the native Tick harness and reports measurements"
)]

include!("support/replace_range_tick_harness.rs");
include!("support/replace_range_tick_proof.rs");

const LEAF_BYTES: usize = 4096;
const BLOCKS: usize = 16;
const EDITS: usize = 32;
// One changed leaf, its framing, the copied branch path and head facts.
// This workload allows one leaf's worth of metadata per substitution.
const METADATA_BUDGET: usize = LEAF_BYTES;

struct Retained {
    payload: usize,
    metadata: usize,
}

fn measure(case: &Case, store: &GraphStore) -> Retained {
    let mut atoms = 0;
    let mut payload = 0;
    for (node, record) in store.iter_nodes() {
        let Some(AttachmentValue::Atom(atom)) = store.node_attachment(node) else {
            panic!("expected a rope atom");
        };
        atoms += atom.bytes.len();
        if record.ty == case.ty("nodeTypes", "Leaf") {
            let value = decode(&atom.bytes).unwrap();
            let V::Bytes(bytes) = field(&value, "bytes") else {
                panic!("missing leaf bytes");
            };
            payload += bytes.len();
        }
    }
    Retained {
        payload,
        metadata: atoms - payload,
    }
}

#[test]
fn retained_bytes_follow_changed_leaves() {
    let case = case("middle-ascii-insert");
    let mut proof = open(&case, None, true);
    let mut expected = case.rope_text(&case.store());
    let mut commit = |start: usize, end: usize, replacement: Vec<u8>| {
        let store = proof.store();
        let edit = Edit {
            basis_head: case.canonical_head(&store),
            start: start.try_into().unwrap(),
            end: end.try_into().unwrap(),
            replacement,
        };
        let input = case.input("retention", &store, &edit);
        proof.submit("retention", &input);
        let after = proof.store();
        expected = edit.apply(&expected);
        let projection = case.rope_text(&after);
        assert_eq!(projection, expected);
        (measure(&case, &after), projection.len())
    };
    let mut initial = None;
    for block in 0..BLOCKS {
        let byte = b'a' + u8::try_from(block).unwrap();
        initial = Some(commit(0, 0, vec![byte; LEAF_BYTES]));
    }
    let (basis, length) = initial.unwrap();
    assert!(length >= BLOCKS * LEAF_BYTES);
    assert!(basis.payload >= length);
    println!(
        "BASIS payload={} metadata={} length={length}",
        basis.payload, basis.metadata
    );
    let mut previous = basis;
    let mut projected = 0;
    for step in 1..=EDITS {
        let offset = (step % BLOCKS) * LEAF_BYTES + step;
        let (retained, bytes) = commit(offset, offset + 1, vec![b'X']);
        projected += bytes;
        assert_eq!(bytes, length);
        assert!(retained.payload > previous.payload);
        println!(
            "EDIT {step} payload={} metadata={} projected={projected}",
            retained.payload, retained.metadata
        );
        assert!(
            retained.payload <= previous.payload + LEAF_BYTES,
            "full snapshot at edit {step}"
        );
        assert!(
            retained.metadata <= previous.metadata + METADATA_BUDGET,
            "metadata budget exceeded at edit {step}"
        );
        previous = retained;
    }
}
