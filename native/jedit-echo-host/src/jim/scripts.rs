//! Decode Jim's bounded progress and authenticate the referenced terminals.
use super::{
    b, encode, hash, map, state::Snapshot, Hash, Key, Projection, Result, Session, INVALID, V,
};
use serde::Serialize;

mod preview;
pub use preview::{PredictedStop, ScriptPreview};
const PLAY: &str = "@";
const FIRST: u8 = 1;
const DONE: u8 = 2;
const ENTRY: usize = 65;

/// Receipts and posture recovered for the current register.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScriptReport {
    /// Register and recording format.
    pub register: String,
    /// Source attempt that opened the recording.
    pub macro_id: String,
    /// Source terminals in recording order.
    pub recorded: Vec<String>,
    /// Number of settled playback edits.
    pub applied: usize,
    /// Ordered attempts and receipts for the applied prefix.
    pub transitions: Vec<Transition>,
    /// One-based entry and receipt of a refused operation.
    pub obstructed: Option<Obstruction>,
    /// Current posture verified from retained evidence.
    pub posture: &'static str,
    /// Current committed reading.
    pub reading: String,
}

/// A no-write Jim observation and its terminal.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Obstruction {
    /// Terminal for the entry that could not run.
    #[serde(flatten)]
    pub step: Transition,
    /// Refusal arm authenticated by the observation.
    pub reason: &'static str,
}

impl Snapshot {
    fn reason(&self, attempt: Hash, digest: Hash) -> Result<&'static str> {
        let number = self.sequence.checked_add(1).ok_or(INVALID)?;
        for reason in ["not-ascii-letter", "no-ascii-byte"] {
            let state = [reason.as_bytes(), &attempt].concat();
            let observation = encode(&map(vec![
                ("state", b(state)),
                ("text", b(&self.text)),
                ("headId", b(self.head)),
                ("supportId", b(self.support)),
                ("sequence", V::Integer(number.into())),
            ]))?;
            if hash(b"echo:effect-observation:v1\0", &observation) == digest {
                return Ok(reason);
            }
        }
        Err(INVALID.into())
    }
}

/// A single retained playback terminal.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Transition {
    /// Head observed immediately before the attempt.
    pub prior_head: String,
    /// Published head, unchanged for an obstruction.
    pub head: String,
    /// One-based script position.
    pub entry: usize,
    /// Application event identity.
    pub attempt: String,
    /// Echo terminal identity.
    pub receipt: String,
}

impl Session {
    /// Submit physical input. Repeating the last committed key returns the same receipt.
    ///
    /// # Errors
    /// Refuses malformed or stale events, application obstructions, conflicts
    /// and unavailable storage. No uncommitted candidate is returned.
    pub fn key(
        &mut self,
        sequence: u64,
        basis: &str,
        key: &str,
        modifiers: u8,
        composing: bool,
    ) -> Result<Projection> {
        self.key_with(sequence, basis, key, modifiers, composing, |_| Ok(()))
    }

    pub(super) fn key_with(
        &mut self,
        sequence: u64,
        basis: &str,
        key: &str,
        modifiers: u8,
        composing: bool,
        mut observe: impl FnMut(&Projection) -> Result<()>,
    ) -> Result<Projection> {
        let first = self.step(sequence, basis, key, modifiers, composing)?;
        observe(&first)?;
        if first
            .script
            .as_ref()
            .is_some_and(|report| report.applied == 1 && report.obstructed.is_none())
        {
            let second = self.step(
                first.sequence.checked_add(1).ok_or(INVALID)?,
                &first.basis,
                key,
                modifiers,
                composing,
            )?;
            observe(&second)?;
            return Ok(second);
        }
        Ok(first)
    }

    pub(super) fn report(&self, view: &Snapshot, basis: &str) -> Result<Option<ScriptReport>> {
        if view.script.is_empty() {
            return Ok(None);
        }
        let entries = view.script.strip_prefix(b"a1").ok_or(INVALID)?;
        let mut recorded = Vec::new();
        let mut previous = 0;
        let (sources, remainder) = entries.as_chunks::<ENTRY>();
        let mut first = None;
        for source in sources {
            let (_, data) = source.split_first().ok_or(INVALID)?;
            let (attempt, _) = data.split_first_chunk::<32>().ok_or(INVALID)?;
            first.get_or_insert(*attempt);
            let terminal = self.realm.terminal(*attempt).ok_or(INVALID)?;
            if !recorded.is_empty() && terminal.order <= previous {
                return Err(INVALID.into());
            }
            previous = terminal.order;
            recorded.push(hex::encode(terminal.identity));
        }
        if !remainder.is_empty() {
            return Err(INVALID.into());
        }
        let mut transitions = Vec::new();
        if let Some((&status, bytes)) = view.progress.split_first() {
            let (start, head) = bytes.split_first_chunk::<32>().ok_or(INVALID)?;
            let edit = view.edit.as_ref().ok_or(INVALID)?;
            let after = if status == DONE {
                &edit.prior_head
            } else {
                &edit.head
            };
            transitions.push(self.transition(*start, 1, hex::encode(head), after.clone())?);
            if status == DONE {
                transitions.push(self.transition(
                    view.attempt,
                    2,
                    edit.prior_head.clone(),
                    edit.head.clone(),
                )?);
            }
        }
        let pending = view.progress.first() == Some(&FIRST);
        let attempt = Key {
            positions: None,
            sequence: view.sequence.checked_add(1).ok_or(INVALID)?,
            basis,
            key: PLAY,
            modifiers: 0,
            composing: false,
        }
        .identity(self.realm.fence().realm, self.release.id)?;
        let obstructed = if let Some(stop) = self.realm.terminal(attempt) {
            let reason = view.reason(attempt, stop.observation)?;
            if !pending {
                transitions.clear();
            }
            let step = self.transition(
                attempt,
                if pending { 2 } else { 1 },
                hex::encode(view.head),
                hex::encode(view.head),
            )?;
            Some(Obstruction { step, reason })
        } else {
            None
        };
        let posture = match (&obstructed, transitions.len(), recorded.len()) {
            (Some(_), _, _) => "obstructed",
            (_, 2, _) => "complete",
            (_, 1, _) => "in-progress",
            (_, _, 2) => "ready",
            _ => "recording",
        };
        Ok(Some(ScriptReport {
            posture,
            register: "a1".to_owned(),
            macro_id: hex::encode(first.ok_or(INVALID)?),
            recorded,
            applied: transitions.len(),
            transitions,
            obstructed,
            reading: hex::encode(view.head),
        }))
    }

    fn transition(
        &self,
        attempt: Hash,
        entry: usize,
        prior_head: String,
        head: String,
    ) -> Result<Transition> {
        let terminal = self.realm.terminal(attempt).ok_or(INVALID)?;
        Ok(Transition {
            prior_head,
            head,
            entry,
            attempt: hex::encode(attempt),
            receipt: hex::encode(terminal.identity),
        })
    }
}

impl ScriptReport {
    pub(super) fn contains(&self, attempt: Hash) -> bool {
        let id = hex::encode(attempt);
        self.transitions
            .iter()
            .chain(self.obstructed.iter().map(|stop| &stop.step))
            .any(|step| step.attempt == id)
    }
}
