//! Fixed, compiler-produced programs. Admission is the only consumer of their bytes.
use super::{Hash, Result, INVALID};
use crate::{
    effect_wire::{hash, Program},
    rope::schema,
};
use warp_core::{edict_pure::EvaluationLimits, fenced_realm::Genesis, *};

const ENTRY: &[u8] = include_bytes!("../../../../edict/jim/packages/request.cbor");
const STAGES: [&[u8]; 4] = [
    include_bytes!("../../../../edict/jim/packages/observe.cbor"),
    include_bytes!("../../../../edict/jim/packages/decide.cbor"),
    include_bytes!("../../../../edict/jim/packages/apply.cbor"),
    include_bytes!("../../../../edict/jim/packages/settle.cbor"),
];
const RESOLVE: &[u8] = include_bytes!("../../../../edict/jim/packages/resolve.cbor");
const STEPS: u64 = 1 << 29;
const IO_BYTES: u64 = 4 << 20;
const MAX_RANGE_EDGES: u64 = 256;
const RELEASE_ERROR: &str = "invalid-release";

pub(super) struct Release {
    pub id: Hash,
    pub request: Program,
    pub resolver: Program,
}

fn pin(bytes: &[u8]) -> (Hash, Vec<u8>) {
    (
        echo_operation_package_id_v1(bytes).as_hash(),
        bytes.to_vec(),
    )
}

// The compiler's tariff/3 bounds, checked as one fixed release.
const SEQUENCE_UNITS: u64 = 526_474 + 1_129_408 + 764_843 + 51_710_193_593 + 742_216;
const RESOLVE_UNITS: u64 = 70_587;
const SHA256: &str = "bbe6e7494117d5cbb51c537584f3e48bf9401cfffa10e6af25f99b06d2840317";

fn verify() -> Result<()> {
    use sha2::{Digest, Sha256};
    let mut hash = Sha256::new();
    for component in [ENTRY].into_iter().chain(STAGES).chain([RESOLVE]) {
        hash.update(Sha256::digest(component));
    }
    if hex::encode(hash.finalize()) != SHA256 {
        return Err(RELEASE_ERROR.into());
    }
    Ok(())
}

fn budget() -> EchoOperationBudgetV1 {
    EchoOperationBudgetV1::new(STEPS, IO_BYTES, IO_BYTES)
}

pub(super) fn policy(
    bytes: &[u8],
    coordinate: &str,
    authority: Hash,
    maximum: u64,
) -> EchoOperationAdmissionPolicy {
    let limits = EvaluationLimits {
        max_package_bytes: 2 << 20,
        max_input_bytes: 65_536,
        max_steps: STEPS,
        max_allocated_bytes: 256 << 20,
        max_output_bytes: 16_384,
    };
    EchoOperationAdmissionPolicy::exact(
        echo_operation_package_id_v1(bytes).as_hash(),
        coordinate,
        authority,
        budget(),
    )
    .with_maximum_effect_units(maximum)
    .with_effect_host_policy(EchoOperationEffectHostPolicyV1::new(
        MAX_RANGE_EDGES,
        schema::node("Buffer"),
        limits,
    ))
}

fn program(package: &AdmittedExecutableOperationPackage, grant: Hash, units: u64) -> Program {
    Program {
        grant,
        units,
        budget: budget(),
        identity: package.package_identity(),
        coordinate: package.package().operation_coordinate().to_owned(),
    }
}

pub(super) fn admit(
    realm: Hash,
    head: WriterHeadKey,
    state: WorldlineState,
) -> Result<(Genesis, Release)> {
    verify()?;
    admit_sequence(realm, head, state, STAGES, SEQUENCE_UNITS)
}

fn admit_sequence(
    realm: Hash,
    head: WriterHeadKey,
    state: WorldlineState,
    stages: [&[u8]; 4],
    total: u64,
) -> Result<(Genesis, Release)> {
    let root = state.root();
    let graph = state.store(&root.warp_id).ok_or(INVALID)?.clone();
    let engine = EngineBuilder::new(graph, root.local_id).build();
    let host = TrustedRuntimeHost::new(WorldlineRuntime::new(), engine).map_err(|_| INVALID)?;
    let authority = hash(b"echo:operation-profile:v1\0", b"jedit.text.authority/v2");
    let sequence = policy(ENTRY, "jim.application@1.request", authority, total)
        .with_effect_sequence(stages.map(pin))
        .map_err(|_| RELEASE_ERROR)?;
    let candidate = host
        .admit_echo_operation_package(&sequence, ENTRY.to_vec())
        .map_err(|_| RELEASE_ERROR)?;
    let resolution = RESOLVE_UNITS;
    let terminal = policy(RESOLVE, "jim.application@1.resolve", authority, resolution);
    let resolver = host
        .admit_echo_operation_package(&terminal, RESOLVE.to_vec())
        .map_err(|_| RELEASE_ERROR)?;
    let id = sequence.identity();
    let grant = hash(
        b"jim:terminal-grant:v1\0",
        &[realm, id, terminal.identity()].concat(),
    );
    let release = Release {
        id,
        request: program(&candidate, grant, total),
        resolver: program(&resolver, grant, resolution),
    };
    let admission = EchoOperationInvocationAdmissionPolicy::new(authority, grant, budget());
    Ok((
        Genesis {
            realm,
            head,
            state,
            admission,
            candidate,
            resolver,
        },
        release,
    ))
}

#[cfg(test)]
mod obstruction;
