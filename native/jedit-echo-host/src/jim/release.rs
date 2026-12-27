//! Fixed, compiler-produced programs. Admission is the only consumer of their bytes.
use super::{Hash, Result, INVALID};
use crate::{
    effect_wire::{hash, Program},
    rope::schema,
};
use warp_core::{edict_pure::EvaluationLimits, fenced_realm::Genesis, *};

struct Bundle {
    entry: &'static [u8],
    stages: [&'static [u8]; 4],
    resolve: &'static [u8],
    request_name: &'static str,
    resolve_name: &'static str,
    total: u64,
    resolution: u64,
    sha256: &'static str,
}

// The compiler's tariff/3 bounds and digest cover each ordered release.
const LEAF: Bundle = Bundle {
    entry: include_bytes!("../../../../edict/jim/packages/request.cbor"),
    stages: [
        include_bytes!("../../../../edict/jim/packages/observe.cbor"),
        include_bytes!("../../../../edict/jim/packages/decide.cbor"),
        include_bytes!("../../../../edict/jim/packages/apply.cbor"),
        include_bytes!("../../../../edict/jim/packages/settle.cbor"),
    ],
    resolve: include_bytes!("../../../../edict/jim/packages/resolve.cbor"),
    request_name: "jim.application@1.request",
    resolve_name: "jim.application@1.resolve",
    total: 526_613 + 1_129_408 + 832_292 + 51_710_185_158 + 794_774,
    resolution: 70_587,
    sha256: "f2266304372aff2146a9c85566a6256d2b8283d9dac081a87aba8fa67f079f74",
};

const BRANCH: Bundle = Bundle {
    entry: include_bytes!("../../../../edict/jim/packages/branchRequest.cbor"),
    stages: [
        include_bytes!("../../../../edict/jim/packages/branchObserve.cbor"),
        include_bytes!("../../../../edict/jim/packages/branchDecide.cbor"),
        include_bytes!("../../../../edict/jim/packages/branchApply.cbor"),
        include_bytes!("../../../../edict/jim/packages/branchSettle.cbor"),
    ],
    resolve: include_bytes!("../../../../edict/jim/packages/branchResolve.cbor"),
    request_name: "jim.application@1.branchRequest",
    resolve_name: "jim.application@1.branchResolve",
    total: 538_058 + 1_911_545 + 420_819 + 326_332 + 345_218,
    resolution: 71_163,
    sha256: "550448ed9590279bc43f9730d9c6b0b1114e28fdbf2c0674764af61cc1fd5bc2",
};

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

fn verify(bundle: &Bundle) -> Result<()> {
    use sha2::{Digest, Sha256};
    let mut hash = Sha256::new();
    for component in [bundle.entry]
        .into_iter()
        .chain(bundle.stages)
        .chain([bundle.resolve])
    {
        hash.update(Sha256::digest(component));
    }
    if hex::encode(hash.finalize()) != bundle.sha256 {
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
    branched: bool,
) -> Result<(Genesis, Release)> {
    let bundle = if branched { BRANCH } else { LEAF };
    verify(&bundle)?;
    admit_sequence(realm, head, state, bundle)
}

fn admit_sequence(
    realm: Hash,
    head: WriterHeadKey,
    state: WorldlineState,
    bundle: Bundle,
) -> Result<(Genesis, Release)> {
    let root = state.root();
    let graph = state.store(&root.warp_id).ok_or(INVALID)?.clone();
    let engine = EngineBuilder::new(graph, root.local_id).build();
    let host = TrustedRuntimeHost::new(WorldlineRuntime::new(), engine).map_err(|_| INVALID)?;
    let authority = hash(b"echo:operation-profile:v1\0", b"jedit.text.authority/v2");
    let sequence = policy(bundle.entry, bundle.request_name, authority, bundle.total)
        .with_effect_sequence(bundle.stages.map(pin))
        .map_err(|_| RELEASE_ERROR)?;
    let candidate = host
        .admit_echo_operation_package(&sequence, bundle.entry.to_vec())
        .map_err(|_| RELEASE_ERROR)?;
    let terminal = policy(
        bundle.resolve,
        bundle.resolve_name,
        authority,
        bundle.resolution,
    );
    let resolver = host
        .admit_echo_operation_package(&terminal, bundle.resolve.to_vec())
        .map_err(|_| RELEASE_ERROR)?;
    let id = sequence.identity();
    let grant = hash(
        b"jim:terminal-grant:v1\0",
        &[realm, id, terminal.identity()].concat(),
    );
    let release = Release {
        id,
        request: program(&candidate, grant, bundle.total),
        resolver: program(&resolver, grant, bundle.resolution),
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

#[cfg(test)]
pub(super) fn branch_packages() -> [&'static [u8]; 6] {
    let [observe, decide, apply, settle] = BRANCH.stages;
    [BRANCH.entry, observe, decide, apply, settle, BRANCH.resolve]
}
