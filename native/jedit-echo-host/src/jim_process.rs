//! This module owns the direct-file Jim request and reply boundary.
#![deny(clippy::arithmetic_side_effects)]

use std::io::{BufRead, Read, Write};
use std::num::NonZeroU64;
use std::path::Path;

use jedit_echo_host::frame::request_id_prefix;
use jedit_echo_host::jim::{Projection, Range, Session};
use serde::{Deserialize, Serialize};

// Includes the newline and room for six-byte JSON escapes across a 4 KiB leaf.
const FRAME_LIMIT: u64 = 32 * 1024;
const INVALID_FRAME: &str = "invalid-protocol-request";

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Request {
    Open {
        request_id: NonZeroU64,
        initial_text: String,
    },
    ExplainRange {
        request_id: NonZeroU64,
        basis: String,
        start: usize,
        end: usize,
    },
    Key {
        request_id: NonZeroU64,
        sequence: u64,
        basis: String,
        key: String,
        modifiers: u8,
        composing: bool,
    },
}

#[derive(Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Reply<'a> {
    Projection {
        request_id: u64,
        #[serde(flatten)]
        view: &'a Projection,
    },
    Range {
        request_id: u64,
        #[serde(flatten)]
        range: &'a Range,
    },
    Obstructed {
        request_id: u64,
        code: &'a str,
        message: &'a str,
    },
}

enum Answer {
    Projection(Box<Projection>),
    Range(Range),
}

struct Connection<'a> {
    directory: Option<&'a Path>,
    session: Option<Session>,
}

impl Connection<'_> {
    fn dispatch(&mut self, id: u64, frame: &[u8]) -> Result<Answer, String> {
        let request: Request = serde_json::from_slice(frame).map_err(|_| INVALID_FRAME)?;
        match request {
            Request::Open {
                request_id,
                initial_text,
            } if request_id.get() == id => {
                if self.session.is_some() {
                    return Err("jim-already-open".into());
                }
                let dir = self.directory.ok_or("jim-wal-required")?;
                let session = Session::open(dir, &initial_text)?;
                let view = session.projection()?;
                self.session = Some(session);
                Ok(Answer::Projection(Box::new(view)))
            }
            Request::ExplainRange {
                request_id,
                basis,
                start,
                end,
            } if request_id.get() == id => self
                .session
                .as_ref()
                .ok_or("jim-not-open")?
                .explain_range(&basis, start, end)
                .map(Answer::Range),
            Request::Key {
                request_id,
                sequence,
                basis,
                key,
                modifiers,
                composing,
            } if request_id.get() == id => self
                .session
                .as_mut()
                .ok_or("jim-not-open")?
                .key(sequence, &basis, &key, modifiers, composing)
                .map(Box::new)
                .map(Answer::Projection),
            _ => Err(INVALID_FRAME.into()),
        }
    }
}

/// Serve one bounded, newline-delimited request at a time.
///
/// # Errors
///
/// Input and output failures end the connection. Rejected requests receive
/// a correlated obstruction without echoing untrusted request content.
pub(super) fn serve(
    directory: Option<&Path>,
    mut input: impl BufRead,
    mut output: impl Write,
) -> anyhow::Result<()> {
    let mut connection = Connection {
        directory,
        session: None,
    };
    let mut frame = Vec::new();
    loop {
        frame.clear();
        if input
            .by_ref()
            .take(FRAME_LIMIT)
            .read_until(b'\n', &mut frame)?
            == 0
        {
            return Ok(());
        }
        let request_id = request_id_prefix(&frame).unwrap_or_default();
        // Never submit a truncated write, even if its prefix is valid JSON.
        let result = if frame.ends_with(b"\n") {
            connection.dispatch(request_id, &frame)
        } else {
            input.skip_until(b'\n')?;
            Err("incomplete-or-oversized-frame".into())
        };
        let reply = match &result {
            Ok(Answer::Range(range)) => Reply::Range { request_id, range },
            Ok(Answer::Projection(view)) => Reply::Projection { request_id, view },
            Err(code) => Reply::Obstructed {
                request_id,
                code,
                message: "Jim refused the request",
            },
        };
        serde_json::to_writer(&mut output, &reply)?;
        output.write_all(b"\n")?;
        output.flush()?;
    }
}
