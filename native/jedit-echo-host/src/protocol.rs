use serde::{Deserialize, Serialize};

use crate::bounded_read::{ApertureNode, SettledRead};
use crate::error::{HostError, HostResult};
use crate::import_anchor::{ImportAnchorFact, ImportHostBasis};
use crate::records::CheckpointReason;
use crate::rope::{BufferSnapshot, WindowProjection};

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum HostRequest {
    History(crate::history::wire::Request),
    HistoryClose {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(rename = "historyBinding")]
        history_binding: String,
    },
    Open {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(rename = "bufferKey")]
        buffer_key: String,
        #[serde(rename = "initialText")]
        initial_text: String,
        #[serde(rename = "projectionPath")]
        projection_path: Option<String>,
        #[serde(rename = "hostBasis")]
        host_basis: HostBasis,
    },
    Replace {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(rename = "bufferId")]
        buffer_id: String,
        /// The head the caller observed when it chose the offsets. Required:
        /// a request without one cannot be bound to what the caller saw.
        #[serde(rename = "basisHeadId")]
        basis_head_id: String,
        #[serde(rename = "startByte")]
        start_byte: u64,
        #[serde(rename = "endByte")]
        end_byte: u64,
        #[serde(rename = "insertText")]
        insert_text: String,
    },
    DeclareCheckpoint {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(rename = "bufferId")]
        buffer_id: String,
        #[serde(rename = "basisHeadId")]
        basis_head_id: String,
        reason: CheckpointReason,
    },
    Observe {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(rename = "bufferId")]
        buffer_id: String,
        #[serde(rename = "basisHeadId")]
        basis_head_id: String,
        #[serde(rename = "startByte")]
        start_byte: u64,
        #[serde(rename = "endByte")]
        end_byte: u64,
        #[serde(rename = "maxBytes")]
        max_bytes: u64,
    },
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

impl HostRequest {
    pub fn request_id(&self) -> u64 {
        match self {
            Self::History(query) => query.request_id,
            Self::HistoryClose { request_id, .. }
            | Self::Open { request_id, .. }
            | Self::Replace { request_id, .. }
            | Self::DeclareCheckpoint { request_id, .. }
            | Self::Observe { request_id, .. }
            | Self::BoundedReadOpen { request_id, .. }
            | Self::BoundedReadSubmit { request_id, .. }
            | Self::BoundedReadTick { request_id, .. }
            | Self::BoundedReadClose { request_id, .. }
            | Self::BoundedReadOutcome { request_id, .. } => *request_id,
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum HostResponse {
    HistoryPage(Box<crate::history::wire::Page>),
    HistoryClosed {
        #[serde(rename = "requestId")]
        request_id: u64,
    },
    Opened {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(flatten)]
        buffer: BufferResponse,
        #[serde(rename = "importAnchor")]
        import_anchor: ImportAnchorResponse,
        #[serde(flatten)]
        history: Option<crate::history::wire::Binding>,
        #[serde(rename = "receiptId", skip_serializing_if = "Option::is_none")]
        receipt_id: Option<String>,
        #[serde(rename = "admittedTickId", skip_serializing_if = "Option::is_none")]
        admitted_tick_id: Option<String>,
    },
    Applied {
        #[serde(rename = "packageSha256")]
        package_sha256: String,
        #[serde(rename = "commitId")]
        commit_id: String,
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(flatten)]
        buffer: BufferResponse,
        #[serde(rename = "receiptId")]
        receipt_id: String,
        #[serde(rename = "admittedTickId")]
        admitted_tick_id: String,
    },
    CheckpointDeclared {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(flatten)]
        buffer: BufferResponse,
        #[serde(rename = "checkpointId")]
        checkpoint_id: String,
        #[serde(rename = "basisHeadId")]
        basis_head_id: String,
        #[serde(rename = "basisByteLength")]
        basis_byte_length: u64,
        reason: CheckpointReason,
        #[serde(rename = "receiptId")]
        receipt_id: String,
        #[serde(rename = "admittedTickId")]
        admitted_tick_id: String,
    },
    Observed {
        #[serde(rename = "requestId")]
        request_id: u64,
        #[serde(flatten)]
        window: WindowProjection,
        #[serde(rename = "worldlineId")]
        worldline_id: String,
        #[serde(rename = "readingId")]
        reading_id: String,
        #[serde(rename = "observerPlanId")]
        observer_plan_id: String,
        #[serde(rename = "packageArtifactHash")]
        package_artifact_hash: String,
        #[serde(rename = "resolvedWorldlineTick")]
        resolved_worldline_tick: u64,
        #[serde(rename = "stateRoot")]
        state_root: String,
        #[serde(rename = "commitHash")]
        commit_hash: String,
    },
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BufferResponse {
    pub buffer_id: String,
    pub buffer_key: String,
    pub projection_path: Option<String>,
    pub head_id: String,
    pub root_node_id: Option<String>,
    pub byte_length: u64,
    pub line_count: u64,
    pub buffer_version: u64,
}

impl From<BufferSnapshot> for BufferResponse {
    fn from(snapshot: BufferSnapshot) -> Self {
        Self {
            buffer_id: crate::identity::node_id_hex(snapshot.buffer_id),
            buffer_key: snapshot.buffer_key,
            projection_path: snapshot.projection_path,
            head_id: crate::identity::node_id_hex(snapshot.head_id),
            root_node_id: snapshot.root_node_id.map(crate::identity::node_id_hex),
            byte_length: snapshot.byte_length,
            line_count: snapshot.line_count,
            buffer_version: snapshot.version,
        }
    }
}

/// The host coordinate's current or imported basis, as the client observed
/// it: the SHA-256 digest (lowercase hex) and length of the file's raw bytes,
/// or the absence of a file.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum HostBasis {
    File {
        sha256: String,
        #[serde(rename = "byteLength")]
        byte_length: u64,
    },
    Missing,
}

impl HostBasis {
    /// Validates the digest and converts to the recorded form.
    pub fn to_import(&self) -> HostResult<ImportHostBasis> {
        match self {
            Self::Missing => Ok(ImportHostBasis::Missing),
            Self::File {
                sha256,
                byte_length,
            } => Ok(ImportHostBasis::File {
                sha256: parse_sha256(sha256)?,
                byte_length: *byte_length,
            }),
        }
    }
}

impl From<&ImportHostBasis> for HostBasis {
    fn from(basis: &ImportHostBasis) -> Self {
        match basis {
            ImportHostBasis::Missing => Self::Missing,
            ImportHostBasis::File {
                sha256,
                byte_length,
            } => Self::File {
                sha256: hex::encode(sha256),
                byte_length: *byte_length,
            },
        }
    }
}

/// Parses a lowercase hex SHA-256 digest.
pub fn parse_sha256(value: &str) -> HostResult<[u8; 32]> {
    if value.len() != 64
        || value
            .bytes()
            .any(|byte| !matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err(HostError::InvalidRequest(
            "host digest must be 64 lowercase hex characters".to_owned(),
        ));
    }
    let bytes = hex::decode(value)
        .map_err(|error| HostError::InvalidRequest(format!("invalid host digest: {error}")))?;
    bytes
        .try_into()
        .map_err(|_| HostError::InvalidRequest("host digest must contain 32 bytes".to_owned()))
}

/// The anchored import a reopened or created buffer was checked against.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportAnchorResponse {
    pub head_id: String,
    pub host_basis: HostBasis,
}

impl From<&ImportAnchorFact> for ImportAnchorResponse {
    fn from(anchor: &ImportAnchorFact) -> Self {
        Self {
            head_id: crate::identity::node_id_hex(anchor.head_id.into()),
            host_basis: HostBasis::from(&anchor.host_basis),
        }
    }
}

/// Serve the line protocol with the caller's selected operation set.
///
/// # Errors
/// Returns a framing, serialization or stream error if the connection fails.
pub fn serve(mut handle: impl FnMut(HostRequest) -> HostResponse) -> anyhow::Result<()> {
    use crate::bounded_read::limits::MAX_FRAME_BYTES;
    use crate::frame::{read_frame, request_id_prefix, Frame};
    use std::io::{self, BufReader, Write};

    let mut stdin = BufReader::new(io::stdin().lock());
    let mut stdout = io::BufWriter::new(io::stdout().lock());
    loop {
        let response = match read_frame(&mut stdin, MAX_FRAME_BYTES)? {
            Frame::End => return Ok(()),
            Frame::TooLarge { request_id } => HostResponse::Obstructed {
                request_id,
                code: "frame-too-large".to_owned(),
                message: format!("a request line may not exceed {MAX_FRAME_BYTES} bytes"),
            },
            Frame::Line(line) if line.iter().all(u8::is_ascii_whitespace) => continue,
            Frame::Line(line) => match request_id_prefix(&line) {
                // The wire contract: `requestId` is the first field. A line
                // that breaks it has no trustworthy id, so it is answered as 0.
                None => HostResponse::Obstructed {
                    request_id: 0,
                    code: "invalid-protocol-request".to_owned(),
                    message: "a request must begin {\"requestId\":<digits>,".to_owned(),
                },
                Some(request_id) => match serde_json::from_slice::<HostRequest>(&line) {
                    Ok(request) => handle(request),
                    Err(error) => HostResponse::Obstructed {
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
