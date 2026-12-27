//! Jim changes one atom through Echo's scheduler.
//!
//! The write is Echo's fixed `AnchoredNodeAttachmentCompareAndSet` operation,
//! submitted as an executable-operation Action with a durable WAL
//! acknowledgement and committed by `tick_once`. Every step is a public Echo
//! entry point; the worldline, package and policies are fixed, so a fresh
//! process that opens the same WAL directory rebuilds the same parent and lets
//! Echo recover what was accepted and committed.
//!
//! The fixed operation is Echo's own program, not Ambyte-compiled authored
//! effects: those cannot commit yet (flyingrobots/echo#1226,
//! flyingrobots/echo#1227).

use std::path::Path;

use sha2::{Digest, Sha256};
use warp_core::{
    echo_operation_action_envelope_v1, echo_operation_anchored_node_application_basis_v1,
    echo_operation_atom_value_digest_v1, echo_operation_package_id_v1,
    echo_operation_target_profile_identity_v1, make_head_id, make_node_id, make_type_id,
    make_warp_id, AtomPayload, AttachmentValue, EchoOperationActionOutcomeV1,
    EchoOperationAdmissionPolicy, EchoOperationBudgetV1, EchoOperationInvocation,
    EchoOperationInvocationAdmissionPolicy, EchoOperationProgram, EchoOperationSemanticClosure,
    EchoOperationTerminalPostureV1, EngineBuilder, ExecutableOperationPackage, GraphStore,
    InboxPolicy, IngressTarget, InstalledEchoOperation, IntentOutcomeObservation, NodeKey,
    NodeRecord, PlaybackMode, ProvenanceStore, SchedulerKind, TrustedRuntimeHost,
    TrustedRuntimeWalConfig, TypeId, WorldlineId, WorldlineRuntime, WorldlineState, WriterHead,
    WriterHeadKey,
};

use crate::error::{HostError, HostResult};

const WARP_LABEL: &str = "jim.atom-write.warp";
const ROOT_LABEL: &str = "jim.atom-write.root";
const NODE_TYPE_LABEL: &str = "jim.atom-write.node";
const ATOM_TYPE_LABEL: &str = "jim.atom-write.atom";
const WORLDLINE_LABEL: &str = "jim.atom-write.worldline";
const HEAD_LABEL: &str = "jim.atom-write.writer";
const ENGINE_ROOT_LABEL: &str = "jim.atom-write.engine-root";
const COORDINATE: &str = "jim.atom-write.SetAtom.v1";
const OBSTRUCTION: &str = "jim.atom-write.Obstruction/v1";
const AUTHORITY_PROFILE: &str = "jim.atom-write.authority-profile";
const AUTHORITY_GRANT: &str = "jim.atom-write.authority-grant";
const MAX_REPLACEMENT_BYTES: u64 = 1_024;
const STEPS: u64 = 16;
const BYTES: u64 = 4_096;

/// The atom the worldline holds before any write.
pub const INITIAL_ATOM: &[u8] = b"before";

fn label_digest(label: &str) -> [u8; 32] {
    *blake3::hash(label.as_bytes()).as_bytes()
}

fn echo<E: std::fmt::Debug>(step: &str) -> impl FnOnce(E) -> HostError + '_ {
    move |error| HostError::Echo(format!("{step}: {error:?}"))
}

fn budget() -> EchoOperationBudgetV1 {
    EchoOperationBudgetV1::new(STEPS, BYTES, BYTES)
}

fn atom_type() -> TypeId {
    make_type_id(ATOM_TYPE_LABEL)
}

/// The node whose atom Jim writes.
pub fn target() -> NodeKey {
    NodeKey {
        warp_id: make_warp_id(WARP_LABEL),
        local_id: make_node_id(ROOT_LABEL),
    }
}

/// The fixed operation's package. The semantic closure names this write's
/// labels; it is not the identity of compiled Ambyte source.
fn package() -> ExecutableOperationPackage {
    ExecutableOperationPackage::new(
        COORDINATE,
        OBSTRUCTION,
        EchoOperationSemanticClosure::new(
            label_digest("jim.atom-write.source"),
            label_digest("jim.atom-write.meaning"),
            label_digest("jim.atom-write.core"),
            label_digest("jim.atom-write.target-ir"),
            "jim.atom-write.GraphSchema.v1",
            label_digest("jim.atom-write.graph-schema"),
            "jim.atom-write.Lawpack.v1",
            label_digest("jim.atom-write.lawpack"),
        ),
        echo_operation_target_profile_identity_v1(),
        label_digest(AUTHORITY_PROFILE),
        budget(),
        EchoOperationProgram::anchored_node_attachment_compare_and_set(
            make_type_id(NODE_TYPE_LABEL),
            atom_type(),
            MAX_REPLACEMENT_BYTES,
        ),
    )
}

/// One worldline holding one atom, its writer head, and the installed write.
pub struct AtomWorld {
    host: TrustedRuntimeHost,
    head: WriterHeadKey,
    installed: InstalledEchoOperation,
}

/// What Echo reports for one submission, and what the worldline now holds.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteReport {
    pub submission_id: String,
    /// `committed`, `pending`, `unknown`, `obstructed:<kind>` or `other`.
    pub outcome: String,
    pub receipt: Option<ReceiptFacts>,
    pub atom_hex: Option<String>,
    pub worldline_tick: u64,
    pub history_len: u64,
    pub tip_commit: Option<String>,
    pub state_root: String,
    pub pending_submissions: usize,
}

/// The receipt fields that bind it to a commit, and its canonical bytes.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReceiptFacts {
    pub posture: String,
    pub commit_id: String,
    pub state_root_before: String,
    pub state_root_after: String,
    pub worldline_tick_after: u64,
    pub committed_patch_digest: Option<String>,
    pub canonical_len: usize,
    pub canonical_sha256: String,
}

impl AtomWorld {
    /// Builds the worldline, opens the filesystem WAL at `wal` (recovering
    /// whatever it holds), and installs the write and its invocation policy.
    pub fn open(wal: &Path) -> HostResult<Self> {
        let node = target();
        let mut store = GraphStore::new(node.warp_id);
        store.insert_node(
            node.local_id,
            NodeRecord {
                ty: make_type_id(NODE_TYPE_LABEL),
            },
        );
        store.set_node_attachment(
            node.local_id,
            Some(AttachmentValue::Atom(AtomPayload::new(
                atom_type(),
                INITIAL_ATOM.to_vec().into(),
            ))),
        );
        let worldline_id = WorldlineId::from_bytes(label_digest(WORLDLINE_LABEL));
        let head = WriterHeadKey {
            worldline_id,
            head_id: make_head_id(HEAD_LABEL),
        };
        let mut runtime = WorldlineRuntime::new();
        runtime
            .register_worldline(
                worldline_id,
                WorldlineState::from_root_store(store, node.local_id)
                    .map_err(echo("worldline state"))?,
            )
            .map_err(echo("worldline"))?;
        runtime
            .register_writer_head(WriterHead::with_routing(
                head,
                PlaybackMode::Play,
                InboxPolicy::AcceptAll,
                None,
                true,
            ))
            .map_err(echo("writer head"))?;
        let engine_root = make_node_id(ENGINE_ROOT_LABEL);
        let mut engine_store = GraphStore::default();
        engine_store.insert_node(
            engine_root,
            NodeRecord {
                ty: make_type_id(ENGINE_ROOT_LABEL),
            },
        );
        let engine = EngineBuilder::new(engine_store, engine_root)
            .scheduler(SchedulerKind::Radix)
            .workers(1)
            .build();
        let mut host = TrustedRuntimeHost::new(runtime, engine).map_err(echo("host"))?;
        host.enable_runtime_wal(TrustedRuntimeWalConfig::filesystem(wal))
            .map_err(echo("runtime WAL"))?;
        let bytes = package().to_canonical_bytes().map_err(echo("package"))?;
        let policy = EchoOperationAdmissionPolicy::exact(
            echo_operation_package_id_v1(&bytes).as_hash(),
            COORDINATE,
            label_digest(AUTHORITY_PROFILE),
            budget(),
        );
        let admitted = host
            .admit_echo_operation_package(&policy, bytes)
            .map_err(echo("package admission"))?;
        let installed = host
            .install_admitted_echo_operation_package(admitted)
            .map_err(echo("package installation"))?;
        host.install_echo_operation_action_admission_policy_v1(
            EchoOperationInvocationAdmissionPolicy::new(
                label_digest(AUTHORITY_PROFILE),
                label_digest(AUTHORITY_GRANT),
                budget(),
            ),
        );
        Ok(Self {
            host,
            head,
            installed,
        })
    }

    /// Submits "replace `current` with `replacement`" as an Action. Echo
    /// acknowledges only after the acceptance is durable in the WAL.
    pub fn submit(&mut self, current: &[u8], replacement: &[u8]) -> HostResult<[u8; 32]> {
        let node = target();
        let basis = self
            .host
            .echo_operation_evaluation_basis_v1(
                self.head,
                echo_operation_anchored_node_application_basis_v1(node, atom_type(), current),
            )
            .map_err(echo("evaluation basis"))?;
        let invocation = EchoOperationInvocation::anchored_node_attachment_compare_and_set(
            self.installed.package_id(),
            self.installed.operation_coordinate(),
            basis,
            label_digest(AUTHORITY_GRANT),
            budget(),
            node,
            echo_operation_atom_value_digest_v1(atom_type(), current),
            replacement.to_vec(),
        )
        .to_canonical_bytes()
        .map_err(echo("invocation"))?;
        let envelope = echo_operation_action_envelope_v1(
            IngressTarget::ExactHead { key: self.head },
            invocation,
        )
        .map_err(echo("action envelope"))?;
        Ok(self
            .host
            .app()
            .submit_intent_with_runtime_wal_ack(envelope)
            .map_err(echo("durable submission"))?
            .submission_id)
    }

    /// One scheduler tick; returns how many steps it ran.
    pub fn tick(&mut self) -> HostResult<usize> {
        Ok(self.host.tick_once().map_err(echo("tick_once"))?.len())
    }

    /// The atom the target node holds now.
    pub fn atom(&self) -> Option<Vec<u8>> {
        let node = target();
        let state = self
            .host
            .runtime()
            .worldlines()
            .get(&self.head.worldline_id)?
            .state();
        match state
            .store(&node.warp_id)?
            .node_attachment(&node.local_id)?
        {
            AttachmentValue::Atom(atom) if atom.type_id == atom_type() => Some(atom.bytes.to_vec()),
            _ => None,
        }
    }

    /// Echo's outcome for `submission`, the receipt if it committed, and the
    /// worldline's history and state.
    pub fn report(&self, submission: &[u8; 32]) -> HostResult<WriteReport> {
        let worldline = self.head.worldline_id;
        let frontier = self
            .host
            .runtime()
            .worldlines()
            .get(&worldline)
            .ok_or_else(|| HostError::Observation("the worldline is missing".to_owned()))?;
        let provenance = self.host.provenance();
        let tip = provenance.tip_ref(worldline).map_err(echo("history tip"))?;
        let (outcome, receipt) = match self.host.echo_operation_action_outcome_v1(submission) {
            Some(EchoOperationActionOutcomeV1::Committed(receipt)) => {
                let bytes = receipt.to_canonical_bytes().map_err(echo("receipt"))?;
                let facts = ReceiptFacts {
                    posture: posture(receipt.terminal_posture()).to_owned(),
                    commit_id: hex::encode(receipt.commit_id()),
                    state_root_before: hex::encode(receipt.state_root_before()),
                    state_root_after: hex::encode(receipt.state_root_after()),
                    worldline_tick_after: receipt.worldline_tick_after().as_u64(),
                    committed_patch_digest: receipt.committed_patch_digest().map(hex::encode),
                    canonical_len: bytes.len(),
                    canonical_sha256: hex::encode(Sha256::digest(&bytes)),
                };
                ("committed".to_owned(), Some(facts))
            }
            Some(EchoOperationActionOutcomeV1::Obstructed(obstruction)) => {
                (format!("obstructed:{:?}", obstruction.kind()), None)
            }
            Some(_) => ("other".to_owned(), None),
            None => match self.host.runtime().observe_intent_outcome(submission) {
                IntentOutcomeObservation::UnknownSubmission { .. } => ("unknown".to_owned(), None),
                IntentOutcomeObservation::Pending { .. } => ("pending".to_owned(), None),
                _ => ("other".to_owned(), None),
            },
        };
        Ok(WriteReport {
            submission_id: hex::encode(submission),
            outcome,
            receipt,
            atom_hex: self.atom().map(hex::encode),
            worldline_tick: frontier.state().current_tick().as_u64(),
            history_len: provenance.len(worldline).map_err(echo("history length"))?,
            tip_commit: tip.map(|tip| hex::encode(tip.commit_hash)),
            state_root: hex::encode(frontier.state().state_root()),
            pending_submissions: self.host.runtime().pending_witnessed_submission_count(),
        })
    }
}

fn posture(posture: EchoOperationTerminalPostureV1) -> &'static str {
    match posture {
        EchoOperationTerminalPostureV1::Committed => "committed",
        EchoOperationTerminalPostureV1::NotCommittedBasisChanged => "basis-changed",
        EchoOperationTerminalPostureV1::NotCommittedInstallationUnavailable => {
            "installation-unavailable"
        }
        EchoOperationTerminalPostureV1::NotCommittedEvaluationAuthorityMismatch => {
            "evaluation-authority-mismatch"
        }
    }
}
