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
            range.import(start, end, range.head.clone(), 0)?;
        }
        Ok(range)
    }
}

impl Range {
    fn trace(&mut self, evidence: Evidence, sequence: u64) -> Result<()> {
        let edit = &evidence.edit;
        let first = super::Interval {
            start: edit.start,
            end: edit.result_end,
        };
        let mut cursor = self.start;
        for span in std::iter::once(first).chain(edit.second) {
            let start = usize::from(span.start).max(cursor).min(self.end);
            let end = usize::from(span.end).min(self.end);
            self.unchanged(cursor, start, sequence, &edit.prior_head, 0)?;
            if start < end {
                self.fragments.push(Fragment::Edit {
                    start,
                    end,
                    evidence: Box::new(evidence.clone()),
                });
            }
            cursor = start.max(end);
        }
        let shift = usize::from(edit.prior_end.checked_sub(edit.result_end).ok_or(INVALID)?);
        self.unchanged(cursor, self.end, sequence, &edit.prior_head, shift)?;
        if self
            .fragments
            .iter()
            .any(|f| matches!(f, Fragment::Unavailable { .. }))
        {
            self.coverage = if self
                .fragments
                .iter()
                .any(|f| matches!(f, Fragment::Edit { .. }))
            {
                Coverage::Partial
            } else {
                Coverage::Unavailable
            };
        }
        Ok(())
    }

    fn unchanged(
        &mut self,
        start: usize,
        end: usize,
        sequence: u64,
        prior: &str,
        shift: usize,
    ) -> Result<()> {
        if start >= end {
            return Ok(());
        }
        if sequence == 1 {
            return self.import(start, end, prior.to_owned(), shift);
        }
        self.fragments.push(Fragment::Unavailable {
            start,
            end,
            reason: "history-unavailable",
        });
        Ok(())
    }

    fn import(
        &mut self,
        start: usize,
        end: usize,
        source_head: String,
        shift: usize,
    ) -> Result<()> {
        self.fragments.push(Fragment::Import {
            start,
            end,
            source_head,
            source_start: start.checked_add(shift).ok_or(INVALID)?,
            source_end: end.checked_add(shift).ok_or(INVALID)?,
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jim::state;

    #[test]
    fn disjoint_queries_clip_edits_and_leave_only_the_gap_imported() {
        let (_, edit, _) = state::change(
            1,
            &[255, 0, 0, 0, 1, 0, 3, 0, 4],
            [[1; 32]; 3],
            [2; 32],
            "AéB".as_bytes(),
        )
        .unwrap();
        let evidence = Evidence {
            edit: edit.unwrap(),
            repeat: None,
            attempt: String::new(),
            release: String::new(),
            reading: String::new(),
            observation: String::new(),
            receipt: String::new(),
            order: 1,
        };
        let mut range = Range {
            buffer_id: String::new(),
            basis: String::new(),
            head: String::new(),
            start: 0,
            end: 4,
            proof: Proof::None,
            coverage: Coverage::Complete,
            fragments: Vec::new(),
        };
        range.trace(evidence.clone(), 1).unwrap();
        assert!(matches!(
            range.fragments.as_slice(),
            [
                Fragment::Edit {
                    start: 0,
                    end: 1,
                    ..
                },
                Fragment::Import {
                    start: 1,
                    end: 3,
                    source_start: 1,
                    source_end: 3,
                    ..
                },
                Fragment::Edit {
                    start: 3,
                    end: 4,
                    ..
                }
            ]
        ));
        for (start, end) in [(0, 1), (3, 4)] {
            range.start = start;
            range.end = end;
            range.fragments.clear();
            range.trace(evidence.clone(), 1).unwrap();
            assert!(
                matches!(range.fragments.as_slice(),[Fragment::Edit{start:a,end:b,..}] if *a==start && *b==end)
            );
        }
        range.start = 1;
        range.end = 3;
        range.fragments.clear();
        range.trace(evidence.clone(), 1).unwrap();
        assert!(matches!(
            range.fragments.as_slice(),
            [Fragment::Import {
                source_start: 1,
                source_end: 3,
                ..
            }]
        ));
        range.fragments.clear();
        range.trace(evidence, 2).unwrap();
        assert!(matches!(range.coverage, Coverage::Unavailable));
        assert!(matches!(
            range.fragments.as_slice(),
            [Fragment::Unavailable {
                start: 1,
                end: 3,
                ..
            }]
        ));
    }
}
