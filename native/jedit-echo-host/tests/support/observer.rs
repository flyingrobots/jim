//! DL-0173. Real compiler packages and a durable Echo host.

#[path = "checkpoint_emission.rs"]
mod checkpoint_emission;
use super::*;
use warp_core::{edict_effects::EffectKeyDeclaration, EchoOperationEffectArmV1 as Arm};

const WINDOW: &[u8] = include_bytes!("../fixtures/observer/TextWindow.cbor");
const CREATE: &[u8] = include_bytes!("../fixtures/observer/CreateBuffer.cbor");
const CHECKPOINT: &[u8] = include_bytes!("../fixtures/observer/DeclareCheckpoint.cbor");

const UNICODE: &str = "start-inside-codepoint";
const EMPTY: &str = "empty-unicode-insert";

fn limits_for_observer() -> EvaluationLimits {
    EvaluationLimits {
        max_output_bytes: 8192,
        ..limits()
    }
}

fn declaration(package: &[u8]) -> Declared {
    let V::Bytes(program) = field(&decode(package).unwrap(), "program").clone() else {
        panic!()
    };
    let program = decode(&program).unwrap();
    let profile = field(&program, "effect_profile");
    assert_eq!(field(profile, "tariff"), &t(TARIFF));
    declared_for(package, int(field(field(profile, "bound"), "units")))
}

fn install(proof: &mut Proof, fixture: &Case, package: &[u8]) {
    let d = declaration(package);
    let policy =
        EchoOperationAdmissionPolicy::exact(d.identity, &d.coordinate, d.authority, d.budget)
            .with_effect_host_policy(EchoOperationEffectHostPolicyV1::new(
                MAX_RANGE_EDGES,
                fixture.ty("nodeTypes", "Buffer"),
                limits_for_observer(),
            ));
    let admitted = proof
        .host
        .admit_echo_operation_package(&policy, package.to_vec())
        .unwrap();
    proof
        .host
        .install_admitted_echo_operation_package(admitted)
        .unwrap();
}

// The public evaluation frame returns the canonical output. The Tick
// retains its observation digest alongside the decision in the WAL.
fn observe(
    proof: &Proof,
    fixture: &Case,
    package: &[u8],
    input: &[u8],
) -> checkpoint_emission::Observation {
    let installed = proof
        .host
        .engine()
        .installed_echo_operation_package(warp_core::echo_operation_package_id_v1(package))
        .unwrap();
    let program = installed.program().as_effect_program().unwrap();
    let keys = EffectKeyDeclaration::from_canonical_bytes(
        program.effect_profile().unwrap().declaration_bytes(),
    )
    .unwrap()
    .select(input)
    .unwrap();
    let parent = proof
        .host
        .echo_operation_evaluation_basis_v1(proof.head, Proof::application(input))
        .unwrap();
    let mut frame = proof
        .host
        .effect_evaluation_frame_v1(
            parent,
            &keys.range_edge_types(),
            MAX_RANGE_EDGES,
            proof.declared.budget,
            limits_for_observer(),
        )
        .unwrap()
        .with_footprint_law(program.footprint_law().clone())
        .unwrap();
    let aperture = keys.node_aperture(fixture.ty("nodeTypes", "Buffer"));
    let bytes = frame
        .evaluate_effect(program, input, &aperture)
        .unwrap()
        .to_vec();
    checkpoint_emission::inspect(proof, fixture, package, input, frame, bytes)
}

fn run(proof: &mut Proof, fixture: &Case, package: &[u8], fields: Vec<(&str, V)>) -> (Hash, V) {
    let input = encode(&map(fields)).unwrap();
    proof.declared = declaration(package);
    let (bytes, expected) = observe(proof, fixture, package, &input);
    let label = proof.declared.coordinate.clone();
    let submission = proof.submit(&label, &input);
    let outcome = proof.host.echo_operation_action_outcome_v1(&submission);
    let Some(EchoOperationActionOutcomeV1::Effect(effect)) = outcome else {
        panic!(
            "unexpected result {outcome:?}, {:?}",
            proof
                .host
                .echo_operation_action_admission_obstruction_v1(&submission)
        );
    };
    let Arm::Committed {
        observation_digest,
        patch_digest,
        ..
    } = effect.arm()
    else {
        panic!("{:?}", effect.arm());
    };
    if let Some(pair) = expected {
        assert_eq!(pair, (effect.invocation_id(), *patch_digest));
    }
    assert_eq!(
        *observation_digest,
        hash(b"echo:effect-observation:v1\0", &bytes)
    );
    (submission, decode(&bytes).unwrap())
}

fn node(fixture: &Case, kind: &str) -> Hash {
    id(&fixture.case["basis"]["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["type"] == kind)
        .unwrap()["id"])
}

fn basis(fixture: &Case) -> Vec<(&'static str, V)> {
    vec![
        ("warpId", b(fixture.warp().0)),
        ("bufferId", b(fixture.buffer().0)),
        ("basisHeadId", b(node(fixture, "Head"))),
    ]
}

fn window(fixture: &Case, start: u64, end: u64, max: u64) -> Vec<(&'static str, V)> {
    let mut fields = basis(fixture);
    let support = if fixture.name == EMPTY {
        "Head"
    } else {
        "Leaf"
    };
    fields.extend([
        ("supportId", b(node(fixture, support))),
        ("startByte", V::Integer(start.into())),
        ("endByte", V::Integer(end.into())),
        ("maxBytes", V::Integer(max.into())),
    ]);
    fields
}

#[test]
fn text_window() {
    let fixture = case(UNICODE);
    let mut proof = open(&fixture, None, false);
    install(&mut proof, &fixture, WINDOW);
    let (_, reading) = run(&mut proof, &fixture, WINDOW, window(&fixture, 1, 5, 4));
    assert_eq!(field(&reading, "bytes"), &b("😀"));
    assert_eq!(field(&reading, "complete"), &V::Bool(true));
    for (key, value) in window(&fixture, 1, 5, 4) {
        if !matches!(key, "bufferId" | "warpId") {
            assert_eq!(field(&reading, key), &value);
        }
    }
}

fn seed(name: &str) -> Case {
    let mut initial = case(name);
    let graph = &mut initial.case["basis"];
    graph["nodes"]
        .as_array_mut()
        .unwrap()
        .retain(|n| n["type"] == "Import" || n["type"] == "HostBasis");
    graph["edges"].as_array_mut().unwrap().clear();
    initial
}

fn create(fixture: &Case) -> Vec<(&'static str, V)> {
    let bytes = if fixture.name == EMPTY { "" } else { "A😀B" };
    vec![
        ("warpId", b(fixture.warp().0)),
        ("bufferId", b(fixture.buffer().0)),
        ("anchorId", b(node(fixture, "Import"))),
        ("hostBasisId", b(node(fixture, "HostBasis"))),
        ("key", b(&fixture.name)),
        ("bytes", b(bytes)),
    ]
}

fn assert_facts(fixture: &Case, graph: &GraphStore, extra: usize) {
    let expected = fixture.store();
    assert_eq!(
        graph.iter_nodes().count(),
        expected.iter_nodes().count() + extra
    );
    for (id, record) in expected.iter_nodes() {
        assert_eq!(graph.node(id).unwrap().ty, record.ty);
        assert_eq!(graph.node_attachment(id), expected.node_attachment(id));
    }
    let edges = |store: &GraphStore| {
        store
            .iter_edges()
            .flat_map(|(_, edges)| edges)
            .map(|e| (e.id, e.from, e.to, e.ty))
            .collect::<std::collections::BTreeSet<_>>()
    };
    assert_eq!(edges(graph), edges(&expected));
}

#[test]
fn create_read_checkpoint_and_reopen() {
    for name in [UNICODE, EMPTY] {
        let initial = seed(name);
        let fixture = case(name);
        let dir = tempfile::tempdir().unwrap();
        let mut proof = open(&initial, Some(dir.path()), false);
        for package in [CREATE, WINDOW, CHECKPOINT] {
            install(&mut proof, &initial, package);
        }
        let (created, result) = run(&mut proof, &fixture, CREATE, create(&fixture));
        assert_eq!(field(&result, "headId"), &b(node(&fixture, "Head")));
        assert_eq!(field(&result, "bufferId"), &b(fixture.buffer().0));
        assert_eq!(
            field(&result, "supportId"),
            &b(node(&fixture, if name == EMPTY { "Head" } else { "Leaf" }))
        );
        assert_facts(&fixture, &proof.store(), 1);
        let (start, end, expected) = if name == EMPTY {
            (0, 0, "")
        } else {
            (1, 5, "😀")
        };
        let (read, reading) = run(
            &mut proof,
            &fixture,
            WINDOW,
            window(&fixture, start, end, 4),
        );
        assert_eq!(field(&reading, "bytes"), &b(expected));
        assert_facts(&fixture, &proof.store(), 1);
        let (declared, checkpoint) = run(&mut proof, &fixture, CHECKPOINT, basis(&fixture));
        assert_facts(&fixture, &proof.store(), 2);
        assert_eq!(
            field(&checkpoint, "basisHeadId"),
            field(&reading, "basisHeadId")
        );
        let V::Bytes(checkpoint_id) = field(&checkpoint, "checkpointId") else {
            panic!()
        };
        let id = NodeId(checkpoint_id.clone().try_into().unwrap());
        let graph = proof.store();
        assert_eq!(
            graph.node(&id).unwrap().ty,
            make_type_id("jedit.text.v2.Checkpoint")
        );
        let Some(AttachmentValue::Atom(atom)) = graph.node_attachment(&id) else {
            panic!()
        };
        assert_eq!(atom, &checkpoint_emission::fact(&fixture));
        let receipts = [created, read, declared].map(|id| {
            (
                id,
                proof
                    .host
                    .echo_operation_action_outcome_v1(&id)
                    .unwrap()
                    .clone(),
            )
        });
        let tip = proof.basis();
        drop(proof);
        let recovered = open(&initial, Some(dir.path()), false);
        assert_eq!(tip, recovered.basis());
        assert_facts(&fixture, &recovered.store(), 2);
        assert_eq!(
            recovered.store().node_attachment(&id),
            graph.node_attachment(&id)
        );
        for (id, outcome) in receipts {
            assert_eq!(
                recovered.host.echo_operation_action_outcome_v1(&id),
                Some(&outcome)
            );
        }
    }
}

#[test]
fn missing_package_and_insufficient_semantic_budget_are_typed() {
    use warp_core::EchoOperationInvocationAdmissionErrorKind as Error;
    let fixture = case(UNICODE);
    let mut proof = open(&fixture, None, false);
    let input = encode(&map(window(&fixture, 1, 5, 4))).unwrap();
    proof.declared = declaration(WINDOW);
    let policy = EchoOperationInvocationAdmissionPolicy::new(
        proof.declared.authority,
        GRANT,
        proof.declared.budget,
    );
    let refused = |proof: &Proof| {
        proof
            .host
            .admit_echo_operation_invocation(&policy, &proof.invocation(&input))
            .expect_err("invocation must fail admission")
            .kind()
    };
    assert_eq!(refused(&proof), Error::OperationUnavailable);
    install(&mut proof, &fixture, WINDOW);
    proof.declared.semantic_units -= 1;
    assert_eq!(refused(&proof), Error::SemanticBudgetExceeded);
}

fn assert_refused(proof: &mut Proof, package: &[u8], fields: Vec<(&str, V)>, reason: &str) {
    proof.declared = declaration(package);
    let before = proof.basis().0;
    let submission = proof.submit(reason, &encode(&map(fields)).unwrap());
    let Some(EchoOperationActionOutcomeV1::Effect(effect)) =
        proof.host.echo_operation_action_outcome_v1(&submission)
    else {
        panic!("expected an authored refusal");
    };
    let Arm::EvaluationRefused(error) = effect.arm() else {
        panic!("{:?}", effect.arm())
    };
    assert!(
        error.detail().starts_with(&format!(
            "AuthoredObstruction {{ reason_kind: \"text.{reason}\""
        )),
        "{error:?}"
    );
    assert_eq!(before, proof.basis().0);
}

#[test]
fn refuses_wrong_basis_short_budget_and_split_utf8_without_mutating_text() {
    let fixture = case(UNICODE);
    let mut proof = open(&fixture, None, false);
    install(&mut proof, &fixture, WINDOW);
    install(&mut proof, &fixture, CHECKPOINT);
    assert_refused(
        &mut proof,
        WINDOW,
        window(&fixture, 1, 5, 3),
        "ResourceLimitExceeded",
    );
    assert_refused(
        &mut proof,
        WINDOW,
        window(&fixture, 2, 2, 0),
        "Utf8BoundaryInvalid",
    );
    let mut stale = case(UNICODE);
    let nodes = stale.case["basis"]["nodes"].as_array_mut().unwrap();
    let head = nodes.iter_mut().find(|n| n["type"] == "Head").unwrap();
    head["id"] = fixture.case["invocation"]["bufferId"].clone();
    assert_refused(
        &mut proof,
        WINDOW,
        window(&stale, 1, 5, 4),
        "BasisNotCanonical",
    );
    assert_refused(&mut proof, CHECKPOINT, basis(&stale), "BasisNotCanonical");
}

#[test]
fn missing_retained_leaf_is_a_typed_obstruction() {
    let mut fixture = case(UNICODE);
    fixture.case["basis"]["nodes"]
        .as_array_mut()
        .unwrap()
        .retain(|n| n["type"] != "Leaf");
    let mut proof = open(&fixture, None, false);
    install(&mut proof, &fixture, WINDOW);
    assert_refused(
        &mut proof,
        WINDOW,
        window(&case(UNICODE), 1, 5, 4),
        "FactMissing",
    );
}

#[test]
fn create_requires_existing_import_evidence() {
    let mut initial = seed(UNICODE);
    initial.case["basis"]["nodes"]
        .as_array_mut()
        .unwrap()
        .retain(|n| n["type"] != "Import");
    let mut proof = open(&initial, None, false);
    install(&mut proof, &initial, CREATE);
    proof.declared = declaration(CREATE);
    let before = proof.basis().0;
    let input = encode(&map(create(&case(UNICODE)))).unwrap();
    let submission = proof.submit("missing-import", &input);
    let Some(EchoOperationActionOutcomeV1::Effect(effect)) =
        proof.host.echo_operation_action_outcome_v1(&submission)
    else {
        panic!()
    };
    let Arm::DerivationRefused(reason) = effect.arm() else {
        panic!("{:?}", effect.arm())
    };
    assert_eq!(
        reason.kind(),
        warp_core::EchoOperationEffectDerivationKindV1::DanglingReference
    );
    assert_eq!(proof.basis().0, before);
    assert!(proof.store().node(&initial.buffer()).is_none());
}

#[test]
fn window_and_checkpoint_lack_authority_to_write_text() {
    let checkpoint = b(make_type_id("jedit.text.v2.Checkpoint").0);
    for (package, nodes) in [(WINDOW, vec![]), (CHECKPOINT, vec![checkpoint])] {
        let package = decode(package).unwrap();
        let V::Bytes(bytes) = field(&package, "program") else {
            panic!()
        };
        let program = decode(bytes).unwrap();
        let V::Bytes(bytes) = field(&program, "footprint_law") else {
            panic!()
        };
        let law = decode(bytes).unwrap();
        assert_eq!(field(&law, "write_node_types"), &V::Array(nodes));
        assert_eq!(field(&law, "write_edge_types"), &V::Array(vec![]));
        assert_eq!(field(&law, "portal_owner_types"), &V::Array(vec![]));
    }
}

fn tampered_head(name: &str) -> Case {
    let mut fixture = case(name);
    let nodes = fixture.case["basis"]["nodes"].as_array_mut().unwrap();
    let head = nodes.iter_mut().find(|n| n["type"] == "Head").unwrap();
    // Only the retained sequence changes. Canonical pointer, text and summaries agree.
    let mut atom = decode(&hex::decode(head["atomHex"].as_str().unwrap()).unwrap()).unwrap();
    let V::Map(fields) = &mut atom else { panic!() };
    let sequence = fields
        .iter_mut()
        .find(|(key, _)| *key == t("sequence"))
        .unwrap();
    sequence.1 = V::Integer(1);
    head["atomHex"] = Value::String(hex::encode(encode(&atom).unwrap()));
    fixture
}

fn missing_edge(name: &str, kind: &str) -> Case {
    let mut fixture = case(name);
    fixture.case["basis"]["edges"]
        .as_array_mut()
        .unwrap()
        .retain(|edge| edge["type"] != kind);
    fixture
}

fn invalid_heads() -> [Case; 5] {
    [
        tampered_head(UNICODE),
        tampered_head(EMPTY),
        missing_edge(UNICODE, "root"),
        missing_edge(UNICODE, "anchor"),
        missing_edge(EMPTY, "anchor"),
    ]
}

#[test]
fn window_rejects_tampered_head() {
    for fixture in invalid_heads() {
        let mut proof = open(&fixture, None, false);
        install(&mut proof, &fixture, WINDOW);
        assert_refused(
            &mut proof,
            WINDOW,
            window(&fixture, 0, 0, 0),
            "ContentIdentityMismatch",
        );
    }
}

#[test]
fn checkpoint_rejects_tampered_head() {
    for fixture in invalid_heads() {
        let mut proof = open(&fixture, None, false);
        install(&mut proof, &fixture, CHECKPOINT);
        assert_refused(
            &mut proof,
            CHECKPOINT,
            basis(&fixture),
            "ContentIdentityMismatch",
        );
    }
}
