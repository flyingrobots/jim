//! The negative gates of jedit#296 on the authored ReplaceRange path, through
//! Echo's Tick on the pinned candidate stack.
//!
//! Only the exact compiler-produced package, invoked with Jim's input, may
//! change the rope. Each gate offers Echo something else and requires that
//! nothing commits and the store stays the basis:
//!
//! - handwritten packages: altered package bytes, and a canonical
//!   re-encoding with one changed field, are refused at package admission;
//! - caller-authored graph patches: an invocation carrying a patch field is
//!   refused at invocation admission, and input carrying caller effects is
//!   refused by the program;
//! - compatibility fallback: with no package installed, the same invocation
//!   commits nothing, so no native path stands in for the package;
//! - `MutationPlan`, native callbacks and fake transports: the authored-path
//!   sources (this harness and Jim's edit-schedule builder) name none of the
//!   transitional host's planner, a native rule, or a fake transport.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::print_stdout,
    dead_code,
    reason = "a proof harness fails loudly and reports to the terminal; it shares the Tick harness"
)]

include!("support/replace_range_tick_harness.rs");
include!("support/replace_range_tick_proof.rs");

const ROW: &str = "middle-ascii-insert";

/// The exact policy for the compiler-produced package.
fn exact_policy(declared: &Declared) -> EchoOperationAdmissionPolicy {
    EchoOperationAdmissionPolicy::exact(
        declared.identity,
        &declared.coordinate,
        declared.authority,
        declared.budget,
    )
    .with_effect_host_policy(EchoOperationEffectHostPolicyV1::new(
        MAX_RANGE_EDGES,
        make_type_id("jim.replace-range.absent"),
        limits(),
    ))
}

/// Submits raw invocation bytes as an Action, ticks, and returns the
/// outcome; the state must be the basis afterwards.
fn submit_raw(
    proof: &mut Proof,
    case: &Case,
    invocation: Vec<u8>,
) -> Option<EchoOperationActionOutcomeV1> {
    let before = proof.basis();
    let Ok(envelope) = warp_core::echo_operation_action_envelope_v1(
        IngressTarget::ExactHead { key: proof.head },
        invocation,
    ) else {
        // Refused before it can become an Action.
        return None;
    };
    let submission = proof
        .host
        .app()
        .submit_intent(envelope)
        .expect("submitted")
        .submission_id;
    proof.tick("negative");
    assert_eq!(proof.basis().0, before.0, "the state root did not move");
    assert_eq!(
        case.rope_text(&proof.store()),
        case.text("beforeHex"),
        "the rope is the basis"
    );
    proof
        .host
        .echo_operation_action_outcome_v1(&submission)
        .cloned()
}

fn not_committed(outcome: Option<&EchoOperationActionOutcomeV1>) {
    if let Some(EchoOperationActionOutcomeV1::Effect(result)) = outcome {
        assert!(
            !matches!(
                result.arm(),
                warp_core::EchoOperationEffectArmV1::Committed { .. }
            ),
            "nothing commits: {result:?}"
        );
    }
}

#[test]
fn a_package_with_altered_bytes_is_refused_at_admission() {
    let case = case(ROW);
    let proof = open(&case, None, false);
    let mut forged = PACKAGE.to_vec();
    let last = forged.len() - 1;
    forged[last] ^= 0x01;
    let refused = proof
        .host
        .admit_echo_operation_package(&exact_policy(&proof.declared), forged);
    assert!(refused.is_err(), "an altered package is refused");
}

#[test]
fn a_reencoded_package_with_a_changed_field_is_refused_by_the_exact_policy() {
    let case = case(ROW);
    let proof = open(&case, None, false);
    let V::Map(mut fields) = decode(PACKAGE).unwrap() else {
        panic!("package map")
    };
    let ceiling = fields
        .iter_mut()
        .find(|(key, _)| *key == t("budget_ceiling"))
        .map(|(_, value)| value)
        .unwrap();
    let V::Map(limits) = ceiling else {
        panic!("ceiling map")
    };
    let steps = limits
        .iter_mut()
        .find(|(key, _)| *key == t("steps"))
        .unwrap();
    steps.1 = V::Integer((int(&steps.1) - 1).into());
    let forged = encode(&V::Map(fields)).unwrap();
    assert_ne!(forged, PACKAGE, "the forgery differs");
    assert!(decode(&forged).is_ok(), "the forgery is canonical CBOR");
    let refused = proof
        .host
        .admit_echo_operation_package(&exact_policy(&proof.declared), forged);
    assert!(refused.is_err(), "the exact policy refuses another package");
}

#[test]
fn an_invocation_carrying_a_caller_patch_is_refused() {
    let case = case(ROW);
    let mut proof = open(&case, None, true);
    let input = case.input("negative", &case.store(), &case.edit());
    let V::Map(mut fields) = decode(&proof.invocation(&input)).unwrap() else {
        panic!("invocation map")
    };
    let patch = map(vec![("op", t("UpsertNode")), ("node", b([0xab; 32]))]);
    fields.push((t("patch"), V::Array(vec![patch])));
    fields.sort_by_key(|field| encode(&field.0).unwrap());
    let invocation = encode(&V::Map(fields)).unwrap();
    let policy = EchoOperationInvocationAdmissionPolicy::new(
        proof.declared.authority,
        GRANT,
        proof.declared.budget,
    );
    assert!(
        proof
            .host
            .admit_echo_operation_invocation(&policy, &invocation)
            .is_err(),
        "invocation admission refuses a patch field"
    );
    not_committed(submit_raw(&mut proof, &case, invocation).as_ref());
}

#[test]
fn input_carrying_caller_effects_is_refused_by_the_program() {
    let case = case(ROW);
    let mut proof = open(&case, None, true);
    let input = case.input("negative", &case.store(), &case.edit());
    let V::Map(mut fields) = decode(&input).unwrap() else {
        panic!("input map")
    };
    let effect = map(vec![("kind", t("EnsureNode")), ("nodeId", b([0xab; 32]))]);
    fields.push((t("effects"), V::Array(vec![effect])));
    fields.sort_by_key(|field| encode(&field.0).unwrap());
    let forged = encode(&V::Map(fields)).unwrap();
    let invocation = proof.invocation(&forged);
    let outcome = submit_raw(&mut proof, &case, invocation);
    // The envelope accepts the Action; the program itself must refuse it
    // during evaluation, not some earlier stage or no stage at all.
    let Some(EchoOperationActionOutcomeV1::Effect(result)) = &outcome else {
        panic!("the Action is evaluated and refused: {outcome:?}");
    };
    let warp_core::EchoOperationEffectArmV1::EvaluationRefused(refusal) = result.arm() else {
        panic!("the program refuses the input: {:?}", result.arm());
    };
    assert_eq!(
        refusal.stage(),
        warp_core::EchoOperationEffectEvaluationStageV1::Evaluation,
        "refused by the program: {refusal:?}"
    );
    assert!(
        proof.store().node(&NodeId([0xab; 32])).is_none(),
        "the caller's node does not exist"
    );
}

#[test]
fn without_the_package_no_fallback_commits_the_edit() {
    let case = case(ROW);
    let mut proof = open(&case, None, false);
    let input = case.input("negative", &case.store(), &case.edit());
    let invocation = proof.invocation(&input);
    let outcome = submit_raw(&mut proof, &case, invocation);
    not_committed(outcome.as_ref());
}

/// The authored refusal's typed outcome and payload, or the outcome itself
/// when the Action did not end in an evaluation refusal.
fn authored_refusal(outcome: Option<&EchoOperationActionOutcomeV1>) -> String {
    let Some(EchoOperationActionOutcomeV1::Effect(result)) = outcome else {
        return format!("no effect outcome: {outcome:?}");
    };
    let warp_core::EchoOperationEffectArmV1::EvaluationRefused(refusal) = result.arm() else {
        return format!("not refused: {:?}", result.arm());
    };
    refusal.detail().to_owned()
}

/// Whether `detail` is the authored obstruction `text.<outcome>` deciding
/// at `check` (the jedit#460 `{ check }` payload).
fn refuses_with(detail: &str, outcome: &str, check: &str) -> bool {
    let mut payload = vec![0xa1, 0x65];
    payload.extend_from_slice(b"check");
    payload.push(0x40 | u8::try_from(check.len()).unwrap());
    payload.extend_from_slice(check.as_bytes());
    let bytes = payload
        .iter()
        .map(u8::to_string)
        .collect::<Vec<_>>()
        .join(", ");
    detail.starts_with(&format!(
        "AuthoredObstruction {{ reason_kind: \"text.{outcome}\""
    )) && detail.contains(&format!("payload: [{bytes}]"))
}

/// jedit#473 (1): a Leaf row that no edge row names, with an empty atom,
/// added to a valid schedule. Every named row is validated (schedule
/// version 1), so the schedule is refused as a closure fault and nothing
/// commits.
#[test]
fn an_unreferenced_leaf_row_is_refused() {
    let case = case(ROW);
    let mut proof = open(&case, None, true);
    let store = case.store();
    let edit = case.edit();
    let schedule_edit = ScheduleEdit {
        buffer_id: case.buffer(),
        basis_head_id: edit.basis_head,
        start_byte: edit.start,
        end_byte: edit.end,
        replacement: &edit.replacement,
    };
    let mut schedule = edit_schedule(&store, case.schedule_types(), &schedule_edit).unwrap();
    let leaf = schedule
        .nodes
        .iter()
        .find(|row| row.node_type == case.ty("nodeTypes", "Leaf").0)
        .unwrap()
        .clone();
    schedule
        .nodes
        .push(jedit_echo_host::rope::edit_schedule::ScheduleRow {
            atom: Vec::new(),
            node_id: [0x5a; 32],
            ..leaf
        });
    let input = encode_input(store.warp_id(), &schedule_edit, &schedule);
    let invocation = proof.invocation(&input);
    let outcome = submit_raw(&mut proof, &case, invocation);
    let detail = authored_refusal(outcome.as_ref());
    assert!(
        refuses_with(&detail, "ClosureInsufficient", "closure-validation"),
        "an unreferenced Leaf row is refused: {detail}"
    );
}

/// jedit#473 (2): schema 2 caps `bufferKey` at 4,096 bytes. A canonical
/// Buffer atom whose key is 4,097 ASCII bytes still fits the 4,352-byte read
/// limit; decoding it must refuse with `FactMalformed` at `buffer-decode`.
#[test]
fn a_buffer_key_over_4096_bytes_is_fact_malformed() {
    let mut case = case(ROW);
    let buffer = hex::encode(case.buffer().0);
    let nodes = case.case["basis"]["nodes"].as_array_mut().unwrap();
    let node = nodes.iter_mut().find(|node| node["id"] == buffer).unwrap();
    let atom = decode(&hex::decode(node["atomHex"].as_str().unwrap()).unwrap()).unwrap();
    let version = field(&atom, "version").clone();
    let long = map(vec![
        ("version", version),
        ("bufferKey", t(&"k".repeat(4097))),
    ]);
    let bytes = encode(&long).unwrap();
    assert!(bytes.len() <= 4352, "the atom fits the read limit");
    node["atomHex"] = Value::String(hex::encode(bytes));
    let mut proof = open(&case, None, true);
    let input = case.input("negative", &case.store(), &case.edit());
    let invocation = proof.invocation(&input);
    let outcome = submit_raw(&mut proof, &case, invocation);
    let detail = authored_refusal(outcome.as_ref());
    assert!(
        refuses_with(&detail, "FactMalformed", "buffer-decode"),
        "a 4,097-byte bufferKey is FactMalformed: {detail}"
    );
}

/// The schedule `mutate` makes of the case's own, submitted; the outcome.
fn submit_schedule(
    case: &Case,
    mutate: impl FnOnce(&mut jedit_echo_host::rope::edit_schedule::EditSchedule),
) -> Option<EchoOperationActionOutcomeV1> {
    let mut proof = open(case, None, true);
    let store = case.store();
    let edit = case.edit();
    let schedule_edit = ScheduleEdit {
        buffer_id: case.buffer(),
        basis_head_id: edit.basis_head,
        start_byte: edit.start,
        end_byte: edit.end,
        replacement: &edit.replacement,
    };
    let mut schedule = edit_schedule(&store, case.schedule_types(), &schedule_edit).unwrap();
    mutate(&mut schedule);
    let input = encode_input(store.warp_id(), &schedule_edit, &schedule);
    let invocation = proof.invocation(&input);
    submit_raw(&mut proof, case, invocation)
}

/// jedit#473: rows named out of first-reference order (rows 1 and 2 trade
/// places, with every edge and occurrence following them) are refused, so
/// the order that makes every row named is enforced, not assumed.
#[test]
fn rows_named_out_of_order_are_refused() {
    let case = case(ROW);
    let outcome = submit_schedule(&case, |schedule| {
        assert!(
            schedule.nodes.len() > 2,
            "the schedule has two edge rows to swap"
        );
        schedule.nodes.swap(1, 2);
        let swap = |n: u64| match n {
            1 => 2,
            2 => 1,
            n => n,
        };
        for edge in &mut schedule.edges {
            edge.node = swap(edge.node);
        }
        for occurrence in &mut schedule.occurrences {
            occurrence.node = swap(occurrence.node);
        }
    });
    let detail = authored_refusal(outcome.as_ref());
    assert!(
        refuses_with(&detail, "ClosureInsufficient", "closure-validation"),
        "rows named out of order are refused: {detail}"
    );
}

/// jedit#473: a 4,096-byte bufferKey is at the schema-2 limit and the edit
/// still commits.
#[test]
fn a_buffer_key_of_4096_bytes_still_commits() {
    let mut case = case(ROW);
    let buffer = hex::encode(case.buffer().0);
    let nodes = case.case["basis"]["nodes"].as_array_mut().unwrap();
    let node = nodes.iter_mut().find(|node| node["id"] == buffer).unwrap();
    let atom = decode(&hex::decode(node["atomHex"].as_str().unwrap()).unwrap()).unwrap();
    let version = field(&atom, "version").clone();
    let long = map(vec![
        ("version", version),
        ("bufferKey", t(&"k".repeat(4096))),
    ]);
    node["atomHex"] = Value::String(hex::encode(encode(&long).unwrap()));
    let mut proof = open(&case, None, true);
    let input = case.input("limit", &case.store(), &case.edit());
    let accepted = proof.accept("limit", &input);
    proof.tick("limit");
    let outcome = proof.host.echo_operation_action_outcome_v1(&accepted);
    let Some(EchoOperationActionOutcomeV1::Effect(result)) = outcome else {
        panic!("an effect outcome: {outcome:?}");
    };
    assert!(
        matches!(
            result.arm(),
            warp_core::EchoOperationEffectArmV1::Committed { .. }
        ),
        "a 4,096-byte bufferKey commits: {:?}",
        result.arm()
    );
}

/// The sources the authored path compiles: the shared harness, proof and
/// boundary helpers, the row runner and
/// Jim's edit-schedule builder.
const AUTHORED_PATH: &[(&str, &str)] = &[
    (
        "tests/support/replace_range_tick_harness.rs",
        include_str!("support/replace_range_tick_harness.rs"),
    ),
    (
        "tests/support/replace_range_tick_proof.rs",
        include_str!("support/replace_range_tick_proof.rs"),
    ),
    (
        "tests/support/replace_range_boundary.rs",
        include_str!("support/replace_range_boundary.rs"),
    ),
    (
        "tests/replace_range_rows.rs",
        include_str!("replace_range_rows.rs"),
    ),
    (
        "tests/replace_range_tick.rs",
        include_str!("replace_range_tick.rs"),
    ),
    (
        "src/rope/edit_schedule.rs",
        include_str!("../src/rope/edit_schedule.rs"),
    ),
    (
        "src/rope/edit_schedule/consumed.rs",
        include_str!("../src/rope/edit_schedule/consumed.rs"),
    ),
];

/// Names of the transitional host's planner, a native rule or callback, and
/// a fake transport. Assembled at run time so this file does not match itself.
fn forbidden() -> Vec<String> {
    [
        ["Mutation", "Plan"].concat(),
        ["rope::", "replace"].concat(),
        ["replace_", "range("].concat(),
        ["plan_", "replace"].concat(),
        ["register_", "rule"].concat(),
        ["Rewrite", "Rule"].concat(),
        ["native_", "rule"].concat(),
        ["Fake", "Transport"].concat(),
        ["fake_", "transport"].concat(),
    ]
    .into()
}

#[test]
fn the_authored_path_names_no_native_planner_callback_or_fake_transport() {
    let mut hits = Vec::new();
    for (file, source) in AUTHORED_PATH {
        for (number, line) in source.lines().enumerate() {
            let code = line.split("//").next().unwrap();
            for name in forbidden() {
                if code.contains(&name) {
                    hits.push(format!("{file}:{} {name}", number + 1));
                }
            }
        }
    }
    assert!(hits.is_empty(), "the authored path names {hits:#?}");
}

#[test]
fn the_edit_schedule_builder_reaches_no_other_rope_module() {
    // In edit_schedule.rs `super` is the transitional rope module; in its
    // submodule `super` is the builder itself.
    let files = [
        (
            include_str!("../src/rope/edit_schedule.rs"),
            &["crate::", "super::"][..],
        ),
        (
            include_str!("../src/rope/edit_schedule/consumed.rs"),
            &["crate::", "super::super"][..],
        ),
    ];
    for (source, outside) in files {
        for line in source.lines().filter(|line| line.starts_with("use ")) {
            assert!(
                !outside.iter().any(|path| line.contains(path)),
                "the builder imports only Echo and its own modules: {line}"
            );
        }
    }
}

#[path = "support/settlement_pin.rs"]
mod settlement_pin;
