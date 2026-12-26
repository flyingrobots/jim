//! The 64-chunk equality limit of the authored ReplaceRange path (jedit#440),
//! through Echo's Tick on the pinned candidate stack.
//!
//! `Build.edict`'s `sameBytes` compares at most 64 stored leaves. Over a
//! fragmented rope (128 leaves of 16 bytes, the deep vectors' `fragmented-16`
//! shape) the public contract is:
//!
//! - a genuine no-op whose range touches 64 leaves is `NoOp`;
//! - a genuine no-op whose range touches 71 leaves is refused as
//!   `ClosureInsufficient`, deterministically, and nothing commits;
//! - an equal-length edit that differs only in its 71st leaf commits, because
//!   the schedule's witness proves the difference and skips the comparison.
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

const DEEP_VECTORS: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../contracts/jedit/acceptance/replace-range-schema-2/edit-schedule-v1.deep-vectors.json"
));

/// The fixture row `middle-ascii-insert` rebuilt over the `fragmented-16`
/// basis with the named deep case's invocation.
fn fragmented(id: &str) -> Case {
    let deep: Value = serde_json::from_str(DEEP_VECTORS).unwrap();
    let shape = deep["shapes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|shape| shape["shape"] == "fragmented-16")
        .expect("the fragmented-16 shape");
    let vector = shape["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|case| case["id"] == format!("fragmented-16-{id}"))
        .unwrap_or_else(|| panic!("no deep case {id}"));
    let mut case = case("middle-ascii-insert");
    case.name = format!("fragmented-16-{id}");
    case.case["basis"] = shape["basis"].clone();
    case.case["invocation"] = vector["invocation"].clone();
    let text = case.rope_text(&case.store());
    assert_eq!(
        text.len(),
        128 * 16,
        "the basis holds 128 leaves of 16 bytes"
    );
    case.case["text"]["beforeHex"] = Value::String(hex::encode(&text));
    case
}

fn outcome_of(case: &Case) -> (Proof, Option<EchoOperationActionOutcomeV1>) {
    let mut proof = open(case, None, true);
    let input = case.input(&case.name, &case.store(), &case.edit());
    let accepted = proof.accept(&case.name, &input);
    proof.tick(&case.name);
    let outcome = proof
        .host
        .echo_operation_action_outcome_v1(&accepted)
        .cloned();
    (proof, outcome)
}

/// The authored refusal's detail, or a description of what happened instead.
fn refusal(outcome: Option<&EchoOperationActionOutcomeV1>) -> String {
    let Some(EchoOperationActionOutcomeV1::Effect(result)) = outcome else {
        return format!("no effect outcome: {outcome:?}");
    };
    let warp_core::EchoOperationEffectArmV1::EvaluationRefused(refusal) = result.arm() else {
        return format!("not refused: {:?}", result.arm());
    };
    refusal.detail().to_owned()
}

fn refused_as(case: &str, outcome: &str) {
    let case = fragmented(case);
    let (proof, result) = outcome_of(&case);
    let detail = refusal(result.as_ref());
    assert!(
        detail.starts_with(&format!(
            "AuthoredObstruction {{ reason_kind: \"text.{outcome}\""
        )),
        "{} is {outcome}: {detail}",
        case.name
    );
    assert_eq!(
        case.rope_text(&proof.store()),
        case.text("beforeHex"),
        "the rope is the basis"
    );
}

#[test]
fn a_no_op_across_64_leaves_is_no_op() {
    refused_as("no-op-64-chunks", "NoOp");
}

#[test]
fn a_no_op_across_more_than_64_leaves_is_closure_insufficient() {
    refused_as("no-op-71-chunks", "ClosureInsufficient");
}

#[test]
fn an_edit_differing_only_past_64_leaves_commits() {
    let case = fragmented("differs-in-chunk-71");
    let (proof, result) = outcome_of(&case);
    let Some(EchoOperationActionOutcomeV1::Effect(effect)) = result else {
        panic!("an effect outcome: {result:?}");
    };
    assert!(
        matches!(
            effect.arm(),
            warp_core::EchoOperationEffectArmV1::Committed { .. }
        ),
        "the edit commits: {:?}",
        effect.arm()
    );
    let before = case.text("beforeHex");
    let edit = case.edit();
    let mut expected = before[..usize::try_from(edit.start).unwrap()].to_vec();
    expected.extend_from_slice(&edit.replacement);
    expected.extend_from_slice(&before[usize::try_from(edit.end).unwrap()..]);
    assert_eq!(
        case.rope_text(&proof.store()),
        expected,
        "the rope holds the edit"
    );
}
