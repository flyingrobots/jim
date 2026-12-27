//! Caller-held host evidence and reading-bound correction proposals.
use super::{
    anchors::{Anchor, AnchorError, Consumer, Location, Placement},
    Projection, Session,
};
use std::{io, process::ExitStatus};

mod host;
pub use host::HostCheck;

/// Host completion is independent of the number of parsed reports.
#[derive(Debug)]
pub enum Outcome {
    /// Includes nonzero exit and platform termination facts.
    Exited(ExitStatus),
    /// No complete command result was obtained.
    Obstructed(io::ErrorKind),
}

/// Origin of a report. No ordering between pipes is implied.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Stream {
    /// Standard output.
    Stdout,
    /// Standard error.
    Stderr,
}

/// One complete stream, including unparsed bytes.
pub struct Chunk {
    /// Unmodified output.
    pub bytes: Vec<u8>,
    /// BLAKE3 of the exact bytes.
    pub hash: blake3::Hash,
}

impl From<Vec<u8>> for Chunk {
    fn from(bytes: Vec<u8>) -> Self {
        Self {
            hash: blake3::hash(&bytes),
            bytes,
        }
    }
}

/// A selectable row in the diagnostic buffer.
pub struct Diagnostic {
    /// Pipe that emitted this row.
    pub stream: Stream,
    /// Text after the location prefix.
    pub message: String,
    /// Source interval captured on the input basis.
    pub anchor: Anchor,
    basis: String,
    anchor_id: [u8; 32],
}

impl Diagnostic {
    /// Resolve the current selection, refusing a lost or foreign target.
    pub fn jump(&self, session: &Session) -> Result<Placement, AnchorError> {
        session.resolve_anchor(&self.anchor)
    }
}

/// Host observation, never an Echo execution receipt.
pub struct Transcript {
    /// Requested checker, arguments, directory and logical source name.
    pub command: HostCheck,
    /// BLAKE3 of the empty environment supplied to the process.
    pub environment: blake3::Hash,
    /// Original reading identity.
    pub basis: String,
    /// BLAKE3 of the exact input artifact.
    pub source_hash: blake3::Hash,
    /// Command result or obstruction.
    pub outcome: Outcome,
    /// Captured standard output.
    pub stdout: Chunk,
    /// Captured standard error.
    pub stderr: Chunk,
    /// Selectable reports in pipe order, stdout before stderr.
    pub diagnostics: Vec<Diagnostic>,
}

fn bind(
    session: &Session,
    view: &Projection,
    stream: Stream,
    location: Location,
    message: &str,
) -> Result<Diagnostic, AnchorError> {
    let anchor = session.anchor(&view.basis, Consumer::Diagnostic, location)?;
    Ok(Diagnostic {
        stream,
        message: message.to_owned(),
        basis: view.basis.clone(),
        anchor_id: anchor.id(),
        anchor,
    })
}

/// A proposed text copy. This grants no authority to edit the live buffer.
#[derive(Debug)]
pub struct Quickfix {
    basis: String,
    text: String,
}

impl Quickfix {
    /// Reading required for application.
    pub fn basis(&self) -> &str {
        &self.basis
    }

    /// Proposed complete buffer for review.
    pub fn text(&self) -> &str {
        &self.text
    }

    /// Return the reviewed copy without publishing an editor event.
    ///
    /// # Errors
    /// Refuses stale or unverifiable readings.
    pub fn apply(self, session: &Session) -> Result<String, AnchorError> {
        reading(session, &self.basis)?;
        Ok(self.text)
    }
}

fn reading(session: &Session, basis: &str) -> Result<Projection, AnchorError> {
    let view = session
        .projection()
        .map_err(|_| AnchorError::InvalidEvidence)?;
    if view.basis != basis {
        return Err(AnchorError::StaleBasis);
    }
    Ok(view)
}

impl Diagnostic {
    /// Preview a replacement of the reported scalar on its original reading.
    ///
    /// # Errors
    /// Refuses stale readings, substituted anchors and invalid intervals.
    pub fn preview(&self, session: &Session, replacement: &str) -> Result<Quickfix, AnchorError> {
        let mut view = reading(session, &self.basis)?;
        if self.anchor.id() != self.anchor_id {
            return Err(AnchorError::InvalidRecord);
        }
        let Location::Interval(start, end) = self.jump(session)?.location else {
            return Err(AnchorError::InvalidLocation);
        };
        let offset = |n| usize::try_from(n).map_err(|_| AnchorError::InvalidLocation);
        let range = offset(start)?..offset(end)?;
        view.text
            .get(range.clone())
            .ok_or(AnchorError::InvalidLocation)?;
        view.text.replace_range(range, replacement);
        Ok(Quickfix {
            basis: view.basis,
            text: view.text,
        })
    }
}
