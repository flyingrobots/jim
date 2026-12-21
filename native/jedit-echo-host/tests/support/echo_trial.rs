//! RFC 0002 physical probe. The retained package accepts a seeded graph, two
//! authored edits on one head and a fixed grant. It has no portable import.
use super::*;
use sha2::{Digest, Sha256};
use warp_core::{echo_operation_action_envelope_v1, IngressEnvelope};
use warp_core::{EchoOperationActionCoordinateV1 as Coordinate, EchoOperationEffectArmV1 as Arm};

struct Race {
    submissions: [Hash; 2],
    decided: [EchoOperationActionOutcomeV1; 2],
    recovered: [EchoOperationActionOutcomeV1; 2],
    before: Basis,
    committed: Basis,
    settled: Basis,
    after_retry: Basis,
    winner_text: Vec<u8>,
    recovered_text: Vec<u8>,
    redelivered: [Hash; 2],
}

#[test]
fn overlapping_actions_recover_one_edit_and_both_terminal_outcomes() {
    let race = observe_race().expect("both original Echo decisions must be recoverable");
    let [winner, loser] = &race.decided;
    let (
        EchoOperationActionOutcomeV1::Effect(applied),
        EchoOperationActionOutcomeV1::Effect(stale),
    ) = (winner, loser)
    else {
        panic!("two authored effect decisions required");
    };
    assert!(matches!(applied.arm(), Arm::Committed { .. }));
    let Some(Coordinate::Commit(commit)) = applied.coordinate() else {
        panic!("winner must identify its commit");
    };
    assert_eq!(commit.commit_id(), race.committed.1);
    assert_eq!(race.committed.2, race.before.2 + 1);
    assert_ne!(race.committed.0, race.before.0);
    assert!(matches!(stale.arm(), Arm::RefusedStale { .. }));
    assert_eq!(stale.charge().units(), 0);
    assert_eq!(race.recovered, race.decided);
    // The refusal has an evidence tick, while the document stays put (M4).
    assert_eq!(race.settled.2, race.committed.2 + 1);
    assert_eq!(race.settled.0, race.committed.0);
    assert_ne!(race.settled.1, race.committed.1);
    assert_eq!(race.after_retry, race.settled);
    assert_eq!(race.redelivered, race.submissions);
    assert_eq!(race.recovered_text, race.winner_text);
}

const BASIS_TEXT: &[u8] = b"hello world";

// Use an authored insertion into the pre-existing empty buffer. This is a
// physical control, not an import under the trial's application authority.
fn seed(proof: &mut Proof, fixture: &Case) -> NodeId {
    let edit = Edit {
        replacement: BASIS_TEXT.to_vec(),
        ..fixture.edit()
    };
    let input = fixture.input("seed", &proof.store(), &edit);
    let id = proof.submit("seed", &input);
    assert!(matches!(proof.host.echo_operation_action_outcome_v1(&id),
        Some(EchoOperationActionOutcomeV1::Effect(result)) if matches!(result.arm(), Arm::Committed { .. })));
    let store = proof.store();
    assert_eq!(fixture.rope_text(&store), BASIS_TEXT);
    fixture.canonical_head(&store)
}

fn freeze(proof: &Proof, fixture: &Case, head: NodeId, replacement: &[u8]) -> IngressEnvelope {
    let edit = Edit {
        basis_head: head,
        start: 6,
        end: 11,
        replacement: replacement.to_vec(),
    };
    let input = fixture.input("competitor", &proof.store(), &edit);
    let bytes = proof.invocation(&input);
    let policy = EchoOperationInvocationAdmissionPolicy::new(
        proof.declared.authority,
        GRANT,
        proof.declared.budget,
    );
    proof
        .host
        .admit_echo_operation_invocation(&policy, &bytes)
        .expect("valid before release");
    echo_operation_action_envelope_v1(IngressTarget::ExactHead { key: proof.head }, bytes)
        .expect("canonical authored effect")
}

fn deliver(proof: &mut Proof, actions: &[IngressEnvelope; 2], retry: bool) -> [Hash; 2] {
    actions.each_ref().map(|envelope| {
        let accepted = proof
            .host
            .app()
            .submit_intent_with_runtime_wal_ack(envelope.clone())
            .unwrap();
        assert_eq!(accepted.duplicate, retry);
        accepted.submission_id
    })
}

fn outcomes(proof: &Proof, ids: [Hash; 2]) -> Option<[EchoOperationActionOutcomeV1; 2]> {
    let [first, second] = ids.map(|id| proof.host.echo_operation_action_outcome_v1(&id).cloned());
    Some([first?, second?])
}

fn observe_race() -> Option<Race> {
    assert!(
        verified_package(PACKAGE),
        "verify retained bytes before admission"
    );
    let fixture = case("empty-unicode-insert");
    let dir = tempfile::tempdir().unwrap();
    let mut proof = open(&fixture, Some(dir.path()), true);
    let head = seed(&mut proof, &fixture);
    let before = proof.basis();
    let mut actions = [
        freeze(&proof, &fixture, head, b"Jim"),
        freeze(&proof, &fixture, head, b"Desk"),
    ];
    // Oracle: Echo selects conflicting effects in ascending ingress order.
    // The byte answers come from the two possible slices of "hello world".
    let mut expected = [b"hello Jim".to_vec(), b"hello Desk".to_vec()];
    if actions[1].ingress_id() < actions[0].ingress_id() {
        actions.swap(0, 1);
        expected.swap(0, 1);
    }
    let submissions = deliver(&mut proof, &actions, false);
    assert_ne!(submissions[0], submissions[1]);
    assert_eq!(proof.basis(), before);
    proof.tick("first");
    let committed = proof.basis();
    assert!(proof
        .host
        .echo_operation_action_outcome_v1(&submissions[0])
        .is_some());
    assert!(proof
        .host
        .echo_operation_action_outcome_v1(&submissions[1])
        .is_none());
    assert_eq!(fixture.rope_text(&proof.store()), expected[0]);
    let winning_head = fixture.canonical_head(&proof.store());
    assert_ne!(winning_head, head);
    proof.tick("deferred");
    let decided = outcomes(&proof, submissions)?;
    let settled = proof.basis();
    assert_eq!(fixture.canonical_head(&proof.store()), winning_head);
    drop(proof);

    let mut fresh = open(&fixture, Some(dir.path()), false);
    let recovered = outcomes(&fresh, submissions)?;
    assert_eq!(fresh.basis(), settled);
    assert_eq!(fixture.canonical_head(&fresh.store()), winning_head);
    assert_eq!(fixture.rope_text(&fresh.store()), expected[0]);
    let redelivered = deliver(&mut fresh, &actions, true);
    fresh.tick("retry");
    assert_eq!(outcomes(&fresh, redelivered)?, decided);
    println!(
        "ECHO_TRIAL package={} committed={} stale={} state={} text={}",
        hex::encode(fresh.declared.identity),
        hex::encode(submissions[0]),
        hex::encode(submissions[1]),
        hex::encode(committed.0),
        hex::encode(&expected[0])
    );
    Some(Race {
        submissions,
        decided,
        recovered,
        before,
        committed,
        settled,
        after_retry: fresh.basis(),
        winner_text: expected[0].clone(),
        recovered_text: fixture.rope_text(&fresh.store()),
        redelivered,
    })
}

#[test]
fn drift_in_a_locked_package_fails_before_installation() {
    let mut altered = PACKAGE.to_vec();
    *altered.last_mut().unwrap() ^= 1;
    assert!(verified_package(PACKAGE));
    assert!(!verified_package(&altered));
}

fn verified_package(bytes: &[u8]) -> bool {
    const PIN: &str =
        include_str!("../fixtures/replace-range-candidate/executable-operation-package.sha256");
    hex::encode(Sha256::digest(bytes)) == PIN.trim()
}

// A second graph has a real, unrelated leaf. The installed program still
// carries the declared law byte for byte. A type outside that law must stop
// a bound frame before delivering a reading or staging a write.
#[test]
fn an_unrelated_leaf_cannot_expand_the_installed_footprint() {
    use warp_core::edict_effects::{EffectFootprintLaw, EffectFrameError, EffectRangeReadError};
    use warp_core::{echo_operation_package_id_v1, make_node_id, NodeKey};

    let mut fixture = case("empty-unicode-insert");
    let extra = case("whole-buffer-delete");
    let leaf = extra.case["basis"]["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|node| node["type"] == "Leaf")
        .unwrap()
        .clone();
    let leaf_id = NodeId(id(&leaf["id"]));
    assert!(fixture.store().node(&leaf_id).is_none());
    fixture.case["basis"]["nodes"]
        .as_array_mut()
        .unwrap()
        .push(leaf);
    let proof = open(&fixture, None, true);
    assert!(proof.store().node(&leaf_id).is_some());
    let installed = proof
        .host
        .engine()
        .installed_echo_operation_package(echo_operation_package_id_v1(PACKAGE))
        .unwrap();
    let law = installed
        .program()
        .as_effect_program()
        .unwrap()
        .footprint_law();
    let declared = declared_law();
    assert_eq!(
        law,
        &EffectFootprintLaw::from_canonical_bytes(&declared).unwrap()
    );
    let basis = proof
        .host
        .echo_operation_evaluation_basis_v1(proof.head, Proof::application(b""))
        .unwrap();
    let frame = || {
        proof
            .host
            .effect_evaluation_frame_v1(basis, &[], 0, proof.declared.budget, limits())
            .unwrap()
            .with_footprint_law(law.clone())
            .unwrap()
    };
    let key = |local_id| NodeKey {
        warp_id: fixture.warp(),
        local_id,
    };
    let mut positive = frame();
    let allowed = fixture.ty("nodeTypes", "Leaf");
    assert_eq!(
        positive
            .read_typed_node(key(leaf_id), allowed)
            .unwrap()
            .unwrap()
            .ty,
        allowed
    );
    let mut denied = frame();
    let target = key(make_node_id("echo.trial.absent"));
    assert_eq!(
        denied.read_typed_node(target, make_type_id("echo.trial.outside-law")),
        Err(EffectFrameError::Read(
            EffectRangeReadError::FootprintLawViolation
        ))
    );
    assert!(denied.readings().is_empty());
    assert!(denied.authorized_reads().is_empty());
    assert!(denied.buffered_mutations().is_empty());
}

fn declared_law() -> Vec<u8> {
    let doc: Value = serde_json::from_str(include_str!(
        "../../../../edict/replace-range/rope/edict.lawpack.json"
    ))
    .unwrap();
    let resource = doc["lawpack"]["localResources"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["name"] == "echo-config")
        .unwrap();
    let bytes = hex::decode(
        resource["value"]["footprintLaw"]["$edictBytes"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    let package = decode(PACKAGE).unwrap();
    let V::Bytes(program) = field(&package, "program") else {
        panic!("missing Echo program")
    };
    assert_eq!(
        field(&decode(program).unwrap(), "footprint_law"),
        &b(&bytes)
    );
    bytes
}
