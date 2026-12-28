//! Immutable provenance of the schema-1 corpus published at 5faa0b79.
//! Replaying the planner checks the frozen outputs under their original provenance.

pub const SOURCE_SET_ALGORITHM: &str = "sha256";
pub const SOURCE_SET_DOMAIN: &[u8] = b"jedit.replace-range.oracle-source.v1\0";
pub const SOURCE_SET_FRAMING: &str =
    "domain || repeated(u32be-path-length || path-utf8 || u64be-byte-length || bytes)";

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceSet {
    pub algorithm: &'static str,
    pub domain_hex: String,
    pub framing: &'static str,
    pub paths: Vec<&'static str>,
    pub digest_hex: String,
}

pub fn source_set() -> SourceSet {
    SourceSet {
        algorithm: SOURCE_SET_ALGORITHM,
        domain_hex: hex::encode(SOURCE_SET_DOMAIN),
        framing: SOURCE_SET_FRAMING,
        paths: vec![
            "native/jedit-echo-host/Cargo.toml",
            "native/jedit-echo-host/Cargo.lock",
            "native/jedit-echo-host/src/error.rs",
            "native/jedit-echo-host/src/identity.rs",
            "native/jedit-echo-host/src/records.rs",
            "native/jedit-echo-host/src/rope.rs",
            "native/jedit-echo-host/src/rope/fact_read.rs",
            "native/jedit-echo-host/src/rope/fault.rs",
            "native/jedit-echo-host/src/rope/join.rs",
            "native/jedit-echo-host/src/rope/replace.rs",
            "native/jedit-echo-host/src/rope/tree.rs",
            "native/jedit-echo-host/src/rope/window.rs",
            "native/jedit-echo-host/tests/replace_range_oracle.rs",
            "native/jedit-echo-host/tests/support/replace_range_basis.rs",
            "native/jedit-echo-host/tests/support/replace_range_basis_witness.rs",
            "native/jedit-echo-host/tests/support/replace_range_contract.rs",
            "native/jedit-echo-host/tests/support/replace_range_consequence.rs",
            "native/jedit-echo-host/tests/support/replace_range_consequence_tests.rs",
            "native/jedit-echo-host/tests/support/replace_range_legacy.rs",
            "native/jedit-echo-host/tests/support/replace_range_oracle.rs",
            "native/jedit-echo-host/tests/support/replace_range_oracle_tests.rs",
            "native/jedit-echo-host/tests/support/replace_range_source_set.rs",
        ],
        digest_hex: "7b736bafa1350b0ab8f5739eeddbbce0329c568a3559d4ef832fa6c4b082cca0".into(),
    }
}
