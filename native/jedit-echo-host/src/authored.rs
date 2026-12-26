//! Admit the pinned operation once per product runtime.
use crate::{
    error::{HostError, HostResult},
    rope::{
        edit_schedule::{edit_schedule, encode_input, ScheduleEdit, ScheduleTypes},
        schema,
    },
};
use echo_edict_canonical::{
    decode_canonical_cbor_v1 as decode, encode_canonical_cbor_v1 as encode, CanonicalValueV1 as V,
};
use sha2::{Digest, Sha256};
use warp_core::{edict_pure::EvaluationLimits, *};
type Hash = [u8; 32];
const PACKAGE: &[u8] =
    include_bytes!("../tests/fixtures/replace-range-candidate/executable-operation-package.cbor");

/// The echo#1123 ceilings, as explicit configuration of the admission policy.
const CEILING_STEPS: u64 = 1 << 29;
const CEILING_ALLOCATED_BYTES: u64 = 256 * 1024 * 1024;
const TARIFF: &str = "ambyte-tariff/3";
/// The package's `effect_profile` bound `U` in tariff/3 units; the semantic
/// budget covers it exactly.
const SEMANTIC_UNITS: u64 = 51_739_957_024;
const MAX_RANGE_EDGES: u64 = 256;

fn hash(domain: &[u8], bytes: &[u8]) -> Hash {
    let mut hasher = blake3::Hasher::new();
    hasher.update(domain);
    hasher.update(&(bytes.len() as u64).to_le_bytes());
    hasher.update(bytes);
    hasher.finalize().into()
}

fn t(value: &str) -> V {
    V::Text(value.to_owned())
}

fn map(fields: Vec<(&str, V)>) -> V {
    V::Map(fields.into_iter().map(|(k, v)| (t(k), v)).collect())
}

fn b(bytes: impl AsRef<[u8]>) -> V {
    V::Bytes(bytes.as_ref().to_vec())
}
fn invalid() -> HostError {
    HostError::Echo("invalid authored ReplaceRange package".into())
}
fn echo(e: impl std::fmt::Debug) -> HostError {
    HostError::Echo(format!("ReplaceRange: {e:?}"))
}
fn field<'a>(v: &'a V, key: &str) -> HostResult<&'a V> {
    let V::Map(entries) = v else {
        return Err(invalid());
    };
    entries
        .iter()
        .find(|(k, _)| *k == t(key))
        .map(|(_, v)| v)
        .ok_or_else(invalid)
}
fn int(v: &V) -> HostResult<u64> {
    let V::Integer(n) = v else {
        return Err(invalid());
    };
    u64::try_from(*n).map_err(|_| invalid())
}
/// What the package declares: coordinate, authority profile and budget.
pub(crate) struct Declared {
    #[cfg(test)]
    pub(crate) submission: std::cell::Cell<Option<Hash>>,
    #[cfg(test)]
    pub(crate) refusal: std::cell::Cell<Option<EchoOperationInvocationAdmissionErrorKind>>,
    grant: Hash,
    digest: String,
    coordinate: String,
    authority: Hash,
    budget: EchoOperationBudgetV1,
    identity: Hash,
}

fn declared() -> HostResult<Declared> {
    let package = decode(PACKAGE).map_err(echo)?;
    let V::Text(coordinate) = field(&package, "operation_coordinate")? else {
        return Err(invalid());
    };
    let V::Bytes(authority) = field(&package, "authority_profile_identity")? else {
        return Err(invalid());
    };
    let ceiling = field(&package, "budget_ceiling")?;
    Ok(Declared {
        #[cfg(test)]
        submission: std::cell::Cell::default(),
        #[cfg(test)]
        refusal: std::cell::Cell::default(),
        grant: hash(b"jim:product-edit-grant:v1", PACKAGE),
        digest: hex::encode(Sha256::digest(PACKAGE)),
        coordinate: coordinate.clone(),
        authority: authority.clone().try_into().map_err(|_| invalid())?,
        budget: EchoOperationBudgetV1::new(
            int(field(ceiling, "steps")?)?,
            int(field(ceiling, "read_bytes")?)?,
            int(field(ceiling, "write_bytes")?)?,
        ),
        identity: warp_core::echo_operation_package_id_v1(PACKAGE).as_hash(),
    })
}

fn limits() -> EvaluationLimits {
    EvaluationLimits {
        max_package_bytes: 2 * 1024 * 1024,
        max_input_bytes: 65_536,
        max_steps: CEILING_STEPS,
        max_allocated_bytes: CEILING_ALLOCATED_BYTES,
        max_output_bytes: 4096,
    }
}

pub(crate) fn install(host: &mut TrustedRuntimeHost) -> HostResult<Declared> {
    let declared = declared()?;
    if declared.digest
        != include_str!(
            "../tests/fixtures/replace-range-candidate/executable-operation-package.sha256"
        )
        .trim()
    {
        return Err(invalid());
    }
    let policy = EchoOperationAdmissionPolicy::exact(
        declared.identity,
        &declared.coordinate,
        declared.authority,
        declared.budget,
    )
    .with_effect_host_policy(EchoOperationEffectHostPolicyV1::new(
        MAX_RANGE_EDGES,
        schema::node("Buffer"),
        limits(),
    ));
    let package = host
        .admit_echo_operation_package(&policy, PACKAGE.to_vec())
        .map_err(echo)?;
    host.install_admitted_echo_operation_package(package)
        .map_err(echo)?;
    host.install_echo_operation_action_admission_policy_v1(
        EchoOperationInvocationAdmissionPolicy::new(
            declared.authority,
            declared.grant,
            declared.budget,
        ),
    );
    Ok(declared)
}
fn input(store: &GraphStore, edit: ScheduleEdit<'_>) -> HostResult<Vec<u8>> {
    if !schema::is(store, edit.buffer_id, "Buffer") {
        return Err(HostError::InvalidRequest(
            "edit requires schema-2 buffer".into(),
        ));
    }
    if edit.end_byte.checked_sub(edit.start_byte) == Some(edit.replacement.len() as u64) {
        let selected = crate::rope::read_window(
            store,
            edit.buffer_id,
            edit.basis_head_id,
            edit.start_byte,
            edit.end_byte,
            edit.replacement.len() as u64,
        )?;
        if selected.text.as_bytes() == edit.replacement {
            return Err(HostError::InvalidRequest("replace range is a no-op".into()));
        }
    }
    let types = ScheduleTypes {
        leaf: schema::node("Leaf"),
        branch: schema::node("Branch"),
        root: schema::edge("root"),
        left: schema::edge("left"),
        right: schema::edge("right"),
    };
    let schedule = edit_schedule(store, types, &edit)
        .map_err(|e| HostError::InvalidRequest(format!("edit schedule: {e:?}")))?;
    Ok(encode_input(store.warp_id(), &edit, &schedule))
}
impl Declared {
    fn application(input: &[u8]) -> EchoOperationApplicationBasisV1 {
        EchoOperationApplicationBasisV1::new(
            hash(
                b"echo:operation-profile:v1\0",
                b"echo.operation.basis.edict-effect/v1",
            ),
            hash(b"echo:operation-edict-effect-basis:v1\0", input),
        )
    }

    fn invocation(
        &self,
        host: &TrustedRuntimeHost,
        head: WriterHeadKey,
        input: &[u8],
    ) -> HostResult<Vec<u8>> {
        let basis = host
            .echo_operation_evaluation_basis_v1(head, Self::application(input))
            .map_err(echo)?;
        let app = basis.application_basis();
        let budget = self.budget;
        let mut fields = vec![
            ("schema", t("echo.operation-invocation/v1")),
            ("kind", t("edict-effect-program/v1")),
            ("package_id", b(self.identity)),
            ("operation_coordinate", t(&self.coordinate)),
            ("authority_grant_identity", b(self.grant)),
            (
                "delegated_budget",
                map(vec![
                    ("steps", V::Integer(budget.steps().into())),
                    ("read_bytes", V::Integer(budget.read_bytes().into())),
                    ("write_bytes", V::Integer(budget.write_bytes().into())),
                ]),
            ),
            ("application_input_bytes", V::Bytes(input.to_vec())),
            (
                "evaluation_basis",
                map(vec![
                    ("worldline_id", b(head.worldline_id.as_bytes())),
                    ("head_id", b(head.head_id.as_bytes())),
                    (
                        "worldline_tick",
                        V::Integer(basis.worldline_tick().as_u64().into()),
                    ),
                    (
                        "commit_global_tick",
                        basis
                            .commit_global_tick()
                            .map_or(V::Null, |tick| V::Integer(tick.as_u64().into())),
                    ),
                    ("state_root", b(basis.state_root())),
                    ("commit_id", b(basis.commit_id())),
                    (
                        "application_basis_schema_identity",
                        b(app.schema_identity()),
                    ),
                    ("application_basis_value_identity", b(app.value_identity())),
                ]),
            ),
        ];
        {
            fields.push((
                "semantic_budget",
                map(vec![
                    ("tariff", t(TARIFF)),
                    ("units", V::Integer(SEMANTIC_UNITS.into())),
                ]),
            ));
        }
        encode(&map(fields)).map_err(echo)
    }
    /// Stage a typed edit on this host. The scheduler settles all staged edits at tick time.
    fn submit(
        &self,
        host: &mut TrustedRuntimeHost,
        head: WriterHeadKey,
        edit: ScheduleEdit<'_>,
    ) -> HostResult<Hash> {
        let state = host
            .runtime()
            .worldlines()
            .get(&head.worldline_id)
            .ok_or_else(invalid)?
            .state();
        let store = state.store(&state.root().warp_id).ok_or_else(invalid)?;
        let basis = crate::rope::buffer_snapshot(store, edit.buffer_id)?;
        if basis.head_id != edit.basis_head_id
            || edit.start_byte > edit.end_byte
            || edit.end_byte > basis.byte_length
        {
            return Err(HostError::InvalidRequest(
                "invalid edit basis or range".into(),
            ));
        }
        let payload = input(store, edit)?;
        self.stage(host, head, &payload)
    }
    fn stage(
        &self,
        host: &mut TrustedRuntimeHost,
        head: WriterHeadKey,
        input: &[u8],
    ) -> HostResult<Hash> {
        let bytes = self.invocation(host, head, input)?;
        let policy =
            EchoOperationInvocationAdmissionPolicy::new(self.authority, self.grant, self.budget);
        let admission = host.admit_echo_operation_invocation(&policy, &bytes);
        #[cfg(test)]
        self.refusal
            .set(admission.as_ref().err().map(|error| error.kind()));
        admission.map_err(echo)?;
        let envelope =
            echo_operation_action_envelope_v1(IngressTarget::ExactHead { key: head }, bytes)
                .map_err(echo)?;
        let id = host
            .app()
            .submit_intent_with_runtime_wal_ack(envelope)
            .map_err(echo)?
            .submission_id;
        #[cfg(test)]
        self.submission.set(Some(id));
        Ok(id)
    }
    pub(crate) fn apply(
        &self,
        host: &mut TrustedRuntimeHost,
        head: WriterHeadKey,
        edit: ScheduleEdit<'_>,
    ) -> HostResult<(IntentOutcomeReceipt, String)> {
        let id = self.submit(host, head, edit)?;
        host.tick_once().map_err(echo)?;
        let Some(EchoOperationActionOutcomeV1::Effect(effect)) =
            host.echo_operation_action_outcome_v1(&id)
        else {
            return Err(HostError::IntentNotApplied(
                "missing authored outcome".into(),
            ));
        };
        let EchoOperationEffectArmV1::Committed { .. } = effect.arm() else {
            return Err(HostError::IntentNotApplied(format!(
                "authored obstruction: {:?}",
                effect.arm()
            )));
        };
        let Some(EchoOperationActionCoordinateV1::Commit(commit)) = effect.coordinate() else {
            return Err(invalid());
        };
        let tip = host
            .provenance()
            .tip_ref(head.worldline_id)
            .map_err(echo)?
            .ok_or_else(invalid)?;
        if commit.commit_id() != tip.commit_hash {
            return Err(invalid());
        }
        match host.app().observe_intent_outcome(&id) {
            IntentOutcome::Applied { receipt, .. } if receipt.commit_hash == tip.commit_hash => {
                Ok((*receipt, self.digest.clone()))
            }
            _ => Err(HostError::IntentNotApplied(
                "missing matching receipt".into(),
            )),
        }
    }
}
pub(crate) fn history_buffer(intent: &[u8]) -> Option<Hash> {
    let invocation = EchoOperationInvocation::from_canonical_bytes(intent).ok()?;
    if invocation.package_id() != echo_operation_package_id_v1(PACKAGE) {
        return None;
    }
    let input = decode(invocation.application_input_bytes()?).ok()?;
    let V::Bytes(buffer) = field(&input, "bufferId").ok()? else {
        return None;
    };
    buffer.as_slice().try_into().ok()
}
