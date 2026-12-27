//! Jim's ReplaceRange through Echo's Tick (jedit#436, goal items 3 and 4),
//! built with the revisions in `fixtures/replace-range-candidate/provenance.json`.
//!
//! A schema-2 rope from the fixture set is seeded in Echo's graph store as the
//! worldline's state. Jim's `rope::edit_schedule` builds the edit schedule,
//! `encode_input` writes the invocation input, and the compiler-produced
//! ReplaceRange package (`tests/fixtures/replace-range-candidate`) is
//! admitted and installed under an admission policy that carries the
//! echo#1123 ceilings (2^29 steps, 256 MiB) as explicit configuration. The
//! edit is submitted as an authored-effect Action and committed by
//! `tick_once`.
//!
//! Two claims are kept apart. Receipt and history agreement shows Echo is
//! internally consistent. Agreement of the text read back from the committed
//! rope with a reference model (a byte splice of the fixture's before text)
//! shows the edit result is correct. Neither shows tariff conformance.
//!
//! Costs: `CHARGE <case>/<cold|warm> <tariff> units <n>` is the runtime
//! charge Echo's receipt records. A cold edit runs on a fresh host; a warm
//! edit is a second valid edit against the new canonical head on the same
//! host, with the package already prepared. Each charge must equal its pin
//! and stay at most the declared bound U (jedit#458).
//!
//! Each phase is timed separately and printed as `PHASE <case> <name> <µs>`.
//! Host time is wall time; it measures no allocation.
//!
//! Recovery (echo#1279): a child process accepts the edit on a filesystem
//! WAL and aborts after acceptance or after the Tick; a fresh host on that
//! WAL must reach the receipt, state root and text of an uninterrupted run,
//! and apply nothing more on its next Tick.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::print_stdout,
    reason = "a proof harness fails loudly and reports to the terminal"
)]

include!("support/replace_range_tick_harness.rs");
include!("support/replace_range_tick_proof.rs");

/// Item 3: an edit inside one leaf.
#[test]
fn one_leaf_edit_commits_through_tick_once() {
    let (_, proof, submission) = cold("middle-ascii-insert");
    proof.assert_receipt("middle-ascii-insert/cold", &submission);
}

/// Item 4: an edit that crosses a leaf boundary and rebalances.
#[test]
fn boundary_edit_commits_through_tick_once() {
    let (_, proof, submission) = cold("cross-leaf-rebalance");
    proof.assert_receipt("cross-leaf-rebalance/cold", &submission);
}

fn result_is_reference(name: &str) {
    let (case, proof, _) = cold(name);
    let store = proof.store();
    // Oracle: the splice of the fixture's before text, checked against the
    // fixture's specified after text.
    let expected = case.edit().apply(&case.text("beforeHex"));
    assert_eq!(
        expected,
        case.text("afterHex"),
        "reference model and fixture agree"
    );
    assert_result(&case, &store, &expected);
    assert_created_nodes(&case, &store);
}

#[test]
fn one_leaf_edit_text_is_the_reference_model() {
    result_is_reference("middle-ascii-insert");
}

#[test]
fn boundary_edit_text_is_the_reference_model() {
    result_is_reference("cross-leaf-rebalance");
}

/// A warm edit: after the cold edit commits, a second valid edit (one
/// byte inserted at byte 3) against the new canonical head, on the same
/// host with the package already prepared.
fn warm(name: &str) {
    let (case, mut proof, _) = cold(name);
    let store = proof.store();
    let before = case.rope_text(&store);
    println!("DOC {name} {} bytes", before.len());
    let edit = Edit {
        basis_head: case.canonical_head(&store),
        start: 3,
        end: 3,
        replacement: b"Q".to_vec(),
    };
    let label = format!("{name}/warm");
    let total = Instant::now();
    let input = case.input(&label, &store, &edit);
    let submission = proof.submit(&label, &input);
    println!("PHASE {label} total {}", total.elapsed().as_micros());
    proof.assert_receipt(&label, &submission);
    assert_result(&case, &proof.store(), &edit.apply(&before));
}

/// Small document: 6 bytes after the cold edit.
#[test]
fn warm_edit_on_a_small_document_commits_with_the_reference_text() {
    warm("middle-ascii-insert");
}

/// Larger document within the envelope: 8,192 bytes after the cold edit.
#[test]
fn warm_edit_on_a_larger_document_commits_with_the_reference_text() {
    warm("cross-leaf-rebalance");
}

// Recovery. A child process (this test binary, re-run on
// `wal_writer_child`) opens a filesystem WAL, durably accepts the edit and
// aborts at a WAL boundary: after acceptance before the Tick, or after the
// Tick. This process then opens a fresh host on that WAL.

const ENV_CASE: &str = "JIM_436_CASE";
const ENV_WAL: &str = "JIM_436_WAL";
const ENV_KILL: &str = "JIM_436_KILL";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Kill {
    AfterAcceptance,
    AfterTick,
}

impl Kill {
    fn as_str(self) -> &'static str {
        match self {
            Kill::AfterAcceptance => "after-acceptance",
            Kill::AfterTick => "after-tick",
        }
    }
}

/// The writer of `recovery_*`; does nothing unless its parent set the
/// environment.
#[test]
#[ignore = "the child process of recovery_*; runs only under JIM_436_WAL"]
fn wal_writer_child() {
    let (Some(name), Some(dir), Some(kill)) = (
        std::env::var_os(ENV_CASE),
        std::env::var_os(ENV_WAL),
        std::env::var_os(ENV_KILL),
    ) else {
        return;
    };
    let case = case(name.to_str().unwrap());
    let mut proof = open(&case, Some(std::path::Path::new(&dir)), true);
    let label = format!("{}/writer", case.name);
    let input = case.input(&label, &case.store(), &case.edit());
    proof.accept(&label, &input);
    if kill != Kill::AfterAcceptance.as_str() {
        proof.tick(&label);
    }
    println!("KILLED {}", kill.to_str().unwrap());
    std::process::abort();
}

fn kill_writer(case: &Case, dir: &std::path::Path, kill: Kill) {
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "wal_writer_child",
            "--exact",
            "--ignored",
            "--nocapture",
            "--test-threads=1",
        ])
        .env(ENV_CASE, &case.name)
        .env(ENV_WAL, dir)
        .env(ENV_KILL, kill.as_str())
        .output()
        .unwrap();
    let stdout = String::from_utf8_lossy(&output.stdout);
    assert!(
        !output.status.success() && stdout.contains(&format!("KILLED {}", kill.as_str())),
        "the writer is killed at {kill:?}: {:?}\n{stdout}\n{}",
        output.status,
        String::from_utf8_lossy(&output.stderr)
    );
}

/// Recovery at a WAL boundary, exactly once: a fresh process recovers the
/// edit to the receipt, state root and text of an uninterrupted run, and a
/// further Tick applies nothing.
fn recover(name: &str, kill: Kill) {
    let case = case(name);
    let label = format!("{name}/{}", kill.as_str());
    let (submission, reference, reference_basis) = {
        let dir = tempfile::tempdir().unwrap();
        let mut proof = open(&case, Some(dir.path()), true);
        let input = case.input(&format!("{name}/reference"), &case.store(), &case.edit());
        let submission = proof.submit(&format!("{name}/reference"), &input);
        let outcome = proof.assert_receipt(&format!("{name}/reference"), &submission);
        (submission, outcome, proof.basis())
    };
    let expected = case.edit().apply(&case.text("beforeHex"));

    let dir = tempfile::tempdir().unwrap();
    kill_writer(&case, dir.path(), kill);
    let mut fresh = time(&label, "recovery", || open(&case, Some(dir.path()), false));
    if kill == Kill::AfterAcceptance {
        assert!(
            fresh
                .host
                .echo_operation_action_outcome_v1(&submission)
                .is_none(),
            "{label}: accepted, not yet decided"
        );
        fresh.tick(&label);
    }
    let outcome = fresh.assert_receipt(&label, &submission);
    assert_eq!(
        outcome, reference,
        "{label}: receipt of an uninterrupted run"
    );
    assert_eq!(
        fresh.basis(),
        reference_basis,
        "{label}: state root, commit and tick of an uninterrupted run"
    );
    assert_result(&case, &fresh.store(), &expected);

    fresh.host.tick_once().expect("an idle Tick");
    assert_eq!(
        fresh.basis(),
        reference_basis,
        "{label}: never applied twice"
    );
    assert_result(&case, &fresh.store(), &expected);
}

#[test]
fn recovery_one_leaf_edit_after_acceptance_applies_exactly_once() {
    recover("middle-ascii-insert", Kill::AfterAcceptance);
}

#[test]
fn recovery_one_leaf_edit_after_tick_applies_exactly_once() {
    recover("middle-ascii-insert", Kill::AfterTick);
}

#[test]
fn recovery_boundary_edit_after_acceptance_applies_exactly_once() {
    recover("cross-leaf-rebalance", Kill::AfterAcceptance);
}

#[test]
fn recovery_boundary_edit_after_tick_applies_exactly_once() {
    recover("cross-leaf-rebalance", Kill::AfterTick);
}

#[path = "support/echo_trial.rs"]
mod echo_trial;

#[path = "support/observer.rs"]
mod observer;
