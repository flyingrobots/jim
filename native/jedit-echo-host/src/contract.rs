use echo_registry_api::ContractArtifactVerificationPolicy;
use std::cell::RefCell;

use echo_wasm_abi::codec::Decode;
use warp_core::{
    AttachmentValue, ContractMutationHandler, ContractPackageIdentity,
    ContractQueryObserverContext, ContractQueryObserverError, ContractQueryObserverResult,
    ExecutionGraphView, Footprint, GraphView, InstalledContractPackage, NodeId, NodeRecord,
    TickDelta, WarpId,
};

use crate::generated::contract::__echo_wesley_generated::{
    CreateBufferWorldlineVars, DeclareCheckpointVars, TextWindowVars,
};
use crate::generated::contract::{
    create_buffer_worldline_contract_rule,
    create_buffer_worldline_contract_runtime_ingress_footprint,
    create_buffer_worldline_contract_vars, declare_checkpoint_contract_rule,
    declare_checkpoint_contract_runtime_ingress_footprint, declare_checkpoint_contract_vars,
    text_window_query_observer, CONTRACT_HOST_HELPER_API_VERSION, ECHO_CONTRACT_ABI_VERSION,
    GENERATED_RUST_ARTIFACT_HASH, OP_CREATE_BUFFER_WORLDLINE, OP_DECLARE_CHECKPOINT, REGISTRY,
    REGISTRY_VERSION, SCHEMA_SHA256, WESLEY_GENERATOR_VERSION,
};
use crate::identity::parse_node_id;
use crate::import_anchor::{plan_import_anchor, AnchorPlan, ImportHostBasis};
use crate::records::CheckpointReason;
use crate::rope::{plan_checkpoint, read_window, GraphFacts};

const PACKAGE_NAME: &str = "jedit-echo-text";
const PACKAGE_VERSION: &str = "0.1.0-wesley-compat";
const CHECKPOINT_REASON_MANUAL_SAVE: &str = "manual-save";
const CHECKPOINT_REASON_AUTOSAVE: &str = "autosave";
const CHECKPOINT_REASON_RETENTION_BOUNDARY: &str = "retention-boundary";
const CHECKPOINT_REASON_EXPORT: &str = "export";
const CHECKPOINT_REASON_IMPORT: &str = "import";
const IMPORT_HOST_BASIS_FILE: &str = "file";
const IMPORT_HOST_BASIS_MISSING: &str = "missing";

pub fn installed_package() -> InstalledContractPackage<'static> {
    InstalledContractPackage {
        identity: ContractPackageIdentity {
            package_name: PACKAGE_NAME,
            package_version: PACKAGE_VERSION,
            artifact_hash_hex: GENERATED_RUST_ARTIFACT_HASH,
        },
        registry: &REGISTRY,
        verification_policy: ContractArtifactVerificationPolicy {
            echo_abi_version: ECHO_CONTRACT_ABI_VERSION,
            codec_id: crate::generated::contract::CODEC_ID,
            registry_version: REGISTRY_VERSION,
            schema_sha256_hex: SCHEMA_SHA256,
            wesley_generator_version: WESLEY_GENERATOR_VERSION,
            helper_api_version: CONTRACT_HOST_HELPER_API_VERSION,
            footprint_certificates: &[],
            require_mutation_footprint_certificates: false,
        },
        mutation_handlers: vec![
            ContractMutationHandler {
                op_id: OP_CREATE_BUFFER_WORLDLINE,
                rule: create_buffer_worldline_contract_rule(
                    create_buffer_executor,
                    create_buffer_footprint,
                ),
            },
            ContractMutationHandler {
                op_id: OP_DECLARE_CHECKPOINT,
                rule: declare_checkpoint_contract_rule(
                    declare_checkpoint_executor,
                    declare_checkpoint_footprint,
                ),
            },
        ],
        inverse_handlers: vec![],
        query_observers: vec![text_window_query_observer(observe_text_window)],
    }
}

fn create_buffer_executor(
    view: &mut ExecutionGraphView<'_, '_>,
    scope: &NodeId,
    delta: &mut TickDelta,
) {
    let Some(vars) = create_buffer_worldline_contract_vars(view, scope) else {
        return;
    };
    if let Ok((plan, anchor)) = create_plan(&ObservedGraph::new(view), vars) {
        plan.emit(delta);
        anchor.emit(delta);
    }
}

fn create_buffer_footprint(view: GraphView<'_>, scope: &NodeId) -> Footprint {
    let mut footprint = create_buffer_worldline_contract_runtime_ingress_footprint(view, scope);
    if let Some(vars) =
        footprint_vars::<CreateBufferWorldlineVars>(view, scope, OP_CREATE_BUFFER_WORLDLINE)
    {
        if let Ok((plan, anchor)) = create_plan(&view, vars) {
            plan.extend_footprint(&mut footprint);
            anchor.extend_footprint(&mut footprint);
        }
    }
    footprint
}

fn create_plan<T: GraphFacts>(
    view: &T,
    vars: CreateBufferWorldlineVars,
) -> crate::error::HostResult<(crate::rope::schema::Seed, AnchorPlan)> {
    let host_basis = import_host_basis(
        &vars.input.importHostBasis,
        vars.input.importSha256.as_deref(),
        vars.input.importByteLength,
    )?;
    let projection_path = vars.input.projectionPath;
    let plan = crate::rope::schema::seed(
        view,
        &vars.input.bufferKey,
        &vars.input.initialText,
        projection_path.as_deref(),
        &host_basis,
    )?;
    let anchor = plan_import_anchor(
        view,
        plan.buffer_id,
        plan.head_id,
        projection_path,
        host_basis,
    )?;
    Ok((plan, anchor))
}

/// Decodes the create input's import basis. A file basis needs both its
/// digest and length; a missing basis carries neither.
fn import_host_basis(
    kind: &str,
    sha256: Option<&str>,
    byte_length: Option<i32>,
) -> crate::error::HostResult<ImportHostBasis> {
    match (kind, sha256, byte_length) {
        (IMPORT_HOST_BASIS_MISSING, None, None) => Ok(ImportHostBasis::Missing),
        (IMPORT_HOST_BASIS_FILE, Some(sha256), Some(byte_length)) => Ok(ImportHostBasis::File {
            sha256: crate::protocol::parse_sha256(sha256)?,
            byte_length: non_negative(byte_length, "importByteLength")?,
        }),
        _ => Err(crate::error::HostError::InvalidRequest(format!(
            "import basis {kind} does not match its digest fields"
        ))),
    }
}

/// Encodes an import basis as the create input's flat fields.
pub fn generated_import_host_basis(
    basis: &ImportHostBasis,
) -> crate::error::HostResult<(String, Option<String>, Option<i32>)> {
    match basis {
        ImportHostBasis::Missing => Ok((IMPORT_HOST_BASIS_MISSING.to_owned(), None, None)),
        ImportHostBasis::File {
            sha256,
            byte_length,
        } => Ok((
            IMPORT_HOST_BASIS_FILE.to_owned(),
            Some(hex::encode(sha256)),
            Some(i32::try_from(*byte_length).map_err(|_| {
                crate::error::HostError::InvalidRequest(
                    "importByteLength exceeds the v1 contract bound".to_owned(),
                )
            })?),
        )),
    }
}

fn declare_checkpoint_executor(
    view: &mut ExecutionGraphView<'_, '_>,
    scope: &NodeId,
    delta: &mut TickDelta,
) {
    let Some(vars) = declare_checkpoint_contract_vars(view, scope) else {
        return;
    };
    if let Ok(plan) = declare_checkpoint_plan(&ObservedGraph::new(view), vars) {
        plan.emit(delta);
    }
}

fn declare_checkpoint_footprint(view: GraphView<'_>, scope: &NodeId) -> Footprint {
    let mut footprint = declare_checkpoint_contract_runtime_ingress_footprint(view, scope);
    if let Some(vars) = footprint_vars::<DeclareCheckpointVars>(view, scope, OP_DECLARE_CHECKPOINT)
    {
        if let Ok(plan) = declare_checkpoint_plan(&view, vars) {
            plan.extend_footprint(&mut footprint);
        }
    }
    footprint
}

fn declare_checkpoint_plan<T: GraphFacts>(
    view: &T,
    vars: DeclareCheckpointVars,
) -> crate::error::HostResult<crate::rope::CheckpointPlan> {
    plan_checkpoint(
        view,
        parse_node_id(&vars.input.bufferId)?,
        parse_node_id(&vars.input.basisHeadId)?,
        checkpoint_reason(&vars.input.reason)?,
    )
}

/// Decodes a mutation's generated vars for footprint computation, which runs
/// over Echo's unrecorded `GraphView` before execution.
fn footprint_vars<T: Decode>(view: GraphView<'_>, scope: &NodeId, op_id: u32) -> Option<T> {
    let vars = warp_core::eint_vars_for_op(view, scope, op_id)?;
    echo_wasm_abi::codec::decode_from_bytes(vars).ok()
}

/// Graph facts read through Echo's recording execution view, so every fact an
/// executor's plan reads is part of that execution's observed footprint.
struct ObservedGraph<'view, 'store, 'frame>(RefCell<&'view mut ExecutionGraphView<'store, 'frame>>);

impl<'view, 'store, 'frame> ObservedGraph<'view, 'store, 'frame> {
    fn new(view: &'view mut ExecutionGraphView<'store, 'frame>) -> Self {
        Self(RefCell::new(view))
    }
}

impl GraphFacts for ObservedGraph<'_, '_, '_> {
    fn child(&self, id: NodeId, ty: warp_core::TypeId) -> Option<NodeId> {
        self.0
            .borrow_mut()
            .edges_from(&id)
            .find(|e| e.ty == ty)
            .map(|e| e.to)
    }
    fn warp_id(&self) -> WarpId {
        self.0.borrow().warp_id()
    }

    fn node(&self, id: &NodeId) -> Option<&NodeRecord> {
        self.0.borrow_mut().node(id)
    }

    fn attachment(&self, id: &NodeId) -> Option<&AttachmentValue> {
        self.0.borrow_mut().node_attachment(id)
    }
}

fn checkpoint_reason(reason: &str) -> crate::error::HostResult<CheckpointReason> {
    match reason {
        CHECKPOINT_REASON_MANUAL_SAVE => Ok(CheckpointReason::ManualSave),
        CHECKPOINT_REASON_AUTOSAVE => Ok(CheckpointReason::Autosave),
        CHECKPOINT_REASON_RETENTION_BOUNDARY => Ok(CheckpointReason::RetentionBoundary),
        CHECKPOINT_REASON_EXPORT => Ok(CheckpointReason::Export),
        CHECKPOINT_REASON_IMPORT => Ok(CheckpointReason::Import),
        unsupported => Err(crate::error::HostError::InvalidRequest(format!(
            "unsupported checkpoint reason: {unsupported}"
        ))),
    }
}

pub fn generated_checkpoint_reason(reason: CheckpointReason) -> &'static str {
    match reason {
        CheckpointReason::ManualSave => CHECKPOINT_REASON_MANUAL_SAVE,
        CheckpointReason::Autosave => CHECKPOINT_REASON_AUTOSAVE,
        CheckpointReason::RetentionBoundary => CHECKPOINT_REASON_RETENTION_BOUNDARY,
        CheckpointReason::Export => CHECKPOINT_REASON_EXPORT,
        CheckpointReason::Import => CHECKPOINT_REASON_IMPORT,
    }
}

fn observe_text_window(
    context: &ContractQueryObserverContext<'_>,
    vars: TextWindowVars,
) -> Result<ContractQueryObserverResult, ContractQueryObserverError> {
    let frontier = context
        .runtime
        .worldlines()
        .get(&context.resolved.worldline_id)
        .ok_or_else(|| observer_error("resolved worldline is unavailable"))?;
    let state = frontier.state();
    let store = state
        .store(&state.root().warp_id)
        .ok_or_else(|| observer_error("resolved worldline root store is unavailable"))?;
    let projection = read_window(
        store,
        parse_node_id(&vars.input.bufferId).map_err(observer_host_error)?,
        parse_node_id(&vars.input.basisHeadId).map_err(observer_host_error)?,
        non_negative(vars.input.startByte, "startByte").map_err(observer_host_error)?,
        non_negative(vars.input.endByte, "endByte").map_err(observer_host_error)?,
        non_negative(vars.input.maxBytes, "maxBytes").map_err(observer_host_error)?,
    )
    .map_err(observer_host_error)?;
    let bytes = serde_json::to_vec(&projection)
        .map_err(|error| observer_error(format!("encode text window: {error}")))?;
    Ok(ContractQueryObserverResult::complete(bytes))
}

fn non_negative(value: i32, field: &str) -> crate::error::HostResult<u64> {
    u64::try_from(value).map_err(|_| {
        crate::error::HostError::InvalidRequest(format!("{field} must be non-negative"))
    })
}

fn observer_host_error(error: crate::error::HostError) -> ContractQueryObserverError {
    observer_error(error.to_string())
}

fn observer_error(message: impl Into<String>) -> ContractQueryObserverError {
    ContractQueryObserverError::failed(crate::generated::contract::OP_TEXT_WINDOW, message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checkpoint_reason_scalar_has_an_exact_native_domain() {
        let supported = [
            (CHECKPOINT_REASON_MANUAL_SAVE, CheckpointReason::ManualSave),
            (CHECKPOINT_REASON_AUTOSAVE, CheckpointReason::Autosave),
            (
                CHECKPOINT_REASON_RETENTION_BOUNDARY,
                CheckpointReason::RetentionBoundary,
            ),
            (CHECKPOINT_REASON_EXPORT, CheckpointReason::Export),
            (CHECKPOINT_REASON_IMPORT, CheckpointReason::Import),
        ];

        for (encoded, reason) in supported {
            assert_eq!(
                checkpoint_reason(encoded).expect("reason should decode"),
                reason
            );
            assert_eq!(generated_checkpoint_reason(reason), encoded);
        }

        assert!(matches!(
            checkpoint_reason("initial"),
            Err(crate::error::HostError::InvalidRequest(_))
        ));
    }
}
