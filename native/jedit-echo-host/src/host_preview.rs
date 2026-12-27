//! Read-only host preflight and single-use admission, independent of text settlement.
use std::{
    fs, io,
    path::{Component, Path, PathBuf},
    time::SystemTime,
};

/// Two-path operations take source first and the exact destination second.
/// Destinations must be vacant. Rename stays in the same directory.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Operation {
    Rename(PathBuf, PathBuf),
    Move(PathBuf, PathBuf),
    Delete(PathBuf),
    Mkdir(PathBuf),
    Copy(PathBuf, PathBuf),
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    Confirm,
    Decline,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Obstruction {
    InvalidPath,
    MissingSource,
    NotRegularFile,
    SourceChanged,
    Collision,
    InvalidParent,
    Inspection(io::ErrorKind),
    Host(io::ErrorKind),
}

/// Applied retains the host's opaque evidence when supplied.
#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Ready,
    Declined,
    Blocked(Obstruction),
    Applied(Option<Vec<u8>>),
}

#[derive(PartialEq, Eq)]
struct Stamp {
    length: u64,
    modified: SystemTime,
    #[cfg(unix)]
    identity: (u64, u64),
}

/// A row owns its immutable proposal and the observation used for rechecking it.
pub struct Row {
    operation: Operation,
    observed: Option<Stamp>,
    outcome: Outcome,
}

/// Inspect each proposal independently against current disk state in input order.
/// This neither reserves destinations nor simulates earlier proposals.
#[must_use]
pub fn preview(operations: impl IntoIterator<Item = Operation>) -> Vec<Row> {
    operations
        .into_iter()
        .map(|operation| {
            let (observed, outcome) = match inspect(&operation) {
                Ok(stamp) => (stamp, Outcome::Ready),
                Err(reason) => (None, Outcome::Blocked(reason)),
            };
            Row {
                operation,
                observed,
                outcome,
            }
        })
        .collect()
}

impl Row {
    pub fn operation(&self) -> &Operation {
        &self.operation
    }
    pub fn outcome(&self) -> &Outcome {
        &self.outcome
    }

    /// Submit at most once. Inspect the resulting outcome for refusal or evidence.
    /// The trusted host must authorize paths and enforce source identity and
    /// no replacement at effect time. Metadata checks cannot close races.
    pub fn decide(
        &mut self,
        decision: Decision,
        host: impl FnOnce(&Operation) -> io::Result<Option<Vec<u8>>>,
    ) {
        if self.outcome != Outcome::Ready {
            return;
        }
        self.outcome = Outcome::Declined;
        if decision == Decision::Decline {
            return;
        }
        self.outcome = match inspect(&self.operation) {
            Err(reason) => Outcome::Blocked(reason),
            Ok(current) if current != self.observed => Outcome::Blocked(Obstruction::SourceChanged),
            Ok(_) => match host(&self.operation) {
                Ok(receipt) => Outcome::Applied(receipt),
                Err(error) => Outcome::Blocked(Obstruction::Host(error.kind())),
            },
        };
    }
}

fn inspect(operation: &Operation) -> Result<Option<Stamp>, Obstruction> {
    use Operation::*;
    let (source, destination) = match operation {
        Rename(from, to) if from.parent() != to.parent() => return Err(Obstruction::InvalidPath),
        Rename(from, to) | Move(from, to) | Copy(from, to) => (Some(from), Some(to)),
        Delete(from) => (Some(from), None),
        Mkdir(to) => (None, Some(to)),
    };
    let stamp = source.map(|path| inspect_source(path)).transpose()?;
    if let Some(path) = destination {
        inspect_target(path)?;
    }
    Ok(stamp)
}

fn validate(path: &Path) -> Result<(), Obstruction> {
    if !path.is_absolute()
        || path.file_name().is_none()
        || path.components().any(|part| part == Component::ParentDir)
        || path.iter().collect::<PathBuf>().as_os_str() != path.as_os_str()
    {
        return Err(Obstruction::InvalidPath);
    }
    Ok(())
}

fn inspection(error: io::Error) -> Obstruction {
    Obstruction::Inspection(error.kind())
}

fn inspect_source(path: &Path) -> Result<Stamp, Obstruction> {
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    validate(path)?;
    let meta = fs::symlink_metadata(path).map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => Obstruction::MissingSource,
        _ => inspection(error),
    })?;
    if !meta.is_file() {
        return Err(Obstruction::NotRegularFile);
    }
    Ok(Stamp {
        length: meta.len(),
        modified: meta.modified().map_err(inspection)?,
        #[cfg(unix)]
        identity: (meta.dev(), meta.ino()),
    })
}

fn inspect_target(path: &Path) -> Result<(), Obstruction> {
    validate(path)?;
    let parent = path.parent().ok_or(Obstruction::InvalidParent)?;
    match fs::metadata(parent) {
        Ok(meta) if meta.is_dir() => (),
        Ok(_) => return Err(Obstruction::InvalidParent),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Err(Obstruction::InvalidParent)
        }
        Err(error) => return Err(inspection(error)),
    }
    match fs::symlink_metadata(path) {
        Ok(_) => Err(Obstruction::Collision),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(inspection(error)),
    }
}
