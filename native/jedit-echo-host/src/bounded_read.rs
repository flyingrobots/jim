//! Jim's bounded read as a host capability: install a compiled bounded-read
//! package and a grant over a worldline of facts, submit reads, tick, and
//! return each read's outcome and Ambyte observation.
//!
//! Every step is a public Echo entry point: package admission and
//! installation, the bounded-read grant, the Action envelope, durable
//! submission, `tick_once`, the Action outcome and the observation accessor.
//! A session keeps its own worldline and filesystem WAL, so a host restarted
//! over the same WAL directory recovers the settled outcomes of its sessions.

mod fixture;
pub mod limits;
mod report;
#[cfg(test)]
mod tests;
mod wire;

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use echo_edict_canonical::{
    decode_canonical_cbor_v1, encode_canonical_cbor_v1, CanonicalValueV1 as Value,
};
use warp_core::{
    echo_operation_action_envelope_v1, echo_operation_package_id_v1,
    EchoBoundedReadAuthorizationV1, EchoBoundedReadCapabilityV1, EchoBoundedReadGrantV1,
    EchoOperationAdmissionPolicy, EchoOperationApplicationBasisV1,
    EchoOperationBoundedReadCeilingsV1, EchoOperationBoundedReadHostPolicyV1,
    EchoOperationBudgetV1, EchoOperationEvaluationBasisV1, EchoOperationInvocation,
    EchoOperationInvocationAdmissionPolicy, IngressTarget, InstalledEchoOperation, IntentOutcome,
    NodeId, NodeKey, TrustedRuntimeHost, WarpId, WriterHeadKey,
};

use crate::error::{HostError, HostResult};
use crate::identity::hash_bytes;
use fixture::{node_key, worldline};
use limits::{
    within, ADMISSION_WINDOW, CEILING_ALLOCATED_BYTES, CEILING_OUTPUT_BYTES, CEILING_READS,
    CEILING_READ_BYTES, CEILING_STEPS, MAX_APERTURE_NODES, MAX_ATOM_BYTES, MAX_FACTS,
    MAX_PACKAGE_BYTES, MAX_SESSIONS, MAX_SESSION_ATOM_BYTES,
};
use wire::{
    parse32, parse_bytes, Attachment, BasisChoice, Fact, Halt, NodeAddress, Posture, ReadResult,
    ReadSpec,
};
pub use wire::{
    Fact as SessionFact, Halt as Halted, NodeAddress as ApertureNode, ReadResult as SettledRead,
    ReadSpec as RequestedRead,
};

const SESSION_DOMAIN: &[u8] = b"jedit.bounded-read.session/v1\0";
const WAL_SUBDIRECTORY: &str = "bounded-read";
const ROOT_LABEL: &str = "jedit.bounded-read.root";
const HEAD_LABEL: &str = "jedit.bounded-read.writer";
const ENGINE_ROOT_LABEL: &str = "jedit.bounded-read.engine-root";
const NODE_TYPE_LABEL: &str = "node";
const BASIS_PROFILE_LABEL: &str = "echo.operation.basis.compiler-produced-bounded-read/v1";
const INVOCATION_SCHEMA: &str = "echo.operation-invocation/v1";
const INVOCATION_KIND: &str = "compiler-produced-bounded-read/v1";
const TARIFF: &str = "ambyte-tariff/2";

/// What a client asks for when it opens a session.
pub struct OpenRequest {
    pub session_key: String,
    pub package_hex: String,
    pub package_sha256: String,
    pub facts: Vec<Fact>,
    pub read_atoms: bool,
    pub authorized_nodes: Option<Vec<NodeAddress>>,
}

struct Session {
    host: TrustedRuntimeHost,
    head: WriterHeadKey,
    installed: InstalledEchoOperation,
    grant_identity: [u8; 32],
    /// The basis each fact node had when the session opened.
    opening: BTreeMap<[u8; 32], EchoOperationEvaluationBasisV1>,
    /// Unsettled submissions and nonterminal admission obstructions.
    pending: BTreeSet<[u8; 32]>,
}

/// What a submit or a tick answers: every accepted read's result, and the
/// reason the batch stopped early, if it did.
pub struct Settled {
    pub results: Vec<ReadResult>,
    pub halted: Option<Halt>,
}

fn halt(code: &'static str, error: &HostError) -> Halt {
    Halt {
        code,
        message: error.to_string(),
    }
}

/// The sessions of one host process.
pub struct BoundedReadSessions {
    wal_root: PathBuf,
    sessions: BTreeMap<String, Session>,
}

impl BoundedReadSessions {
    pub fn new(wal_root: &Path) -> Self {
        Self {
            wal_root: wal_root.join(WAL_SUBDIRECTORY),
            sessions: BTreeMap::new(),
        }
    }

    /// Opens a session, or reopens one over its filesystem WAL. The request
    /// is validated, and the key checked, before any WAL is opened.
    pub fn open(&mut self, request: OpenRequest) -> HostResult<String> {
        limits::session_key(&request.session_key)?;
        validate_open(&request)?;
        if self.sessions.contains_key(&request.session_key) {
            return Err(HostError::InvalidRequest(format!(
                "bounded-read session {} is already open",
                request.session_key
            )));
        }
        within("open sessions", self.sessions.len() + 1, MAX_SESSIONS)?;
        let key = request.session_key.clone();
        let wal = self
            .wal_root
            .join(hex::encode(hash_bytes(SESSION_DOMAIN, key.as_bytes())));
        let session = Session::open(request, &wal)?;
        let package_id = hex::encode(session.installed.package_id().as_hash());
        self.sessions.insert(key, session);
        Ok(package_id)
    }

    /// Closes a session and frees it. Its WAL stays, so opening the key again
    /// recovers its settled outcomes.
    pub fn close(&mut self, key: &str) -> HostResult<()> {
        self.session(key)?;
        self.sessions.remove(key);
        Ok(())
    }

    /// Accepts the reads, runs one tick and reports each.
    ///
    /// The whole batch is validated and encoded before anything is written,
    /// and a batch that would leave more than the admission window pending is
    /// refused whole; either refusal is an `invalid-request` and writes
    /// nothing. Once writing starts, a storage or tick failure is not an
    /// obstruction: the response lists every accepted read, pending, with a
    /// `halted` reason, and a tick advances them.
    pub fn submit(&mut self, key: &str, reads: Vec<ReadSpec>) -> HostResult<Settled> {
        let session = self.session(key)?;
        within("reads in one request", reads.len(), ADMISSION_WINDOW)?;
        within(
            "reads pending",
            session.pending.len() + reads.len(),
            ADMISSION_WINDOW,
        )?;
        let mut envelopes = Vec::with_capacity(reads.len());
        for read in &reads {
            within("aperture nodes", read.aperture.len(), MAX_APERTURE_NODES)?;
            within("expectedHex", read.expected_hex.len(), 2 * MAX_ATOM_BYTES)?;
            let invocation = session.invocation(read)?;
            envelopes.push(
                echo_operation_action_envelope_v1(
                    IngressTarget::ExactHead { key: session.head },
                    invocation,
                )
                .map_err(|error| {
                    HostError::InvalidRequest(format!("action envelope: {error:?}"))
                })?,
            );
        }
        let mut accepted = Vec::with_capacity(envelopes.len());
        let mut halted = None;
        for envelope in envelopes {
            match session
                .host
                .app()
                .submit_intent_with_runtime_wal_ack(envelope)
            {
                Ok(submitted) => {
                    session.pending.insert(submitted.submission_id);
                    accepted.push(submitted.submission_id);
                }
                Err(error) => {
                    let error = HostError::Echo(format!("durable submission: {error:?}"));
                    halted = Some(halt("submission-failed", &error));
                    break;
                }
            }
        }
        if halted.is_none() {
            halted = session.tick();
        }
        // The tick decided what it decided for every pending read, not only
        // the ones just accepted: bring them all up to date.
        let pending: Vec<[u8; 32]> = session.pending.iter().copied().collect();
        session.settled(&pending, None);
        Ok(session.settled(&accepted, halted))
    }

    /// Run a tick only for work Echo can still decide.
    pub fn tick(&mut self, key: &str) -> HostResult<Settled> {
        let session = self.session(key)?;
        let pending: Vec<[u8; 32]> = session.pending.iter().copied().collect();
        let halted = if pending.is_empty() {
            None
        } else {
            session.tick()
        };
        Ok(session.settled(&pending, halted))
    }

    /// The outcome of a submission. A submission that is not terminal is
    /// remembered as pending, so that a tick after a restart advances it.
    pub fn outcome(&mut self, key: &str, submission_id: &str) -> HostResult<ReadResult> {
        let submission = parse32("submissionId", submission_id)?;
        let session = self.session(key)?;
        within(
            "reads pending",
            session.pending.len() + 1,
            ADMISSION_WINDOW + 1,
        )?;
        if matches!(
            session.host.app().observe_intent_outcome(&submission),
            IntentOutcome::Unknown { .. }
        ) {
            return Ok(ReadResult::unknown(&submission));
        }
        let result = report::settled(&session.host, &submission);
        session.track(&submission, &result);
        Ok(result)
    }

    fn session(&mut self, key: &str) -> HostResult<&mut Session> {
        self.sessions.get_mut(key).ok_or_else(|| {
            HostError::InvalidRequest(format!("bounded-read session {key} is not open"))
        })
    }
}

fn profile_digest(label: &str) -> [u8; 32] {
    let mut hasher = blake3::Hasher::new();
    hasher.update(b"echo:operation-profile:v1\0");
    hasher.update(&(label.len() as u64).to_le_bytes());
    hasher.update(label.as_bytes());
    *hasher.finalize().as_bytes()
}

fn echo<E: std::fmt::Debug>(step: &str) -> impl FnOnce(E) -> HostError + '_ {
    move |error| HostError::Echo(format!("{step}: {error:?}"))
}

fn text(value: &str) -> Value {
    Value::Text(value.to_owned())
}

fn record(fields: impl IntoIterator<Item = (&'static str, Value)>) -> Value {
    Value::Map(
        fields
            .into_iter()
            .map(|(key, value)| (text(key), value))
            .collect(),
    )
}

/// The fields of the compiled package that name its policy.
struct PackageFacts {
    coordinate: String,
    target_profile: [u8; 32],
    authority_profile: [u8; 32],
}

fn package_facts(package: &[u8]) -> HostResult<PackageFacts> {
    let Value::Map(entries) = decode_canonical_cbor_v1(package).map_err(echo("package"))? else {
        return Err(HostError::InvalidRequest("package is not a map".to_owned()));
    };
    let field = |name: &str| {
        entries
            .iter()
            .find_map(|(key, value)| (key == &text(name)).then_some(value))
            .ok_or_else(|| HostError::InvalidRequest(format!("package has no {name}")))
    };
    let bytes32 = |name: &str| match field(name)? {
        Value::Bytes(bytes) => bytes
            .clone()
            .try_into()
            .map_err(|_| HostError::InvalidRequest(format!("package {name} is not 32 bytes"))),
        _ => Err(HostError::InvalidRequest(format!(
            "package {name} is not bytes"
        ))),
    };
    let Value::Text(coordinate) = field("operation_coordinate")? else {
        return Err(HostError::InvalidRequest(
            "package coordinate is not text".to_owned(),
        ));
    };
    Ok(PackageFacts {
        coordinate: coordinate.clone(),
        target_profile: bytes32("target_profile_identity")?,
        authority_profile: bytes32("authority_profile_identity")?,
    })
}

/// Checks the request against the host's ceilings before anything is decoded.
fn validate_open(request: &OpenRequest) -> HostResult<()> {
    within(
        "packageHex",
        request.package_hex.len(),
        2 * MAX_PACKAGE_BYTES,
    )?;
    within("facts", request.facts.len(), MAX_FACTS)?;
    let mut atom_bytes = 0;
    for fact in &request.facts {
        if let Attachment::Atom { bytes_hex, .. } = &fact.attachment {
            within("atom bytesHex", bytes_hex.len(), 2 * MAX_ATOM_BYTES)?;
            atom_bytes += bytes_hex.len() / 2;
        }
    }
    within(
        "atom bytes in a session",
        atom_bytes,
        MAX_SESSION_ATOM_BYTES,
    )?;
    if let Some(nodes) = &request.authorized_nodes {
        within("authorized nodes", nodes.len(), MAX_APERTURE_NODES)?;
    }
    Ok(())
}

impl Session {
    /// One `tick_once`; the failure, if any, as the reason a batch halted.
    fn tick(&mut self) -> Option<Halt> {
        self.host.tick_once().err().map(|error| {
            halt(
                "tick-failed",
                &HostError::Echo(format!("tick_once: {error:?}")),
            )
        })
    }

    /// Restore the pending set from witnessed submissions and durable refusals.
    fn recover_pending(&mut self) {
        let witnessed = self.host.runtime().witnessed_submission_replay_records();
        for record in witnessed {
            let result = report::settled(&self.host, &record.submission_id);
            self.track(&record.submission_id, &result);
        }
    }

    fn track(&mut self, submission: &[u8; 32], result: &ReadResult) {
        let terminal = self
            .host
            .echo_operation_action_admission_refusal_is_terminal_v1(submission);
        if matches!(
            result.posture,
            Posture::Unsettled | Posture::AdmissionObstructed
        ) && !terminal
        {
            self.pending.insert(*submission);
        } else {
            self.pending.remove(submission);
        }
    }

    /// The results of `submissions`, keeping the pending set current.
    fn settled(&mut self, submissions: &[[u8; 32]], halted: Option<Halt>) -> Settled {
        let results = submissions
            .iter()
            .map(|submission| {
                let result = report::settled(&self.host, submission);
                self.track(submission, &result);
                result
            })
            .collect();
        Settled { results, halted }
    }

    fn open(request: OpenRequest, wal: &Path) -> HostResult<Self> {
        let package = parse_bytes("packageHex", &request.package_hex)?;
        let digest = {
            use sha2::{Digest, Sha256};
            hex::encode(Sha256::digest(&package))
        };
        if digest != request.package_sha256 {
            return Err(HostError::InvalidRequest(
                "the package is not the one the client pinned".to_owned(),
            ));
        }
        let facts = package_facts(&package)?;
        let (mut host, head, nodes) = worldline(&request.facts, wal, &request.session_key)?;
        let open = EchoOperationBoundedReadCeilingsV1::new(
            CEILING_STEPS,
            CEILING_ALLOCATED_BYTES,
            CEILING_OUTPUT_BYTES,
            CEILING_READS,
            CEILING_READ_BYTES,
        );
        let policy = EchoOperationAdmissionPolicy::exact(
            echo_operation_package_id_v1(&package).as_hash(),
            &facts.coordinate,
            facts.authority_profile,
            EchoOperationBudgetV1::new(
                CEILING_STEPS,
                CEILING_ALLOCATED_BYTES,
                CEILING_OUTPUT_BYTES,
            ),
        )
        .with_bounded_read_host_policy(
            EchoOperationBoundedReadHostPolicyV1::new([facts.target_profile], open)
                .map_err(echo("host policy"))?,
        );
        let admitted = host
            .admit_echo_operation_package(&policy, package)
            .map_err(echo("package admission"))?;
        let installed = host
            .install_admitted_echo_operation_package(admitted)
            .map_err(echo("package installation"))?;
        let capabilities = if request.read_atoms {
            vec![EchoBoundedReadCapabilityV1::ReadAtoms]
        } else {
            Vec::new()
        };
        let authorization = match request.authorized_nodes {
            None => EchoBoundedReadAuthorizationV1::WholeWorldline {
                worldline_id: head.worldline_id,
            },
            Some(nodes) => EchoBoundedReadAuthorizationV1::Nodes {
                worldline_id: head.worldline_id,
                nodes: nodes.iter().map(node_key).collect::<HostResult<_>>()?,
            },
        };
        let grant = EchoBoundedReadGrantV1::new(capabilities, vec![authorization])
            .map_err(echo("grant"))?;
        let grant_identity = grant.identity();
        host.install_bounded_read_admission_v1(
            EchoOperationInvocationAdmissionPolicy::new(
                facts.authority_profile,
                grant_identity,
                EchoOperationBudgetV1::new(
                    CEILING_STEPS,
                    CEILING_ALLOCATED_BYTES,
                    CEILING_OUTPUT_BYTES,
                ),
            ),
            grant,
        )
        .map_err(echo("grant installation"))?;
        let mut session = Self {
            host,
            head,
            installed,
            grant_identity,
            opening: BTreeMap::new(),
            pending: BTreeSet::new(),
        };
        for node in nodes {
            let basis = session.basis(node)?;
            session.opening.insert(node, basis);
        }
        session.recover_pending();
        Ok(session)
    }

    fn basis(&self, node: [u8; 32]) -> HostResult<EchoOperationEvaluationBasisV1> {
        self.host
            .echo_operation_evaluation_basis_v1(
                self.head,
                EchoOperationApplicationBasisV1::new(profile_digest(BASIS_PROFILE_LABEL), node),
            )
            .map_err(echo("evaluation basis"))
    }

    /// The bounded-read invocation of C006: ten fields and `semantic_budget`.
    /// Echo has no public constructor for the kind, so the host encodes it;
    /// `evaluation_basis` and `delegated_budget` come from a public encoding
    /// Echo produces for the same head.
    fn invocation(&self, read: &ReadSpec) -> HostResult<Vec<u8>> {
        let warp = parse32("address.warpId", &read.address.warp_id)?;
        let node = parse32("address.nodeId", &read.address.node_id)?;
        let atom_type = parse32("address.typeId", &read.address.type_id)?;
        let basis = match read.basis {
            BasisChoice::Current => self.basis(node)?,
            BasisChoice::Opening => *self.opening.get(&node).ok_or_else(|| {
                HostError::InvalidRequest(
                    "the opening basis is only kept for fact nodes".to_owned(),
                )
            })?,
        };
        let carrier = EchoOperationInvocation::anchored_node_attachment_compare_and_set(
            self.installed.package_id(),
            self.installed.operation_coordinate(),
            basis,
            self.grant_identity,
            self.installed.budget_ceiling(),
            NodeKey {
                warp_id: WarpId(warp),
                local_id: NodeId(node),
            },
            [0; 32],
            Vec::new(),
        )
        .to_canonical_bytes()
        .map_err(echo("invocation carrier"))?;
        let carrier = decode_canonical_cbor_v1(&carrier).map_err(echo("invocation carrier"))?;
        let Value::Map(carried) = &carrier else {
            return Err(HostError::Protocol(
                "invocation carrier is not a map".to_owned(),
            ));
        };
        let carried_field = |name: &str| {
            carried
                .iter()
                .find_map(|(key, value)| (key == &text(name)).then(|| value.clone()))
                .ok_or_else(|| HostError::Protocol(format!("invocation carrier has no {name}")))
        };
        let input = encode_canonical_cbor_v1(&record([
            (
                "address",
                record([
                    ("warpId", Value::Bytes(warp.to_vec())),
                    ("nodeId", Value::Bytes(node.to_vec())),
                    ("typeId", Value::Bytes(atom_type.to_vec())),
                ]),
            ),
            (
                "expected",
                Value::Bytes(parse_bytes("expectedHex", &read.expected_hex)?),
            ),
        ]))
        .map_err(echo("application input"))?;
        let aperture = read
            .aperture
            .iter()
            .map(|entry| {
                Ok(record([
                    (
                        "node_id",
                        Value::Bytes(parse32("aperture.nodeId", &entry.node_id)?.to_vec()),
                    ),
                    (
                        "warp_id",
                        Value::Bytes(parse32("aperture.warpId", &entry.warp_id)?.to_vec()),
                    ),
                ]))
            })
            .collect::<HostResult<Vec<_>>>()?;
        encode_canonical_cbor_v1(&record([
            ("schema", text(INVOCATION_SCHEMA)),
            ("kind", text(INVOCATION_KIND)),
            (
                "authority_grant_identity",
                Value::Bytes(self.grant_identity.to_vec()),
            ),
            ("delegated_budget", carried_field("delegated_budget")?),
            ("evaluation_basis", carried_field("evaluation_basis")?),
            (
                "operation_coordinate",
                text(self.installed.operation_coordinate()),
            ),
            (
                "package_id",
                Value::Bytes(self.installed.package_id().as_hash().to_vec()),
            ),
            ("application_input_bytes", Value::Bytes(input)),
            (
                "semantic_budget",
                record([
                    ("tariff", text(TARIFF)),
                    ("units", Value::Integer(read.budget.into())),
                ]),
            ),
            ("read_aperture", Value::Array(aperture)),
        ]))
        .map_err(echo("invocation"))
    }
}
