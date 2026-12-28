//! The native adapter carries exact coordinates and deliberately limited evidence.
use serde::{Deserialize, Serialize};
use warp_core::{
    scoped_history::{Coverage, Decision, Row},
    CausalReceiptHistoryDirection,
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Binding {
    pub(super) worldline_id: String,
    pub(super) history_binding: String,
}

#[derive(Debug, Copy, Clone, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub(super) enum Direction {
    OldestFirst,
    NewestFirst,
}

impl From<Direction> for CausalReceiptHistoryDirection {
    fn from(direction: Direction) -> Self {
        match direction {
            Direction::OldestFirst => Self::OldestFirst,
            Direction::NewestFirst => Self::NewestFirst,
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Resume {
    pub frontier: String,
    pub handle: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    pub(crate) request_id: u64,
    pub(super) worldline_id: String,
    pub(super) buffer_id: String,
    pub(super) basis_head_id: String,
    pub(super) history_binding: String,
    pub(super) direction: Direction,
    #[serde(skip_serializing)]
    pub(super) limit: usize,
    #[serde(default, deserialize_with = "resume", skip_serializing)]
    pub(super) resume: Option<Resume>,
}

// Only omission starts a new traversal. Explicit null must not silently
// replace a live continuation.
fn resume<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Option<Resume>, D::Error> {
    Resume::deserialize(deserializer).map(Some)
}

#[derive(Debug, Serialize)]
pub(super) struct Entry {
    receipt: String,
    operation: u32,
    decision: &'static str,
}

impl From<Row> for Entry {
    fn from(row: Row) -> Self {
        Self {
            receipt: hex::encode(row.receipt.to_canonical_bytes()),
            operation: row.operation,
            decision: match row.decision {
                Decision::Applied => "applied",
                Decision::Rejected => "rejected",
                Decision::Unknown => "unknown",
                Decision::NoMatchingRule => "no-matching-rule",
            },
        }
    }
}

#[derive(Debug, Serialize)]
pub struct Page {
    #[serde(flatten)]
    pub(super) scope: Request,
    pub(super) frontier: String,
    pub(super) calls: usize,
    pub(super) rows: Vec<Entry>,
    pub(super) next: Option<String>,
    #[serde(serialize_with = "coverage")]
    pub(super) coverage: Coverage,
    #[serde(flatten)]
    pub(super) evidence: Evidence,
}

fn coverage<S: serde::Serializer>(value: &Coverage, serializer: S) -> Result<S::Ok, S::Error> {
    serializer.serialize_str(match value {
        Coverage::Complete => "complete",
        Coverage::Incomplete => "incomplete",
    })
}

#[derive(Debug, Serialize)]
pub(super) struct Evidence {
    binding: &'static str,
    ranges: &'static str,
    gaps: &'static str,
    supported: &'static str,
    inverse: &'static str,
    undo: &'static str,
    redo: &'static str,
}

pub(super) const EDIT_EVIDENCE: Evidence = Evidence {
    binding: "unverified",
    ranges: "unknown",
    gaps: "unknown",
    supported: "retained-edits",
    inverse: "unsupported",
    undo: "unknown",
    redo: "unknown",
};
