//! Direct process adapter and line protocol decoder.
use super::{
    bind, AnchorError, Diagnostic, Location, Outcome, Projection, Session, Stream, Transcript,
};
use std::{
    io::{self, Seek, Write},
    path::PathBuf,
    process::{Command, Output},
};

/// Explicit host check over stdin. The source name identifies this buffer in reports.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HostCheck {
    /// Absolute trusted executable.
    pub program: PathBuf,
    /// Literal arguments, with no implicit shell.
    pub args: Vec<String>,
    /// Absolute working directory.
    pub cwd: PathBuf,
    /// Logical filename used by the checker.
    pub source: String,
}

impl HostCheck {
    /// Describe a checker that accepts the current source on standard input.
    pub fn new<'a>(
        program: impl Into<PathBuf>,
        args: impl IntoIterator<Item = &'a str>,
        cwd: impl Into<PathBuf>,
        source: &str,
    ) -> Self {
        Self {
            program: program.into(),
            args: args.into_iter().map(str::to_owned).collect(),
            cwd: cwd.into(),
            source: source.to_owned(),
        }
    }

    /// Run a trusted, terminating tool with bounded output. The caller owns
    /// isolation and resource limits. No editor environment is inherited.
    pub fn run(&self, session: &Session) -> Result<Transcript, AnchorError> {
        let view = session
            .projection()
            .map_err(|_| AnchorError::InvalidEvidence)?;
        self.run_on(session, &view)
    }

    pub(in crate::jim) fn run_on(
        &self,
        session: &Session,
        view: &Projection,
    ) -> Result<Transcript, AnchorError> {
        let input = view.text.as_bytes();
        let (outcome, stdout, stderr) = match self.execute(input) {
            Ok(output) => (Outcome::Exited(output.status), output.stdout, output.stderr),
            Err(error) => (Outcome::Obstructed(error.kind()), Vec::new(), Vec::new()),
        };
        let mut diagnostics = self.decode(session, view, Stream::Stdout, &stdout)?;
        diagnostics.extend(self.decode(session, view, Stream::Stderr, &stderr)?);
        Ok(Transcript {
            command: self.clone(),
            environment: blake3::hash(b""),
            source_hash: blake3::hash(input),
            basis: view.basis.clone(),
            outcome,
            stdout: stdout.into(),
            stderr: stderr.into(),
            diagnostics,
        })
    }

    fn execute(&self, input: &[u8]) -> io::Result<Output> {
        if !self.program.is_absolute() || !self.cwd.is_absolute() || self.source.is_empty() {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let mut file = tempfile::tempfile()?;
        file.write_all(input)?;
        file.rewind()?;
        Command::new(&self.program)
            .args(&self.args)
            .current_dir(&self.cwd)
            .env_clear()
            .stdin(file)
            .output()
    }

    fn decode(
        &self,
        session: &Session,
        view: &Projection,
        stream: Stream,
        bytes: &[u8],
    ) -> Result<Vec<Diagnostic>, AnchorError> {
        bytes
            .split(|byte| *byte == b'\n')
            .filter_map(|raw| std::str::from_utf8(raw).ok())
            .filter_map(|line| self.report(&view.text, line.trim_end_matches('\r')))
            .map(|(location, message)| bind(session, view, stream, location, message))
            .collect()
    }

    fn report<'a>(&self, text: &str, line: &'a str) -> Option<(Location, &'a str)> {
        let fields = line.strip_prefix(&self.source)?.strip_prefix(':')?;
        let (row, rest) = fields.split_once(':')?;
        let (column, message) = rest.split_once(':')?;
        let row = row.parse::<usize>().ok()?.checked_sub(1)?;
        let column = column.parse::<usize>().ok()?.checked_sub(1)?;
        let suffix = source_from_row(text, row)?;
        let offset = text.len().checked_sub(suffix.len())?;
        let content = suffix.split(['\r', '\n']).next()?;
        let scalar = content.get(column..)?.chars().next()?;
        let start = offset.checked_add(column)?;
        let end = start.checked_add(scalar.len_utf8())?;
        Some((
            Location::Interval(start.try_into().ok()?, end.try_into().ok()?),
            message,
        ))
    }
}

/// Match Jim's row boundaries while preserving byte offsets in the original source.
fn source_from_row(mut remaining: &str, row: usize) -> Option<&str> {
    for _ in 0..row {
        let boundary = remaining.find(['\r', '\n'])?;
        let suffix = remaining.get(boundary..)?;
        remaining = suffix
            .strip_prefix("\r\n")
            .or_else(|| suffix.strip_prefix(['\r', '\n']))?;
    }
    Some(remaining)
}
