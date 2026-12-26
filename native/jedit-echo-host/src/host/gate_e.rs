//! Gate E observes the native edit and tests both bypasses on real runtimes.
use super::*;
use crate::generated::contract::{
    __echo_wesley_generated::ReplaceRangeAsTickVars, pack_replace_range_as_tick_intent,
    ReplaceRangeAsTickInput, OP_REPLACE_RANGE_AS_TICK,
};
use serde_json::{json, Value};
use warp_core::EchoOperationInvocationAdmissionErrorKind;
use warp_core::{
    echo_operation_package_id_v1, EchoOperationActionCoordinateV1, EchoOperationActionOutcomeV1,
};

const PACKAGE: &[u8] = include_bytes!(
    "../../tests/fixtures/replace-range-candidate/executable-operation-package.cbor"
);
const INITIAL: &str = "abcabc";
const EXPECTED: &str = "abc!";
const INSERT: &str = "!";
const START: i32 = 3;
const END: i32 = 6;

fn open(host: &mut JeditEchoHost) -> BufferResponse {
    let HostResponse::Opened { buffer, .. } = host.handle(HostRequest::Open {
        request_id: 1,
        buffer_key: "gate-e".into(),
        initial_text: INITIAL.into(),
        projection_path: None,
        host_basis: HostBasis::Missing,
    }) else {
        panic!("open failed")
    };
    buffer
}

fn edit(buffer: &BufferResponse) -> HostRequest {
    HostRequest::Replace {
        request_id: 2,
        buffer_id: buffer.buffer_id.clone(),
        basis_head_id: buffer.head_id.clone(),
        start_byte: START.try_into().unwrap(),
        end_byte: END.try_into().unwrap(),
        insert_text: INSERT.into(),
    }
}

fn digest(host: &JeditEchoHost) -> String {
    hex::encode(host.store().unwrap().canonical_state_hash())
}

fn refuse_generated(host: &mut JeditEchoHost, buffer: &BufferResponse) -> Value {
    let intent = pack_replace_range_as_tick_intent(&ReplaceRangeAsTickVars {
        input: ReplaceRangeAsTickInput {
            bufferId: buffer.buffer_id.clone(),
            basisHeadId: buffer.head_id.clone(),
            startByte: START,
            endByte: END,
            insertText: INSERT.into(),
        },
    })
    .unwrap();
    let before = digest(host);
    let result = host.submit_generated_intent(intent, OP_REPLACE_RANGE_AS_TICK);
    let error = result.err().expect("legacy mutation succeeded");
    assert!(matches!(error, HostError::GeneratedOperationUnavailable(_)));
    let after = digest(host);
    assert_eq!(before, after);
    json!({"code": obstruction_code(&error), "before": before, "after": after})
}

fn refuse_uninstalled(mut product: JeditEchoHost) -> Value {
    // Keep Jim's declaration, but give it a fresh runtime with only compatibility handlers.
    let wal = tempfile::tempdir().unwrap();
    let (runtime, worldline) = runtime().unwrap();
    assert_eq!(product.worldline_id, worldline);
    let mut bare = TrustedRuntimeHost::new(runtime, empty_engine()).unwrap();
    bare.enable_runtime_wal(TrustedRuntimeWalConfig::filesystem(wal.path()))
        .unwrap();
    bare.register_contract_package(installed_package()).unwrap();
    product.host = bare;
    let buffer = open(&mut product);
    let before = digest(&product);
    let response = product.handle(edit(&buffer));
    let HostResponse::Obstructed { code, .. } = response else {
        panic!("{response:?}")
    };
    let reason = product.authored.refusal.take().expect("no refusal");
    assert_eq!(
        reason,
        EchoOperationInvocationAdmissionErrorKind::OperationUnavailable
    );
    assert!(product.authored.submission.get().is_none());
    let after = digest(&product);
    assert_eq!(before, after);
    json!({"code": code, "reason": format!("{reason:?}"), "before": before, "after": after})
}

#[test]
fn native_trace() {
    let wal = tempfile::tempdir().unwrap();
    let mut product = JeditEchoHost::open(wal.path()).unwrap();
    let buffer = open(&mut product);
    let legacy = refuse_generated(&mut product, &buffer);
    let before = digest(&product);
    let HostResponse::Applied {
        buffer: changed,
        package_sha256,
        receipt_id,
        commit_id,
        ..
    } = product.handle(edit(&buffer))
    else {
        panic!("edit failed")
    };
    let after = digest(&product);
    assert_ne!(before, after);
    let HostResponse::Observed {
        window,
        commit_hash,
        ..
    } = product.handle(HostRequest::Observe {
        request_id: 3,
        buffer_id: changed.buffer_id,
        basis_head_id: changed.head_id,
        start_byte: 0,
        end_byte: changed.byte_length,
        max_bytes: changed.byte_length,
    })
    else {
        panic!("read failed")
    };
    assert_eq!(window.text, EXPECTED);
    assert_eq!(commit_hash, commit_id);
    let operation = product
        .host
        .engine()
        .installed_echo_operation_package(echo_operation_package_id_v1(PACKAGE))
        .unwrap();
    let submission = product.authored.submission.take();
    let id = submission.expect("missing native invocation evidence");
    let Some(EchoOperationActionOutcomeV1::Effect(effect)) =
        product.host.echo_operation_action_outcome_v1(&id)
    else {
        panic!("no effect")
    };
    let Some(EchoOperationActionCoordinateV1::Commit(commit)) = effect.coordinate() else {
        panic!("no commit")
    };
    assert_eq!(hex::encode(commit.commit_id()), commit_id);
    let mut record = json!({
        "legacy": legacy,
        "coordinate": operation.operation_coordinate(),
        "packageSha256": package_sha256,
        "packageAdmission": hex::encode(operation.package_admission_id().as_hash()),
        "invocationAdmission": hex::encode(effect.invocation_admission_id().as_hash()),
        "invocation": hex::encode(effect.invocation_id()),
        "receipt": receipt_id, "commit": commit_id, "tip": commit_hash,
        "before": before, "after": after, "text": window.text,
    });
    record["missingPackage"] = refuse_uninstalled(product);
    println!("GATE_E {record}");
}
