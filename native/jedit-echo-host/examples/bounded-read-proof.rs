//! Isolated W9 conformance process. The editor never installs caller packages.
#![forbid(unsafe_code)]
#[path = "../src/bounded_read/mod.rs"]
pub mod bounded_read;
use bounded_read::limits::MAX_FRAME_BYTES;
use bounded_read::{ApertureNode, BoundedReadSessions, OpenRequest, Settled, SettledRead};
use error::HostError;
use jedit_echo_host::frame::{read_frame, request_id_prefix, Frame};
use jedit_echo_host::{error, identity};
use serde::{Deserialize, Serialize};
use std::env;
use std::io::{self, BufReader, Write};
use std::path::PathBuf;

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum ProofRequest {
    /// Opens a bounded-read session: installs the compiled package and a
    /// grant over a worldline of facts.
    BoundedReadOpen {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(rename = "sessionKey")]
        session_key: String,
        #[serde(rename = "packageHex")]
        package_hex: String,
        #[serde(rename = "packageSha256")]
        package_sha256: String,
        facts: Vec<crate::bounded_read::SessionFact>,
        #[serde(rename = "readAtoms")]
        read_atoms: bool,
        #[serde(rename = "authorizedNodes")]
        authorized_nodes: Option<Vec<ApertureNode>>,
    },
    /// Submits reads, runs one tick and reports each outcome.
    BoundedReadSubmit {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(rename = "sessionKey")]
        session_key: String,
        reads: Vec<crate::bounded_read::RequestedRead>,
    },
    /// Runs one tick over the session's pending work and reports it.
    BoundedReadTick {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(rename = "sessionKey")]
        session_key: String,
    },
    /// Closes a session; its WAL stays.
    BoundedReadClose {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(rename = "sessionKey")]
        session_key: String,
    },
    /// The settled outcome of an earlier submission.
    BoundedReadOutcome {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(rename = "sessionKey")]
        session_key: String,
        #[serde(rename = "submissionId")]
        submission_id: String,
    },
}

impl ProofRequest {
    pub fn request_id(&self) -> u64 {
        match self {
            Self::BoundedReadOpen { request_id, .. }
            | Self::BoundedReadSubmit { request_id, .. }
            | Self::BoundedReadTick { request_id, .. }
            | Self::BoundedReadClose { request_id, .. }
            | Self::BoundedReadOutcome { request_id, .. } => *request_id,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum ProofResponse {
    BoundedReadOpened {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(rename = "sessionKey")]
        session_key: String,
        #[serde(rename = "packageId")]
        package_id: String,
    },
    BoundedReadSettled {
        #[serde(rename = "requestId")]
        request_id: u64,
        results: Vec<SettledRead>,
        #[serde(skip_serializing_if = "Option::is_none")]
        halted: Option<crate::bounded_read::Halted>,
    },
    BoundedReadClosed {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(rename = "sessionKey")]
        session_key: String,
    },
    Obstructed {
        #[serde(rename = "requestId")]
        request_id: u64,
        code: String,
        message: String,
    },
}

fn handle(sessions: &mut BoundedReadSessions, request: ProofRequest) -> ProofResponse {
    let request_id = request.request_id();
    let response = match request {
        ProofRequest::BoundedReadOpen {
            session_key,
            package_hex,
            package_sha256,
            facts,
            read_atoms,
            authorized_nodes,
            ..
        } => sessions
            .open(OpenRequest {
                session_key: session_key.clone(),
                package_hex,
                package_sha256,
                facts,
                read_atoms,
                authorized_nodes,
            })
            .map(|package_id| ProofResponse::BoundedReadOpened {
                request_id,
                session_key,
                package_id,
            }),
        ProofRequest::BoundedReadSubmit {
            session_key, reads, ..
        } => sessions
            .submit(&session_key, reads)
            .map(|settled| settled_response(request_id, settled)),
        ProofRequest::BoundedReadTick { session_key, .. } => sessions
            .tick(&session_key)
            .map(|settled| settled_response(request_id, settled)),
        ProofRequest::BoundedReadClose { session_key, .. } => {
            sessions
                .close(&session_key)
                .map(|()| ProofResponse::BoundedReadClosed {
                    request_id,
                    session_key,
                })
        }
        ProofRequest::BoundedReadOutcome {
            session_key,
            submission_id,
            ..
        } => sessions
            .outcome(&session_key, &submission_id)
            .map(|result| ProofResponse::BoundedReadSettled {
                request_id,
                results: vec![result],
                halted: None,
            }),
    };
    response.unwrap_or_else(|error| ProofResponse::Obstructed {
        request_id,
        code: obstruction_code(&error).to_owned(),
        message: error.to_string(),
    })
}
fn settled_response(request_id: u64, settled: Settled) -> ProofResponse {
    ProofResponse::BoundedReadSettled {
        request_id,
        results: settled.results,
        halted: settled.halted,
    }
}

fn obstruction_code(error: &HostError) -> &'static str {
    match error {
        HostError::InvalidRequest(_) => "invalid-request",
        HostError::MalformedFact(_) => "malformed-fact",
        HostError::Echo(_) => "echo-obstructed",
        HostError::Protocol(_) => "protocol-obstructed",
    }
}

fn main() -> anyhow::Result<()> {
    let root = env::var_os("JEDIT_ECHO_WAL_DIR")
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| anyhow::anyhow!("missing proof WAL directory"))?;
    let mut sessions = BoundedReadSessions::new(&root);
    let mut stdin = BufReader::new(io::stdin().lock());
    let mut stdout = io::BufWriter::new(io::stdout().lock());
    loop {
        let response = match read_frame(&mut stdin, MAX_FRAME_BYTES)? {
            Frame::End => return Ok(()),
            Frame::TooLarge { request_id } => ProofResponse::Obstructed {
                request_id,
                code: "frame-too-large".to_owned(),
                message: format!("a request line may not exceed {MAX_FRAME_BYTES} bytes"),
            },
            Frame::Line(line) if line.iter().all(u8::is_ascii_whitespace) => continue,
            Frame::Line(line) => match request_id_prefix(&line) {
                // The wire contract: `requestId` is the first field. A line
                // that breaks it has no trustworthy id, so it is answered as 0.
                None => ProofResponse::Obstructed {
                    request_id: 0,
                    code: "invalid-protocol-request".to_owned(),
                    message: "a request must begin {\"requestId\":<digits>,".to_owned(),
                },
                Some(request_id) => match serde_json::from_slice::<ProofRequest>(&line) {
                    Ok(request) => handle(&mut sessions, request),
                    Err(error) => ProofResponse::Obstructed {
                        request_id,
                        code: "invalid-protocol-request".to_owned(),
                        message: error.to_string(),
                    },
                },
            },
        };
        serde_json::to_writer(&mut stdout, &response)?;
        stdout.write_all(b"\n")?;
        stdout.flush()?;
    }
}
