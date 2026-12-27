//! Immutable direct-file material for settlement preparation.
//!
//! Keep each returned reference with its observation or intent. Acquiring
//! bytes does not grant permission to edit, write a file or accept a base.
use super::{hash, Hash, Session, MAX_LEAF_BYTES};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::PathBuf,
};
use tempfile::NamedTempFile;

const DOMAIN: &[u8] = b"jim:file-material:v1\0";
const PREFIX: &str = "jim-material-v1-";

/// Distinct retention promises, even for identical bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Role {
    /// Observed host bytes.
    Held = 1,
    /// A host version retained for future comparison.
    Base = 2,
    /// The exact local head before a proposed reload.
    Displaced = 3,
    /// The exact local head at export intent.
    PendingExport = 4,
}

/// Caller-held reference. Treat every field as unverified until recovery.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Material {
    /// Purpose of the acquisition.
    pub role: Role,
    /// Host observation identity or committed local head.
    pub origin: [u8; 32],
    /// Domain-separated identity of realm, role, origin and bytes.
    pub address: [u8; 32],
}

/// File operations can fail independently of the health of the rope.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum MaterialError {
    /// Acquisition failed or the object did not verify.
    #[error("material unavailable for {0:?}")]
    MaterialUnavailable(Role),
    /// Reconciliation requires this specific missing or invalid base.
    #[error("merge base unavailable")]
    MergeBaseUnavailable,
    /// The requested promise requires another kind of material.
    #[error("incorrect material role")]
    WrongRole,
    /// Caller requested a different local projection.
    #[error("stale local basis")]
    StaleBasis,
    /// The current committed projection could not be verified.
    #[error("invalid local evidence")]
    InvalidEvidence,
    /// File material must fit one imported leaf.
    #[error("material exceeds one leaf")]
    TooLarge,
}
use MaterialError::{MaterialUnavailable, WrongRole};
type Result<T> = std::result::Result<T, MaterialError>;

/// A reload may be proposed only after acquiring the displaced head.
#[derive(Debug)]
pub struct Reload {
    /// Verified held bytes for the proposed replacement.
    pub host: String,
    /// Recoverable local bytes to keep with the proposal.
    pub displaced: Material,
}

/// Complete three-way comparison at the supplied local basis.
#[derive(Debug)]
pub struct Comparison {
    /// Retained comparison text, possibly never a local head.
    pub base: String,
    /// Current committed projection.
    pub local: String,
    /// Held external observation.
    pub host: String,
}

impl Session {
    fn reference(&self, role: Role, origin: Hash, text: &str) -> Material {
        let realm = self.realm.fence().realm;
        let payload = [realm.as_slice(), &[role as u8], &origin, text.as_bytes()].concat();
        Material {
            role,
            origin,
            address: hash(DOMAIN, &payload),
        }
    }

    fn material_path(&self, reference: Material) -> PathBuf {
        self.material_dir
            .join(format!("{PREFIX}{}", hex::encode(reference.address)))
    }

    fn acquire(&self, role: Role, origin: Hash, text: &str) -> Result<Material> {
        if text.len() > MAX_LEAF_BYTES {
            return Err(MaterialError::TooLarge);
        }
        let reference = self.reference(role, origin, text);
        self.publish_material(reference, text.as_bytes())
            .map_err(|_| MaterialUnavailable(role))?;
        self.recover_material(reference)?;
        Ok(reference)
    }

    fn publish_material(&self, reference: Material, bytes: &[u8]) -> io::Result<()> {
        let mut scratch = NamedTempFile::new_in(&self.material_dir)?;
        #[cfg(test)]
        tests::interrupt("MAT-001");
        scratch.write_all(bytes)?;
        #[cfg(test)]
        tests::interrupt("MAT-002");
        scratch.as_file().sync_all()?;
        #[cfg(test)]
        tests::interrupt("MAT-003");
        match scratch.persist_noclobber(self.material_path(reference)) {
            Ok(_) => (),
            Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => (),
            Err(e) => return Err(e.error),
        }

        #[cfg(test)]
        tests::interrupt("MAT-004");
        File::open(&self.material_dir)?.sync_all()?;
        #[cfg(test)]
        tests::interrupt("MAT-005");
        Ok(())
    }

    /// Verify a retained reference in this realm, including after restart.
    ///
    /// # Errors
    /// Refuses missing, oversized, malformed and mismatched material.
    pub fn recover_material(&self, reference: Material) -> Result<String> {
        let missing = MaterialUnavailable(reference.role);
        let path = self.material_path(reference);
        let metadata = fs::symlink_metadata(&path).map_err(|_| missing)?;
        if !metadata.is_file() || metadata.len() > MAX_LEAF_BYTES as u64 {
            return Err(missing);
        }
        let mut text = String::new();
        File::open(path)
            .map_err(|_| missing)?
            .take((MAX_LEAF_BYTES as u64).saturating_add(1))
            .read_to_string(&mut text)
            .map_err(|_| missing)?;
        if text.len() > MAX_LEAF_BYTES
            || self.reference(reference.role, reference.origin, &text) != reference
        {
            return Err(missing);
        }
        Ok(text)
    }

    fn read_as(&self, required: Role, reference: Material) -> Result<String> {
        if reference.role != required {
            return Err(WrongRole);
        }
        self.recover_material(reference)
    }

    fn local_material(&self, basis: &str) -> Result<(Hash, String)> {
        let snapshot = self
            .snapshot()
            .map_err(|_| MaterialError::InvalidEvidence)?;
        let head = snapshot.head;
        let projection = self
            .project(snapshot)
            .map_err(|_| MaterialError::InvalidEvidence)?;
        if projection.basis != basis {
            return Err(MaterialError::StaleBasis);
        }
        Ok((head, projection.text))
    }

    /// Retain an adapter-supplied observation without rereading its path.
    ///
    /// # Errors
    /// Refuses oversized input or failed durable acquisition.
    pub fn hold(&self, observation: [u8; 32], text: &str) -> Result<Material> {
        self.acquire(Role::Held, observation, text)
    }

    /// Retain a held version before recording it as a comparison base.
    ///
    /// # Errors
    /// Refuses wrong roles, unreadable observations or failed acquisition.
    pub fn comparison_base(&self, held: Material) -> Result<Material> {
        let text = self.read_as(Role::Held, held)?;
        self.acquire(Role::Base, held.origin, &text)
    }

    /// Capture export bytes at the requested committed basis.
    ///
    /// # Errors
    /// Refuses stale or invalid state and failed acquisition.
    pub fn freeze_export(&self, basis: &str) -> Result<Material> {
        let (head, text) = self.local_material(basis)?;
        self.acquire(Role::PendingExport, head, &text)
    }

    /// Read the frozen bytes for a pending export, independent of later edits.
    ///
    /// # Errors
    /// Refuses any other role or an unavailable frozen version.
    pub fn export_bytes(&self, pending: Material) -> Result<Vec<u8>> {
        self.read_as(Role::PendingExport, pending)
            .map(String::into_bytes)
    }

    /// Prepare a replacement without publishing an edit.
    ///
    /// # Errors
    /// Refuses stale state, unavailable host bytes or failed local acquisition.
    pub fn prepare_reload(&self, basis: &str, held: Material) -> Result<Reload> {
        let (head, text) = self.local_material(basis)?;
        let host = self.read_as(Role::Held, held)?;
        let displaced = self.acquire(Role::Displaced, head, &text)?;
        Ok(Reload { host, displaced })
    }

    /// Supply all three inputs without publishing an edit or changing the base.
    ///
    /// # Errors
    /// Refuses stale state, incorrect roles or missing comparison material.
    pub fn prepare_reconcile(
        &self,
        basis: &str,
        base: Material,
        held: Material,
    ) -> Result<Comparison> {
        let (_, local) = self.local_material(basis)?;
        let base = self.read_as(Role::Base, base).map_err(|e| match e {
            MaterialUnavailable(_) => MaterialError::MergeBaseUnavailable,
            other => other,
        })?;
        let host = self.read_as(Role::Held, held)?;
        Ok(Comparison { base, local, host })
    }
}

#[cfg(test)]
mod tests;
