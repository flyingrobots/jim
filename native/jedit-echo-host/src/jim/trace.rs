//! Inspect host checks alongside their original Jim input.
use super::{
    anchors::AnchorError,
    diagnostics::{HostCheck, Transcript},
    Projection, Session,
};

/// Strongest operation supported by a recording.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ReplayLevel {
    /// Read captured facts and navigate their source anchors.
    Inspection,
    /// Repeat execution with all nondeterministic inputs controlled.
    DeterministicRerun,
    /// Substitute recorded adapter interactions during execution.
    AdapterReplay,
    /// Restore execution states under runtime control.
    RuntimeTimeTravel,
}

/// A host observation paired with the exact projection used for stdin.
pub struct Entry {
    source: Projection,
    transcript: Transcript,
}

impl Entry {
    /// The intended stdin is the UTF-8 text. Optional Echo evidence belongs
    /// to the preceding Jim transition, even when the checker succeeds.
    pub fn source(&self) -> &Projection {
        &self.source
    }

    /// Inspect command facts and call [Diagnostic::jump](super::diagnostics::Diagnostic::jump)
    /// on a selected report to resolve it against the current session.
    pub fn transcript(&self) -> &Transcript {
        &self.transcript
    }

    /// Host streams alone cannot reproduce execution.
    pub fn level(&self) -> ReplayLevel {
        ReplayLevel::Inspection
    }
}

/// Caller-owned history. Drop after inspection to release source and output.
#[derive(Default)]
pub struct TraceBuffer {
    entries: Vec<Entry>,
}

impl TraceBuffer {
    /// Run a trusted, bounded [HostCheck] and retain even obstructed attempts.
    ///
    /// # Errors
    /// Invalid projection or anchor evidence leaves the history unchanged.
    pub fn capture(&mut self, session: &Session, check: &HostCheck) -> Result<(), AnchorError> {
        let source = session
            .projection()
            .map_err(|_| AnchorError::InvalidEvidence)?;
        let transcript = check.run_on(session, &source)?;
        self.entries.push(Entry { source, transcript });
        Ok(())
    }

    /// Completed observations in capture order.
    pub fn entries(&self) -> &[Entry] {
        &self.entries
    }
}
