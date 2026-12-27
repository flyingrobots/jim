//! Caller-held host evidence. Only navigation consults Jim anchor history.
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
        anchor,
    })
}
