//! Native Save As boundary. The caller supplies a private, trusted realm directory.
//! File publication precedes the saved record. Neither effect rewrites the rope.
use super::{checkpoint, Hash, Projection, Result, Session, REALM_IMAGE, STALE_BASIS};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

mod postcard;
pub use postcard::{Inspection, PendingPostcard};

const ORIGIN: &str = "origin";
const SAVED: &str = "saved";
const INVALID: &str = "invalid-export-record";
const MISSING: &str = "missing-export-record";
const IMPORT: &str = "missing-import";
const STORAGE: &str = "document-storage";
const OUTPUT: &str = "export-failed";
const UNAVAILABLE: &str = "ExportGuaranteeUnavailable";
const MAX_RECORD: usize = 4096;

/// A host witness for a successful export, separate from the editor's decision.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Checkpoint {
    /// Canonical rope head at publication.
    pub head: String,
    /// Verified projection identity.
    pub basis: String,
    /// Content address returned by the admitted checkpoint law.
    pub checkpoint_id: String,
    /// SHA-256 of the exact exported bytes.
    pub digest: String,
    terminal: Option<(Hash, Hash)>,
}

/// A single leased editor with independently retained import material.
pub struct Document {
    dir: PathBuf,
    session: Session,
}

fn read(path: &Path, limit: usize, missing: &str, invalid: &str) -> Result<Vec<u8>> {
    let file = File::open(path).map_err(|_| missing)?;
    let mut bytes = Vec::new();
    file.take(u64::try_from(limit.saturating_add(1)).map_err(|_| invalid)?)
        .read_to_end(&mut bytes)
        .map_err(|_| invalid)?;
    if bytes.len() > limit {
        return Err(invalid.into());
    }
    Ok(bytes)
}

fn publish(path: &Path, bytes: &[u8], replace: bool) -> std::io::Result<()> {
    let parent = path.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
    let mut temp = NamedTempFile::new_in(parent)?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    if replace {
        temp.persist(path)?;
    } else {
        temp.persist_noclobber(path)?;
    }
    File::open(parent)?.sync_all()
}

fn record(realm: Hash, value: Option<&Checkpoint>) -> Result<Vec<u8>> {
    let mut bytes = serde_json::to_vec(&(realm, value)).map_err(|_| INVALID)?;
    bytes.extend(Sha256::digest(&bytes));
    Ok(bytes)
}

fn exclusive(
    path: &Path,
    bytes: &[u8],
    create: impl FnOnce(&Path, &[u8]) -> std::io::Result<()>,
) -> Result<()> {
    use std::io::ErrorKind;
    create(path, bytes).map_err(|error| match error.kind() {
        ErrorKind::AlreadyExists | ErrorKind::Unsupported => UNAVAILABLE,
        _ => OUTPUT,
    })?;
    if read(path, bytes.len(), OUTPUT, OUTPUT)? != bytes {
        return Err(OUTPUT.into());
    }
    Ok(())
}

impl Document {
    /// Initialize a fresh realm. Existing directories are never repurposed.
    ///
    /// # Errors
    /// Refuses oversized seeds, occupied directories and failed initialization.
    pub fn create(dir: &Path, initial_text: &str) -> Result<Self> {
        if crate::rope::split_import(initial_text).is_none() {
            return Err("file-too-large".into());
        }
        fs::create_dir(dir).map_err(|_| STORAGE)?;
        let dir = dir.canonicalize().map_err(|_| STORAGE)?;
        publish(&dir.join(ORIGIN), initial_text.as_bytes(), false).map_err(|_| STORAGE)?;
        let session = Session::open(&dir, initial_text)?;
        publish(
            &dir.join(SAVED),
            &record(session.realm.fence().realm, None)?,
            false,
        )
        .map_err(|_| STORAGE)?;
        File::open(dir.parent().ok_or(STORAGE)?)
            .and_then(|parent| parent.sync_all())
            .map_err(|_| STORAGE)?;
        Ok(Self { dir, session })
    }

    /// Recover only from original material and the durable realm.
    ///
    /// # Errors
    /// Missing or damaged import, WAL or export evidence refuses recovery.
    pub fn reopen(dir: &Path) -> Result<Self> {
        let dir = dir.canonicalize().map_err(|_| STORAGE)?;
        let bytes = read(
            &dir.join(ORIGIN),
            crate::rope::MAX_IMPORT_BYTES,
            IMPORT,
            "invalid-import",
        )?;
        let seed = std::str::from_utf8(&bytes).map_err(|_| "invalid-import")?;
        if !dir.join(REALM_IMAGE).is_file() {
            return Err("missing-realm".into());
        }
        let session = Session::open(&dir, seed)?;
        let doc = Self { dir, session };
        doc.checkpoint()?;
        Ok(doc)
    }

    /// Inspect the live editor without granting replacement of its realm.
    pub fn session(&self) -> &Session {
        &self.session
    }

    /// Submit an editor event through normal fenced admission.
    ///
    /// # Errors
    /// Returns the session's admission or storage error.
    pub fn key(
        &mut self,
        sequence: u64,
        basis: &str,
        key: &str,
        modifiers: u8,
        composing: bool,
    ) -> Result<Projection> {
        self.session.key(sequence, basis, key, modifiers, composing)
    }

    /// Read the latest successful export, including after later edits.
    ///
    /// # Errors
    /// Refuses missing, corrupt or foreign receipts.
    pub fn checkpoint(&self) -> Result<Option<Checkpoint>> {
        let bytes = read(&self.dir.join(SAVED), MAX_RECORD, MISSING, INVALID)?;
        let (body, checksum) = bytes
            .split_at_checked(bytes.len().checked_sub(32).ok_or(INVALID)?)
            .ok_or(INVALID)?;
        if Sha256::digest(body)[..] != *checksum {
            return Err(INVALID.into());
        }
        let (realm, saved): (Hash, Option<Checkpoint>) =
            serde_json::from_slice(body).map_err(|_| INVALID)?;
        if realm != self.session.realm.fence().realm {
            return Err(INVALID.into());
        }
        if let Some(value) = &saved {
            if let Some((attempt, receipt)) = value.terminal {
                let terminal = self.session.realm.terminal(attempt).ok_or(INVALID)?;
                if receipt != terminal.identity {
                    return Err(INVALID.into());
                }
            }
        }
        Ok(saved)
    }

    /// Publish a new file outside the realm, then durably replace the save witness.
    /// A failed record write can leave a file. Recovery never retries publication.
    ///
    /// # Errors
    /// Returns `ExportGuaranteeUnavailable` for occupied names or unsupported
    /// exclusive creation. Refuses stale bases, failed admission, I/O errors
    /// and changed bytes at read-back. Later changes remain possible.
    pub fn export(&mut self, basis: &str, target: &Path) -> Result<Checkpoint> {
        let pending = self.prepare_postcard(basis)?;
        self.publish_snapshot(&pending, target)?;
        Ok(pending.saved)
    }

    /// Freeze one admitted leaf and its evidence before resuming edits.
    ///
    /// # Errors
    /// Refuses stale bases, invalid evidence and unavailable material.
    pub fn prepare_postcard(&self, basis: &str) -> Result<PendingPostcard> {
        let view = self.session.projection()?;
        if basis != view.basis {
            return Err(STALE_BASIS.into());
        }
        self.checkpoint()?;
        let pending = self.session.freeze_export(basis).map_err(|_| STORAGE)?;
        let frozen = self.session.export_bytes(pending).map_err(|_| STORAGE)?;
        if frozen != view.text.as_bytes() {
            return Err(INVALID.into());
        }
        let state = self.session.snapshot()?;
        let terminal = self
            .session
            .realm
            .terminal(state.attempt)
            .map(|t| (state.attempt, t.identity));
        let saved = Checkpoint {
            head: hex::encode(state.head),
            basis: view.basis,
            checkpoint_id: checkpoint::declare(&self.session)?,
            digest: hex::encode(Sha256::digest(view.text.as_bytes())),
            terminal,
        };
        Ok(PendingPostcard {
            saved,
            material: pending,
            realm: self.session.realm.fence().realm,
        })
    }

    fn destination(&self, target: &Path) -> Result<PathBuf> {
        let name = target.file_name().ok_or(OUTPUT)?;
        if !target
            .as_os_str()
            .as_encoded_bytes()
            .ends_with(name.as_encoded_bytes())
        {
            return Err(OUTPUT.into());
        }
        let absolute = std::path::absolute(target).map_err(|_| OUTPUT)?;
        let parent = absolute
            .parent()
            .ok_or(OUTPUT)?
            .canonicalize()
            .map_err(|_| OUTPUT)?;
        if parent.starts_with(&self.dir) {
            return Err(OUTPUT.into());
        }
        Ok(parent.join(name))
    }

    fn publish_snapshot(&self, pending: &PendingPostcard, target: &Path) -> Result<()> {
        if pending.realm != self.session.realm.fence().realm {
            return Err(INVALID.into());
        }
        self.checkpoint()?;
        let destination = self.destination(target)?;
        let frozen = self
            .session
            .export_bytes(pending.material)
            .map_err(|_| STORAGE)?;
        let bytes = record(pending.realm, Some(&pending.saved))?;
        exclusive(&destination, &frozen, |path, bytes| {
            publish(path, bytes, false)
        })?;
        publish(&self.dir.join(SAVED), &bytes, true).map_err(|_| STORAGE.into())
    }
}

#[cfg(test)]
mod exclusive_tests {
    use super::*;

    #[test]
    fn unsupported_publication_never_falls_back_to_replacement() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("copy");
        let failure = exclusive(&path, b"L", |_, _| {
            Err(std::io::ErrorKind::Unsupported.into())
        });
        assert_eq!(failure.unwrap_err(), "ExportGuaranteeUnavailable");
        assert!(!path.try_exists().unwrap());
    }

    #[test]
    fn changed_destination_cannot_confirm_a_save() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("copy");
        let result = exclusive(&path, b"L", |destination, bytes| {
            publish(destination, bytes, false)?;
            fs::write(destination, b"X")
        });
        assert_eq!(result.unwrap_err(), "export-failed");
        assert_eq!(fs::read(path).unwrap(), b"X");
    }

    #[test]
    fn matching_read_back_alone_can_hide_a_lost_update() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("copy");
        fs::write(&path, b"B").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"B");
        fs::write(&path, b"X").unwrap();
        publish(&path, b"L", true).unwrap();
        assert_eq!(fs::read(path).unwrap(), b"L");
    }
}
