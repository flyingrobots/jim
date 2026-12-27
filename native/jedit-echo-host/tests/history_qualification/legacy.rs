//! Schema-1 WAL producer for backward-compatibility tests only.
use super::worldline;
use echo_wasm_abi::codec::Decode;
use jedit_echo_host::{
    generated::contract::{
        __echo_wesley_generated::{CreateBufferWorldlineVars, ReplaceRangeAsTickVars},
        *,
    },
    identity::parse_node_id,
    import_anchor::{plan_import_anchor, AnchorPlan, ImportHostBasis},
    rope::{plan_create, plan_replace, GraphFacts},
};
use std::cell::RefCell;
use warp_core::*;

pub(super) fn package() -> InstalledContractPackage<'static> {
    let mut pkg = jedit_echo_host::contract::installed_package();
    pkg.mutation_handlers
        .retain(|h| h.op_id != OP_CREATE_BUFFER_WORLDLINE);
    pkg.mutation_handlers.extend([
        ContractMutationHandler {
            op_id: OP_CREATE_BUFFER_WORLDLINE,
            rule: create_buffer_worldline_contract_rule(
                create_buffer_executor,
                create_buffer_footprint,
            ),
        },
        ContractMutationHandler {
            op_id: OP_REPLACE_RANGE_AS_TICK,
            rule: replace_range_as_tick_contract_rule(
                replace_range_executor,
                replace_range_footprint,
            ),
        },
    ]);
    pkg
}
// Two authored invocations settled on successive ticks in this fixture.
// Keep the pre-cutover tied decisions for replay through the real host.
pub(super) fn seed(mut writer: TrustedRuntimeHost, keys: [&str; 2]) {
    for key in keys {
        create(&mut writer, key);
    }
}
fn create(host: &mut TrustedRuntimeHost, key: &str) {
    let bytes = pack_create_buffer_worldline_intent(&CreateBufferWorldlineVars {
        input: CreateBufferWorldlineInput {
            bufferKey: key.into(),
            initialText: "equal".into(),
            projectionPath: None,
            importHostBasis: "missing".into(),
            importSha256: None,
            importByteLength: None,
        },
    })
    .unwrap();
    let envelope = IngressEnvelope::local_intent(
        IngressTarget::DefaultWriter {
            worldline_id: worldline(),
        },
        make_intent_kind("echo.intent/eint-v1"),
        bytes,
    );
    let id = host
        .app()
        .submit_intent_with_runtime_wal_ack(envelope)
        .unwrap()
        .submission_id;
    host.admit_installed_contract_submission(id).unwrap();
    host.run_until_idle(4).unwrap();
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
) -> jedit_echo_host::error::HostResult<(jedit_echo_host::rope::MutationPlan, AnchorPlan)> {
    let host_basis = ImportHostBasis::Missing;
    let projection_path = vars.input.projectionPath;
    let plan = plan_create(
        view,
        &vars.input.bufferKey,
        &vars.input.initialText,
        projection_path.clone(),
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
fn replace_range_executor(
    view: &mut ExecutionGraphView<'_, '_>,
    scope: &NodeId,
    delta: &mut TickDelta,
) {
    let Some(vars) = replace_range_as_tick_contract_vars(view, scope) else {
        return;
    };
    if let Ok(plan) = replace_plan(&ObservedGraph::new(view), vars) {
        plan.emit(delta);
    }
}

fn replace_range_footprint(view: GraphView<'_>, scope: &NodeId) -> Footprint {
    let mut footprint = replace_range_as_tick_contract_runtime_ingress_footprint(view, scope);
    if let Some(vars) =
        footprint_vars::<ReplaceRangeAsTickVars>(view, scope, OP_REPLACE_RANGE_AS_TICK)
    {
        if let Ok(plan) = replace_plan(&view, vars) {
            plan.extend_footprint(&mut footprint);
        }
    }
    footprint
}

fn replace_plan<T: GraphFacts>(
    view: &T,
    vars: ReplaceRangeAsTickVars,
) -> jedit_echo_host::error::HostResult<jedit_echo_host::rope::MutationPlan> {
    plan_replace(
        view,
        parse_node_id(&vars.input.bufferId)?,
        parse_node_id(&vars.input.basisHeadId)?,
        non_negative(vars.input.startByte, "startByte")?,
        non_negative(vars.input.endByte, "endByte")?,
        &vars.input.insertText,
    )
}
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
fn non_negative(value: i32, field: &str) -> jedit_echo_host::error::HostResult<u64> {
    u64::try_from(value).map_err(|_| {
        jedit_echo_host::error::HostError::InvalidRequest(format!("{field} must be non-negative"))
    })
}
