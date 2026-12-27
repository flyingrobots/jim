//! A caller-held witness of unnamed register writes. Only the latest
//! settled value is recoverable from Jim. Copies do not write to Echo.

use super::{hash, state, Projection, Result, Session, INVALID, STALE_BASIS};
use sha2::{Digest, Sha256};
use std::{collections::VecDeque, ops::Range};

/// Each entry contains at most one bounded Jim leaf.
pub const CAPACITY: usize = 8;

/// Register addressed by the command.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Register {
    /// The unnamed register, always the newest write in this history.
    Unnamed,
}

/// Unit of the copied material.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shape {
    /// A contiguous sequence of whole UTF-8 scalars.
    Characterwise,
}

/// Distinguish a settled edit from a read that left the realm untouched.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Origin {
    /// Echo admitted the command and retained the resulting observation.
    Settled {
        /// Identity of this command's terminal, including for a repeat.
        receipt: String,
        /// Serialization position of the Echo terminal.
        order: u64,
    },
    /// A local copy has no terminal or receipt.
    Yank {
        /// Verified projection observed by the caller.
        basis: String,
    },
}

/// An immutable entry while held by the ring. An owned clone is a report,
/// never authority to submit an edit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    /// Logical destination.
    pub name: Register,
    /// One-based write order within this caller's history.
    pub sequence: u64,
    /// Text selection semantics.
    pub shape: Shape,
    /// Complete retained material.
    pub text: String,
    /// Lowercase SHA-256 of the exact UTF-8 bytes.
    pub digest: String,
    /// TextWindow identity over the source buffer, head and support.
    pub source_basis: String,
    /// Source rope head, before a settled change.
    pub source_head: String,
    /// Half-open UTF-8 byte interval in the source.
    pub source_range: Range<usize>,
    /// Echo attempt for an edit, local copy identity for a yank.
    pub command_id: String,
    /// Evidence available to the caller.
    pub origin: Origin,
}

/// Opt-in register witness. Route keys through this handle while retaining
/// history. An intervening write outside this handle requires a new history.
pub struct History {
    basis: String,
    writes: VecDeque<Entry>,
}

impl History {
    /// Start at a verified projection. After recovery, only the latest
    /// settled register can seed a new history.
    ///
    /// # Errors
    /// Refuses a projection without valid graph and terminal evidence.
    pub fn new(session: &Session) -> Result<Self> {
        let view = session.projection()?;
        let mut ring = Self {
            basis: view.basis.clone(),
            writes: VecDeque::with_capacity(CAPACITY),
        };
        if view.evidence.is_some() {
            ring.settled(&view, 1)?;
        }
        Ok(ring)
    }

    /// Inspect the unnamed register without advancing a cursor.
    #[must_use]
    pub fn head(&self) -> Option<&Entry> {
        self.writes.front()
    }

    /// Inspect retained entries from newest to oldest.
    pub fn entries(&self) -> impl ExactSizeIterator<Item = &Entry> {
        self.writes.iter()
    }

    /// Visit older entries and wrap, leaving the unnamed head unchanged.
    /// Empty histories yield no entries.
    pub fn cycle(&self) -> impl Iterator<Item = &Entry> {
        self.writes.iter().cycle()
    }

    fn next(&self, basis: &str) -> Result<u64> {
        if basis != self.basis {
            return Err(STALE_BASIS.into());
        }
        self.head()
            .map_or(Some(1), |e| e.sequence.checked_add(1))
            .ok_or_else(|| "register-sequence-exhausted".into())
    }

    fn retain(&mut self, entry: Entry) {
        if self.writes.len() == CAPACITY {
            self.writes.pop_back();
        }
        self.writes.push_front(entry);
    }

    fn settled(&mut self, view: &Projection, sequence: u64) -> Result<()> {
        let evidence = view.evidence.as_ref().ok_or(INVALID)?;
        let edit = &evidence.edit;
        if edit.second.is_some() {
            return Err("register-evidence-unavailable".into());
        }
        self.retain(Entry {
            name: Register::Unnamed,
            sequence,
            shape: Shape::Characterwise,
            text: view.register.clone(),
            digest: digest(&view.register),
            source_basis: evidence.reading.clone(),
            source_head: edit.prior_head.clone(),
            source_range: usize::from(edit.start)..usize::from(edit.prior_end),
            command_id: evidence.attempt.clone(),
            origin: Origin::Settled {
                receipt: evidence.receipt.clone(),
                order: evidence.order,
            },
        });
        self.basis.clone_from(&view.basis);
        Ok(())
    }

    /// Submit the same physical input as [Session::key]. Only a fresh
    /// committed edit adds a write. Motion advances only the basis.
    ///
    /// # Errors
    /// Refuses skipped or foreign projections, exhausted history sequence
    /// numbers and all inputs rejected by the session.
    pub fn key(
        &mut self,
        session: &mut Session,
        sequence: u64,
        basis: &str,
        key: &str,
        modifiers: u8,
        composing: bool,
    ) -> Result<Projection> {
        self.next(&session.projection()?.basis)?;
        session.key_with(sequence, basis, key, modifiers, composing, |view| {
            if view.motion.is_some() {
                self.basis.clone_from(&view.basis);
            } else if view.basis != self.basis {
                self.settled(view, self.next(&self.basis)?)?;
            }
            Ok(())
        })
    }

    /// Copy a nonempty current range into this history only.
    ///
    /// # Errors
    /// Refuses stale or foreign projections, invalid UTF-8 boundaries,
    /// exhausted sequence numbers and unverifiable observations.
    pub fn yank(&mut self, session: &Session, basis: &str, range: Range<usize>) -> Result<()> {
        let snapshot = session.snapshot()?;
        let head = snapshot.head;
        let reading = state::window_basis(session.buffer, head, snapshot.support);
        let view = session.project(snapshot)?;
        let sequence = self.next(&view.basis)?;
        if basis != view.basis {
            return Err(STALE_BASIS.into());
        }
        let text = view
            .text
            .get(range.clone())
            .filter(|s| !s.is_empty())
            .ok_or("invalid-range")?;
        let start = u64::try_from(range.start).map_err(|_| INVALID)?;
        let end = u64::try_from(range.end).map_err(|_| INVALID)?;
        let command = hash(
            b"jim:register-yank:v1\0",
            &[
                basis.as_bytes(),
                &sequence.to_be_bytes(),
                &start.to_be_bytes(),
                &end.to_be_bytes(),
            ]
            .concat(),
        );
        self.retain(Entry {
            name: Register::Unnamed,
            sequence,
            shape: Shape::Characterwise,
            text: text.into(),
            digest: digest(text),
            source_basis: hex::encode(reading),
            source_head: hex::encode(head),
            source_range: range,
            command_id: hex::encode(command),
            origin: Origin::Yank { basis: view.basis },
        });
        Ok(())
    }
}

fn digest(text: &str) -> String {
    hex::encode(Sha256::digest(text.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::jim::Evidence;

    #[test]
    fn disjoint_receipt_cannot_seed_a_single_register_entry() {
        let (_, edit, _) = state::change(
            1,
            &[255, 0, 0, 0, 1, 0, 3, 0, 4],
            [[1; 32]; 3],
            [2; 32],
            b"B--B",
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
        let view = Projection {
            motion: None,
            script: None,
            text: "B--B".into(),
            cursor: 0,
            mode: "normal".into(),
            register: String::new(),
            pending: String::new(),
            basis: "next".into(),
            sequence: 1,
            evidence: Some(evidence),
        };
        let mut history = History {
            basis: "prior".into(),
            writes: VecDeque::new(),
        };
        assert_eq!(
            history.settled(&view, 1).unwrap_err(),
            "register-evidence-unavailable"
        );
        assert!(history.head().is_none());
        assert_eq!(history.basis, "prior");
    }
}
