//! Native UTF-8 publication and read-only comparison in a trusted realm.
use super::{
    publish, read, Checkpoint, Document, Hash, Result, MAX_RECORD, OUTPUT, STALE_BASIS, STORAGE,
};
use crate::jim::material::{Material, Role};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

const SCHEMA: u32 = 1;
const FORMAT: &str = "text/plain;charset=utf-8";
const PRODUCER: &str = "jedit-echo-host/native-leaf-v1";
const BAD: &str = "malformed-postcard";
const HISTORY: &str = "history-unavailable";
const NONCE_LENGTH: usize = 32;

/// An opaque single-use export captured at a verified head.
pub struct PendingPostcard {
    pub(super) saved: Checkpoint,
    pub(super) material: Material,
    pub(super) realm: Hash,
}

/// Full comparison of two bounded leaves. This verifies bytes, not authorship.
#[derive(Debug)]
pub struct Inspection {
    /// The export receipt at the historical basis.
    pub saved: Checkpoint,
    /// Host publication identity, independent of the content digest.
    pub occurrence: Hash,
    /// Original verified UTF-8 text.
    pub historical: String,
    /// Explicitly selected live projection.
    pub current_basis: String,
    /// First differing byte or the shorter length for a strict prefix.
    /// None means all bytes match.
    pub first_difference: Option<usize>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Card {
    schema: u32,
    format: String,
    producer: String,
    realm: Hash,
    occurrence: Hash,
    address: Hash,
    saved: Checkpoint,
}

impl Card {
    fn witness(&self, doc: &Document) -> PathBuf {
        doc.dir
            .join(format!("postcard-{}", hex::encode(self.occurrence)))
    }

    fn decode(bytes: &[u8]) -> Result<Self> {
        if bytes.len() > MAX_RECORD {
            return Err("oversized-postcard".into());
        }
        #[derive(Deserialize)]
        struct Version {
            schema: u32,
        }
        if serde_json::from_slice::<Version>(bytes)
            .map_err(|_| BAD)?
            .schema
            != SCHEMA
        {
            return Err("unsupported-postcard".into());
        }
        let card: Self = serde_json::from_slice(bytes).map_err(|_| BAD)?;
        if card.format != FORMAT || card.producer != PRODUCER {
            return Err("unsupported-postcard".into());
        }
        Ok(card)
    }

    fn write(&self, doc: &Document, path: &Path) -> Result<()> {
        let destination = doc.destination(path)?;
        let bytes = serde_json::to_vec(self).map_err(|_| BAD)?;
        if bytes.len() > MAX_RECORD {
            return Err(BAD.into());
        }
        publish(&self.witness(doc), &bytes, false).map_err(|_| STORAGE)?;
        publish(&destination, &bytes, false).map_err(|_| OUTPUT.into())
    }
}

impl Document {
    /// Publish frozen bytes, then independently report companion publication.
    ///
    /// # Errors
    /// Outer failure prevents postcard publication. Inner failure leaves the
    /// successful export intact. A sync error can leave a published file.
    pub fn publish_postcard(
        &mut self,
        pending: PendingPostcard,
        target: &Path,
        companion: &Path,
    ) -> Result<(Checkpoint, Result<()>)> {
        self.publish_snapshot(&pending, target)?;
        let nonce = tempfile::Builder::new()
            .rand_bytes(NONCE_LENGTH)
            .tempfile_in(&self.dir);
        let Ok(nonce) = nonce else {
            return Ok((pending.saved, Err(STORAGE.into())));
        };
        let card = Card {
            schema: SCHEMA,
            format: FORMAT.into(),
            producer: PRODUCER.into(),
            realm: pending.realm,
            address: pending.material.address,
            saved: pending.saved,
            occurrence: Sha256::digest(nonce.path().as_os_str().as_encoded_bytes()).into(),
        };
        let outcome = card.write(self, companion);
        Ok((card.saved, outcome))
    }

    /// Verify caller-supplied bytes against a private witness and retained leaf.
    /// No path comes from the postcard. Both leaves are compared in full.
    ///
    /// # Errors
    /// Refuses invalid cards, missing evidence, changed artifacts and stale selections.
    pub fn inspect_postcard(
        &self,
        bytes: &[u8],
        artifact: &[u8],
        current: &str,
    ) -> Result<Inspection> {
        let card = Card::decode(bytes)?;
        if card.realm != self.session.realm.fence().realm {
            return Err("workspace-unavailable".into());
        }
        if read(&card.witness(self), MAX_RECORD, HISTORY, BAD)? != bytes {
            return Err(BAD.into());
        }
        let mut origin = Hash::default();
        hex::decode_to_slice(&card.saved.head, &mut origin).map_err(|_| BAD)?;
        let material = Material {
            role: Role::PendingExport,
            origin,
            address: card.address,
        };
        let historical = self
            .session
            .recover_material(material)
            .map_err(|_| HISTORY)?;
        if historical.as_bytes() != artifact
            || hex::encode(Sha256::digest(artifact)) != card.saved.digest
        {
            return Err("artifact-changed".into());
        }
        let view = self.session.projection()?;
        if view.basis != current {
            return Err(STALE_BASIS.into());
        }
        let first_difference = historical
            .bytes()
            .zip(view.text.bytes())
            .position(|(a, b)| a != b)
            .or_else(|| {
                (historical.len() != view.text.len())
                    .then_some(historical.len().min(view.text.len()))
            });
        Ok(Inspection {
            saved: card.saved,
            occurrence: card.occurrence,
            historical,
            current_basis: view.basis,
            first_difference,
        })
    }
}
