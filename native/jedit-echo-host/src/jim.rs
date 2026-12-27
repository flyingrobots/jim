//! Direct-file event admission, fenced publication and verified projections.
#![deny(clippy::arithmetic_side_effects)]
/// Persistent editor positions resolved from a verified observation.
pub mod anchors;
mod checkpoint;
pub mod diagnostics;
pub mod document;
pub mod material;
mod observer;
mod range;
pub mod registers;
pub use range::Range;
mod release;
mod scripts;
mod state;
pub mod trace;
mod window;
pub use scripts::{ScriptReport, Transition};

use crate::{
    effect_wire::{b, hash, map, t},
    rope::MAX_LEAF_BYTES,
};
use echo_edict_canonical::{
    decode_canonical_cbor_v1, encode_canonical_cbor_v1, CanonicalValueV1 as V,
};
use serde::Serialize;
use std::{fs, path::Path};
use warp_core::{
    fenced_realm::{Candidate, Decision, Realm},
    make_head_id, NodeId, WorldlineId, WriterHeadKey,
};

type Hash = [u8; 32];
type Result<T> = std::result::Result<T, String>;
const INVALID: &str = "invalid-evidence";
const REALM_IMAGE: &str = "realm.wal";
const STORAGE: &str = "realm-unavailable";
const STALE_BASIS: &str = "stale-basis";
const BASIS_HEAD: &str = "basisHeadId";
const RESOLUTION: &str = "resolution-failed";
const KEY_BYTES: usize = 32;
const MODIFIER_MASK: u8 = 0b1111;

/// An authenticated, disposable view at one committed Jim basis.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Projection {
    /// Entire bounded UTF-8 buffer.
    pub text: String,
    /// Byte offset in the active buffer.
    pub cursor: u8,
    /// Editor mode decoded from Jim state.
    pub mode: String,
    /// Most recently removed byte, empty at import or without single-span evidence.
    pub register: String,
    /// Pending action decoded from Jim state.
    pub pending: String,
    /// Required parent for the next key.
    pub basis: String,
    /// Last committed application input number.
    pub sequence: u64,
    /// Authenticated cursor-only settlement with no text edit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub motion: Option<Motion>,
    /// Present only for a text edit.
    pub evidence: Option<Evidence>,
    /// Retained script and verified playback prefix.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub script: Option<ScriptReport>,
}

/// Second replacement in the same prior and resulting heads.
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
pub struct Interval {
    /// Inclusive byte offset.
    pub start: u16,
    /// Exclusive byte offset.
    pub end: u16,
}

/// One edit recovered from the same state atom as the register and reading.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Edit {
    /// Original TextWindow head.
    pub prior_head: String,
    /// Resulting committed head.
    pub head: String,
    /// Shared byte offset in both heads.
    pub start: u16,
    /// Exclusive end in the original head.
    pub prior_end: u16,
    /// Exclusive end in the resulting head.
    pub result_end: u16,
    /// Only present for a pair of width-preserving replacements.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub second: Option<Interval>,
}

/// Terminal that established the last explicit change.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct RepeatSource {
    /// Original attempt in this realm.
    pub attempt: String,
    /// Original Echo terminal identity.
    pub receipt: String,
    /// Head read by the original command.
    pub head: String,
}

/// Echo proof of a cursor step on an unchanged reading.
#[derive(Debug, Serialize, PartialEq, Eq)]
pub struct Motion {
    /// Canonical event identity under this realm.
    pub attempt: String,
    /// Echo's exact sequence admission policy.
    pub release: String,
    /// Committed prior TextWindow buffer, head and support identity.
    pub reading: String,
    /// Digest of the canonical Jim observation.
    pub observation: String,
    /// Echo terminal identity including the committed Tick evidence.
    pub receipt: String,
    /// Durable serialization position, including conflict records.
    pub order: u64,
}

/// Echo terminal and reading evidence, all identities in lowercase hex.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct Evidence {
    /// Present only when repeating an earlier admitted change.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repeat: Option<RepeatSource>,
    /// Byte range and heads bound by the committed observation.
    pub edit: Edit,
    /// Canonical event identity under this realm.
    pub attempt: String,
    /// Echo's exact sequence admission policy.
    pub release: String,
    /// Committed prior TextWindow buffer, head and support identity.
    pub reading: String,
    /// Digest of the canonical Jim observation.
    pub observation: String,
    /// Echo terminal identity including the committed Tick evidence.
    pub receipt: String,
    /// Durable serialization position, including conflict records.
    pub order: u64,
}

/// Exclusive writer for one imported file.
pub struct Session {
    realm: Realm,
    release: release::Release,
    head: WriterHeadKey,
    buffer: NodeId,
    material_dir: std::path::PathBuf,
}

fn encode(value: &V) -> Result<Vec<u8>> {
    encode_canonical_cbor_v1(value).map_err(|_| INVALID.into())
}

// Echo reanchors the losing event without altering its original text basis.
// Conflict.expected itself identifies the whole evaluation parent.
fn stale_observation(input: &[u8], outcome: Hash, current: Hash) -> Result<Hash> {
    let V::Map(fields) = decode_canonical_cbor_v1(input).map_err(|_| RESOLUTION)? else {
        return Err(RESOLUTION.into());
    };
    let name = t(BASIS_HEAD);
    let expected = fields
        .into_iter()
        .find_map(|(key, value)| (key == name).then_some(value));
    let Some(V::Bytes(expected)) = expected else {
        return Err(RESOLUTION.into());
    };
    let expected: Hash = expected.try_into().map_err(|_| RESOLUTION)?;
    let record = map(vec![
        ("outcome", b(outcome)),
        ("expected", b(expected)),
        ("current", b(current)),
        ("disposition", b(STALE_BASIS)),
    ]);
    Ok(hash(b"echo:effect-observation:v1\0", &encode(&record)?))
}

struct Key<'a> {
    sequence: u64,
    basis: &'a str,
    key: &'a str,
    modifiers: u8,
    composing: bool,
}

impl Key<'_> {
    fn fields(&self) -> Vec<(&'static str, V)> {
        vec![
            ("sequence", V::Integer(self.sequence.into())),
            ("key", b(self.key)),
            ("modifiers", V::Integer(self.modifiers.into())),
            ("composing", V::Bool(self.composing)),
            ("source", b("terminal")),
            ("principal", b("local")),
        ]
    }

    fn identity(&self, realm: Hash, release: Hash) -> Result<Hash> {
        if !(1..=KEY_BYTES).contains(&self.key.len())
            || self.modifiers > MODIFIER_MASK
            || self.sequence == 0
            || self.basis.len() != 64
            || !self
                .basis
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
        {
            return Err("invalid-key".into());
        }
        let mut fields = self.fields();
        fields.extend([
            ("basis", b(self.basis)),
            ("realm", b(realm)),
            ("release", b(release)),
        ]);
        Ok(hash(b"jim:terminal-attempt:v1\0", &encode(&map(fields))?))
    }
}

impl Session {
    /// Create or replay an exclusive realm in a trusted, per-file directory.
    ///
    /// # Errors
    /// Refuses oversized input, incompatible genesis, unavailable storage,
    /// conflicting ownership, invalid packages and incomplete recovery.
    pub fn open(dir: &Path, initial_text: &str) -> Result<Self> {
        if crate::rope::split_import(initial_text).is_none() {
            return Err("file-too-large".into());
        }
        fs::create_dir_all(dir).map_err(|_| STORAGE)?;
        let path = dir.canonicalize().map_err(|_| STORAGE)?;
        let id = hash(b"jim:file-realm:v1\0", path.as_os_str().as_encoded_bytes());
        let head = WriterHeadKey {
            worldline_id: WorldlineId::from_bytes(id),
            head_id: make_head_id("jim.terminal"),
        };
        let (state, buffer) = state::genesis(id, initial_text)?;
        let (genesis, release) = release::admit(id, head, state)?;
        // An interrupted first write may leave a lease and scratch image.
        // Echo checks the durable initialization mark under the lease, so a
        // missing image after successful initialization still refuses create.
        let realm = if path.join(REALM_IMAGE).try_exists().map_err(|_| STORAGE)? {
            Realm::recover(&path, genesis)
        } else {
            Realm::create(&path, genesis)
        }
        .map_err(|_| STORAGE)?;
        let mut session = Self {
            realm,
            release,
            head,
            buffer,
            material_dir: path,
        };
        session.resolve_pending()?;
        session.projection()?;
        Ok(session)
    }

    fn snapshot(&self) -> Result<state::Snapshot> {
        state::snapshot(self.window_graph()?, self.buffer)
    }

    /// Reconstruct and authenticate the committed observation, including after replay.
    ///
    /// # Errors
    /// Refuses missing or mismatched state, graph or terminal evidence.
    pub fn projection(&self) -> Result<Projection> {
        self.project(self.snapshot()?)
    }

    fn repeat_source(&self, view: &state::Snapshot, order: u64) -> Result<Option<RepeatSource>> {
        let (_, record) = view.retained.split_first().ok_or(INVALID)?;
        let (source, rest) = record.split_first_chunk::<32>().ok_or(INVALID)?;
        let (head, provenance) = rest.split_first_chunk::<32>().ok_or(INVALID)?;
        let [_key, _modifiers] = provenance else {
            return Err(INVALID.into());
        };
        let edit = view.edit.as_ref().ok_or(INVALID)?;
        if edit.second.is_some()
            && (source != &view.attempt || hex::encode(head) != edit.prior_head)
        {
            return Err(INVALID.into());
        }
        if source == &view.attempt {
            return Ok(None);
        }
        let terminal = self.realm.terminal(*source).ok_or(INVALID)?;
        if terminal.order >= order {
            return Err(INVALID.into());
        }
        Ok(Some(RepeatSource {
            attempt: hex::encode(source),
            receipt: hex::encode(terminal.identity),
            head: hex::encode(head),
        }))
    }

    fn project(&self, view: state::Snapshot) -> Result<Projection> {
        let (evidence, motion) = if view.sequence == 0 {
            (None, None)
        } else {
            let terminal = self.realm.terminal(view.attempt).ok_or(INVALID)?;
            if terminal.observation != view.observation {
                return Err(INVALID.into());
            }
            if view.edit.is_none() {
                (
                    None,
                    Some(Motion {
                        attempt: hex::encode(view.attempt),
                        release: hex::encode(self.release.id),
                        reading: hex::encode(view.reading),
                        observation: hex::encode(view.observation),
                        receipt: hex::encode(terminal.identity),
                        order: terminal.order,
                    }),
                )
            } else {
                (
                    Some(Evidence {
                        repeat: self.repeat_source(&view, terminal.order)?,
                        edit: view.edit.clone().ok_or(INVALID)?,
                        attempt: hex::encode(view.attempt),
                        release: hex::encode(self.release.id),
                        reading: hex::encode(view.reading),
                        observation: hex::encode(view.observation),
                        receipt: hex::encode(terminal.identity),
                        order: terminal.order,
                    }),
                    None,
                )
            }
        };
        let basis = hash(
            b"jim:projection:v1\0",
            &[self.realm.fence().realm, self.release.id, view.observation].concat(),
        );
        Ok(Projection {
            script: self.report(&view, &hex::encode(basis))?,
            text: view.text,
            cursor: view.cursor,
            mode: view.mode,
            pending: view.pending,
            register: view.register,
            basis: hex::encode(basis),
            sequence: view.sequence,
            evidence,
            motion,
        })
    }

    fn step(
        &mut self,
        sequence: u64,
        basis: &str,
        key: &str,
        modifiers: u8,
        composing: bool,
    ) -> Result<Projection> {
        let event = Key {
            sequence,
            basis,
            key,
            modifiers,
            composing,
        };
        let attempt = event.identity(self.realm.fence().realm, self.release.id)?;
        let current = self.projection()?;
        if current
            .motion
            .as_ref()
            .is_some_and(|m| m.attempt == hex::encode(attempt))
            || current
                .evidence
                .as_ref()
                .is_some_and(|e| e.attempt == hex::encode(attempt))
        {
            return Ok(current);
        }
        if current
            .script
            .as_ref()
            .is_some_and(|report| report.contains(attempt))
        {
            return Ok(current);
        }
        if current.basis != basis || current.sequence.checked_add(1) != Some(sequence) {
            return Err(STALE_BASIS.into());
        }
        let candidate = self.prepare(&event, attempt)?;
        match self.realm.settle(candidate).map_err(|_| STORAGE)? {
            Decision::Terminal(terminal) if terminal.attempt == self.snapshot()?.attempt => {
                self.projection()
            }
            Decision::Terminal(terminal) if terminal.attempt == attempt => {
                let view = self.projection()?;
                if view
                    .script
                    .as_ref()
                    .is_some_and(|report| report.contains(attempt))
                {
                    Ok(view)
                } else {
                    Err(INVALID.into())
                }
            }
            Decision::Terminal(_) => Err(INVALID.into()),
            Decision::Pending(_) => {
                self.resolve_pending()?;
                Err(STALE_BASIS.into())
            }
        }
    }

    fn prepare(&self, key: &Key<'_>, attempt: Hash) -> Result<Candidate> {
        let view = self.snapshot()?;
        let fence = self.realm.fence();
        let mut fields = key.fields();
        fields.extend([
            ("anchor", b(fence.anchor(attempt))),
            ("release", b(self.release.id)),
            ("attempt", b(attempt)),
            ("warpId", b(fence.realm)),
            ("bufferId", b(self.buffer.0)),
            (BASIS_HEAD, b(view.head)),
            ("supportId", b(view.support)),
            ("stateId", b(state::state_id().0)),
            ("retained", b(view.retained)),
            ("script", b(view.script)),
            ("progress", b(view.progress)),
        ]);
        let input = encode(&map(fields))?;
        let invocation = self
            .release
            .request
            .invocation(self.realm.host(), self.head, &input)
            .map_err(|_| INVALID)?;
        self.realm.prepare(fence, attempt, invocation).map_err(|e| {
            match e {
                warp_core::fenced_realm::Error::Refused => "key-obstructed",
                warp_core::fenced_realm::Error::Unavailable => "attempt-unavailable",
                _ => STORAGE,
            }
            .into()
        })
    }

    fn resolve_pending(&mut self) -> Result<()> {
        let pending: Vec<_> = self.realm.pending().copied().collect();
        for conflict in pending {
            let input = self
                .realm
                .resolver_input(conflict.outcome)
                .map_err(|_| RESOLUTION)?;
            let current = self.snapshot()?.head;
            let observation = stale_observation(&input, conflict.outcome, current)?;
            let bytes = self
                .release
                .resolver
                .invocation(self.realm.host(), self.head, &input)
                .map_err(|_| RESOLUTION)?;
            let terminal = self
                .realm
                .resolve(self.realm.fence(), conflict.outcome, bytes)
                .map_err(|_| RESOLUTION)?;
            if terminal.attempt != conflict.attempt
                || terminal.observation != observation
                || self.snapshot()?.head != current
            {
                return Err(RESOLUTION.into());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
