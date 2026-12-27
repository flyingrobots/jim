//! Jim's atom write through Echo's `tick_once`, its receipt, and recovery by a
//! fresh process after the writer is killed at a WAL boundary.
//!
//! Every step runs the `jim-atom-write` binary as its own process over a WAL
//! directory; "killed" is `abort()` right after Echo acknowledged a durable
//! WAL record. Oracle: specified (the write's contract: one commit, the atom
//! replaced, the receipt naming the commit Echo's history holds).
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    reason = "test code fails loudly"
)]

use std::path::Path;
use std::process::Command;

use jedit_echo_host::atom_write::{AtomWorld, WriteReport, INITIAL_ATOM};

const AFTER: &str = "after";

fn run(args: &[&str]) -> (bool, Vec<(String, WriteReport)>) {
    let output = Command::new(env!("CARGO_BIN_EXE_jim-atom-write"))
        .args(args)
        .output()
        .expect("the step runs");
    let reports = String::from_utf8(output.stdout)
        .expect("reports are UTF-8")
        .lines()
        .map(|line| {
            let mut value: serde_json::Value = serde_json::from_str(line).expect("a JSON report");
            let stage = value["stage"].as_str().expect("a stage").to_owned();
            let report = serde_json::from_value(value["report"].take()).expect("a write report");
            (stage, report)
        })
        .collect();
    (output.status.success(), reports)
}

fn wal(dir: &Path) -> &str {
    dir.to_str().expect("a UTF-8 path")
}

fn only(reports: Vec<(String, WriteReport)>, stage: &str) -> WriteReport {
    let [(seen, report)]: [(String, WriteReport); 1] =
        reports.try_into().expect("exactly one report");
    assert_eq!(seen, stage);
    report
}

fn initial_state_root() -> String {
    let dir = tempfile::tempdir().unwrap();
    AtomWorld::open(dir.path())
        .unwrap()
        .report(&[0; 32])
        .unwrap()
        .state_root
}

fn uninterrupted_write() -> WriteReport {
    let dir = tempfile::tempdir().unwrap();
    let (ok, reports) = run(&["write", wal(dir.path()), "before", AFTER]);
    assert!(ok, "the write exits cleanly");
    only(reports, "ticked")
}

#[test]
fn a_write_commits_in_one_tick_and_its_receipt_names_that_commit() {
    let report = uninterrupted_write();
    let receipt = report.receipt.as_ref().expect("a committed receipt");

    assert_eq!(report.outcome, "committed");
    assert_eq!(
        report.atom_hex.as_deref(),
        Some(hex::encode(AFTER).as_str())
    );
    assert_eq!((report.worldline_tick, report.history_len), (1, 1));
    assert_eq!(receipt.posture, "committed");
    assert_eq!(Some(&receipt.commit_id), report.tip_commit.as_ref());
    assert_eq!(receipt.state_root_after, report.state_root);
    assert_eq!(receipt.state_root_before, initial_state_root());
    assert_eq!(receipt.worldline_tick_after, report.worldline_tick);
    assert!(receipt.committed_patch_digest.is_some());
}

#[test]
fn a_writer_killed_after_acceptance_is_committed_once_by_a_fresh_process() {
    let dir = tempfile::tempdir().unwrap();
    let (ok, reports) = run(&["submit-abort", wal(dir.path()), "before", AFTER]);
    assert!(!ok, "the writer was killed");
    let accepted = only(reports, "submitted");
    assert_eq!(
        (accepted.outcome.as_str(), accepted.history_len),
        ("pending", 0)
    );

    let (ok, reports) = run(&["recover", wal(dir.path()), &accepted.submission_id]);
    assert!(ok);
    let [(_, recovered), (_, ticked)]: [(String, WriteReport); 2] = reports.try_into().unwrap();
    assert_eq!(
        (recovered.outcome.as_str(), recovered.pending_submissions),
        ("pending", 1)
    );
    assert_eq!(
        recovered.atom_hex.as_deref(),
        Some(hex::encode(INITIAL_ATOM).as_str())
    );
    assert_eq!(
        ticked,
        uninterrupted_write(),
        "one commit, as if never interrupted"
    );

    let (ok, reports) = run(&["recover", wal(dir.path()), &accepted.submission_id]);
    assert!(ok, "the further process exits cleanly");
    let stages: Vec<&str> = reports.iter().map(|(stage, _)| stage.as_str()).collect();
    assert_eq!(stages, ["recovered", "ticked"]);
    for (_, again) in reports {
        assert_eq!(again, ticked, "a further process applies nothing more");
    }
}

#[test]
fn a_writer_killed_after_the_tick_is_recovered_without_reapplying() {
    let dir = tempfile::tempdir().unwrap();
    let (ok, reports) = run(&["write-abort", wal(dir.path()), "before", AFTER]);
    assert!(!ok, "the writer was killed");
    let committed = only(reports, "ticked");
    assert_eq!(committed.outcome, "committed");

    let (ok, reports) = run(&["recover", wal(dir.path()), &committed.submission_id]);
    assert!(ok);
    let [(_, recovered), (_, ticked)]: [(String, WriteReport); 2] = reports.try_into().unwrap();
    assert_eq!(
        recovered, committed,
        "the commit and its receipt are recovered"
    );
    assert_eq!(ticked, committed, "another tick applies nothing");
}

#[test]
fn repeating_the_write_after_its_commit_is_obstructed_and_leaves_the_atom() {
    let dir = tempfile::tempdir().unwrap();
    let (ok, reports) = run(&["write", wal(dir.path()), "before", AFTER]);
    assert!(ok);
    let first = only(reports, "ticked");

    let (ok, reports) = run(&["write", wal(dir.path()), "before", AFTER]);
    assert!(ok);
    let repeated = only(reports, "ticked");
    assert_eq!(repeated.outcome, "obstructed:PreconditionMismatch");
    assert_eq!(repeated.atom_hex, first.atom_hex);
    assert_eq!(repeated.state_root, first.state_root);
}
