//! Bounded provenance at one authenticated observation.
use super::{Evidence, Result, Session, INVALID, STALE_BASIS};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Range {
    buffer_id: String,
    basis: String,
    head: String,
    start: usize,
    end: usize,
    proof: Proof,
    coverage: Coverage,
    fragments: Vec<Fragment>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum Coverage {
    Complete,
    Partial,
    Unavailable,
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Fragment {
    Import {
        start: usize,
        end: usize,
        source_head: String,
        source_start: usize,
        source_end: usize,
    },
    Edit {
        start: usize,
        end: usize,
        evidence: Box<Evidence>,
    },
    Unavailable {
        start: usize,
        end: usize,
        reason: &'static str,
    },
}

// The host has no proof provider. Coverage never implies verification.
#[derive(Serialize)]
#[serde(tag = "posture", rename_all = "kebab-case")]
enum Proof {
    None,
}

impl Session {
    /// Explain a nonempty byte interval using at most one retained transition.
    ///
    /// # Errors
    /// Rejects another basis, invalid UTF-8 bounds and unverifiable observations.
    pub fn explain_range(&self, basis: &str, start: usize, end: usize) -> Result<Range> {
        let snapshot = self.snapshot()?;
        let head = hex::encode(snapshot.head);
        let view = self.project(snapshot)?;
        if basis != view.basis {
            return Err(STALE_BASIS.into());
        }
        if start >= end || view.text.get(start..end).is_none() {
            return Err("invalid-range".into());
        }
        let mut range = Range {
            buffer_id: hex::encode(self.buffer.0),
            basis: view.basis,
            head,
            start,
            end,
            proof: Proof::None,
            coverage: Coverage::Complete,
            fragments: Vec::new(),
        };
        if let Some(evidence) = view.evidence {
            range.trace(evidence, view.sequence)?;
        } else {
            range.import(start, range.head.clone(), 0)?;
        }
        Ok(range)
    }
}

impl Range {
    fn trace(&mut self, evidence: Evidence, sequence: u64) -> Result<()> {
        // The admitted Jim state has a single prefix edit. Its surviving
        // suffix belongs to the import only if this was the first transition.
        let edit = &evidence.edit;
        let prior = edit.prior_head.clone();
        let split = usize::from(edit.result_end);
        let shift = usize::from(edit.prior_end)
            .checked_sub(split)
            .ok_or(INVALID)?;
        if self.start < split {
            self.fragments.push(Fragment::Edit {
                start: self.start,
                end: self.end.min(split),
                evidence: Box::new(evidence),
            });
        }
        let start = self.start.max(split);
        if start < self.end {
            if sequence == 1 {
                return self.import(start, prior, shift);
            }
            self.coverage = if self.fragments.is_empty() {
                Coverage::Unavailable
            } else {
                Coverage::Partial
            };
            self.fragments.push(Fragment::Unavailable {
                start,
                end: self.end,
                reason: "history-unavailable",
            });
        }
        Ok(())
    }

    fn import(&mut self, start: usize, source_head: String, shift: usize) -> Result<()> {
        self.fragments.push(Fragment::Import {
            start,
            end: self.end,
            source_head,
            source_start: start.checked_add(shift).ok_or(INVALID)?,
            source_end: self.end.checked_add(shift).ok_or(INVALID)?,
        });
        Ok(())
    }
}
