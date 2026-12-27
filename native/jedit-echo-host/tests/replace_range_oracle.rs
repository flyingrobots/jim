//! The v1 corpus is frozen at 5faa0b79, the last workspace tree.
//! Verify its published values without rebuilding the retired planner.
#[path = "support/replace_range_basis_witness.rs"]
mod basis_witness;
use std::path::PathBuf;

use basis_witness::{
    assert_retained_basis, corrupt_foreign_canonical_head, corrupt_stale_ancestry,
};
use sha2::{Digest, Sha256};
const EXPECTED_CORPUS_SHA256: &str = include_str!(
    "../../../contracts/jedit/lawpacks/replace-range-v1/replace-range-v1.oracle.sha256"
);

#[test]
fn frozen_oracle_matches_its_published_digest() {
    let bytes = std::fs::read(corpus_path()).expect("committed oracle");
    assert_eq!(
        format!("{}\n", hex::encode(Sha256::digest(bytes))),
        EXPECTED_CORPUS_SHA256
    );
}

#[test]
fn basis_obstructions_name_real_retained_heads() {
    let corpus: serde_json::Value = serde_json::from_slice(
        &std::fs::read(corpus_path()).expect("committed oracle corpus should exist"),
    )
    .expect("committed oracle corpus should decode");
    let cases = corpus["cases"]
        .as_array()
        .expect("oracle cases should be an array");

    assert_retained_basis(cases, "stale-basis", true);
    assert_retained_basis(cases, "foreign-basis", false);
}

#[test]
fn basis_witness_rejects_false_stale_and_foreign_relationships() {
    let corpus: serde_json::Value = serde_json::from_slice(
        &std::fs::read(corpus_path()).expect("committed oracle corpus should exist"),
    )
    .expect("committed oracle corpus should decode");

    let mut stale_cases = corpus["cases"]
        .as_array()
        .expect("oracle cases should be an array")
        .clone();
    corrupt_stale_ancestry(&mut stale_cases);
    assert!(
        std::panic::catch_unwind(|| assert_retained_basis(&stale_cases, "stale-basis", true))
            .is_err(),
        "stale witness accepted a current Head without stale ancestry"
    );

    let mut foreign_cases = corpus["cases"]
        .as_array()
        .expect("oracle cases should be an array")
        .clone();
    corrupt_foreign_canonical_head(&mut foreign_cases);
    assert!(
        std::panic::catch_unwind(|| {
            assert_retained_basis(&foreign_cases, "foreign-basis", false);
        })
        .is_err(),
        "foreign witness accepted a Buffer that did not name the invocation Head"
    );
}

#[test]
fn source_set_binds_native_dependency_selection() {
    let corpus: serde_json::Value = serde_json::from_slice(
        &std::fs::read(corpus_path()).expect("committed oracle corpus should exist"),
    )
    .expect("committed oracle corpus should decode");
    let paths = corpus["sourceSet"]["paths"]
        .as_array()
        .expect("source-set paths should be an array");
    for required in [
        "native/jedit-echo-host/Cargo.toml",
        "native/jedit-echo-host/Cargo.lock",
        "native/jedit-echo-host/src/rope/fact_read.rs",
    ] {
        assert!(
            paths.iter().any(|path| path == required),
            "source set must bind {required}"
        );
    }
}

fn corpus_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../contracts/jedit/lawpacks/replace-range-v1/replace-range-v1.oracle.json")
}

#[path = "support/records.rs"]
pub mod records;
