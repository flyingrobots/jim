//! A private release for testing replay evidence without changing editor admission.
use super::*;
use crate::jim::{b, encode, map, state, Decision, Key, Session, REALM_IMAGE};
use std::path::Path;
use warp_core::fenced_realm::Realm;

const TEXT: &str = "1";
const TOGGLE: &str = "~";

fn open(dir: &Path, text: &str) -> Session {
    let realm = hash(b"jim:obstruction-test", text.as_bytes());
    let head = WriterHeadKey {
        worldline_id: WorldlineId::from_bytes(realm),
        head_id: make_head_id("jim.terminal"),
    };
    let (state, buffer) = state::genesis(realm, text).unwrap();
    let stages = [
        LEAF.stages[0],
        include_bytes!("../../../../../edict/jim/packages/selectToggle.cbor"),
        include_bytes!("../../../../../edict/jim/packages/checkToggle.cbor"),
        include_bytes!("../../../../../edict/jim/packages/reportStop.cbor"),
    ];
    let (genesis, release) = admit_sequence(realm, head, state, Bundle { stages, ..LEAF }).unwrap();
    let realm = if dir.join(REALM_IMAGE).exists() {
        Realm::recover(dir, genesis)
    } else {
        Realm::create(dir, genesis)
    }
    .unwrap();
    Session {
        realm,
        release,
        head,
        buffer,
        material_dir: dir.to_owned(),
    }
}

fn toggle<'a>(live: &Session, basis: &'a str) -> (Key<'a>, Hash) {
    let event = Key {
        positions: None,
        sequence: 1,
        basis,
        key: TOGGLE,
        modifiers: 0,
        composing: false,
    };
    let attempt = event
        .identity(live.realm.fence().realm, live.release.id)
        .unwrap();
    (event, attempt)
}

#[test]
fn toggle_obstruction_survives_restart_without_an_edit() {
    let dir = tempfile::tempdir().unwrap();
    let mut live = open(dir.path(), TEXT);
    let initial = live.projection().unwrap();
    let (event, attempt) = toggle(&live, &initial.basis);
    let candidate = live
        .prepare(&event, attempt)
        .expect("Jim must return obstruction evidence");
    let Decision::Terminal(receipt) = live.realm.settle(candidate).unwrap() else {
        panic!("uncontested reading must settle");
    };
    assert_eq!(live.projection().unwrap(), initial);
    drop(live);
    let recovered = open(dir.path(), TEXT);
    let projection = recovered.projection().unwrap();
    let (_, recovered_attempt) = toggle(&recovered, &projection.basis);
    let terminal = recovered.realm.terminal(recovered_attempt).unwrap();
    assert_eq!(terminal, &receipt);
    let view = recovered.snapshot().unwrap();
    let expected = map(vec![
        ("attempt", b(recovered_attempt)),
        ("head", b(view.head)),
        ("support", b(view.support)),
        ("reason", b(b"not-ascii-letter")),
    ]);
    assert_eq!(
        terminal.observation,
        hash(b"echo:effect-observation:v1\0", &encode(&expected).unwrap())
    );
    assert_eq!(projection, initial);
}

#[test]
fn applicable_toggle_cannot_attest_an_obstruction() {
    let dir = tempfile::tempdir().unwrap();
    let live = open(dir.path(), "a");
    let initial = live.projection().unwrap();
    let (event, attempt) = toggle(&live, &initial.basis);
    assert!(matches!(live.prepare(&event, attempt), Err(error) if error == "key-obstructed"));
    assert!(live.realm.terminal(attempt).is_none());
}

#[test]
fn ordinary_refusal_leaves_no_terminal_to_recover() {
    let dir = tempfile::tempdir().unwrap();
    let mut live = Session::open(dir.path(), TEXT).unwrap();
    let initial = live.projection().unwrap();
    let (_, attempt) = toggle(&live, &initial.basis);
    assert_eq!(
        live.key(1, &initial.basis, TOGGLE, 0, false).unwrap_err(),
        "key-obstructed"
    );
    drop(live);
    let recovered = Session::open(dir.path(), TEXT).unwrap();
    assert!(recovered.realm.terminal(attempt).is_none());
    assert_eq!(recovered.projection().unwrap(), initial);
}

#[test]
fn macro_replays_recorded_changes_after_restart() {
    const RECORD_A: u8 = 4;
    const REPLAY_A: &str = "@";
    let dir = tempfile::tempdir().unwrap();
    let mut live = Session::open(dir.path(), "abc").unwrap();
    let initial = live.projection().unwrap();
    let first = live
        .key(1, &initial.basis, "d", RECORD_A, false)
        .expect("record deletion");
    let second = live
        .key(2, &first.basis, "t", RECORD_A, false)
        .expect("record toggle");
    assert_eq!(second.text, "Bc");
    drop(live);
    let mut resumed = Session::open(dir.path(), "abc").unwrap();
    let result = resumed
        .key(3, &second.basis, REPLAY_A, 0, false)
        .expect("replay a");
    assert_eq!(result.text, "C");
    assert_eq!(result.sequence, 4);
}

#[test]
fn macro_retains_prefix_and_refusal_after_restart() {
    const RECORD_A: u8 = 4;
    const REPLAY_A: &str = "@";
    let dir = tempfile::tempdir().unwrap();
    let mut live = Session::open(dir.path(), "ab1").unwrap();
    let initial = live.projection().unwrap();
    let first = live.key(1, &initial.basis, "d", RECORD_A, false).unwrap();
    let second = live.key(2, &first.basis, "t", RECORD_A, false).unwrap();
    let result = live.key(3, &second.basis, REPLAY_A, 0, false).unwrap();
    assert_eq!(result.text, "1");
    assert_eq!(result.sequence, 3);
    let report = result.script.as_ref().unwrap();
    assert_eq!(report.applied, 1);
    assert_eq!(report.obstructed.as_ref().unwrap().step.entry, 2);
    assert_ne!(
        report.obstructed.as_ref().unwrap().step.receipt,
        report.transitions.first().unwrap().receipt
    );
    drop(live);
    let mut restarted = Session::open(dir.path(), "ab1").unwrap();
    assert_eq!(restarted.projection().unwrap(), result);
    assert_eq!(
        restarted.key(3, &second.basis, REPLAY_A, 0, false).unwrap(),
        result
    );
}

#[test]
fn recorded_repeat_uses_the_resolved_policy_and_stops_on_empty() {
    let dir = tempfile::tempdir().unwrap();
    let mut live = Session::open(dir.path(), "abcd").unwrap();
    let initial = live.projection().unwrap();
    let deletion = live.key(1, &initial.basis, "d", 4, false).unwrap();
    let repeated = live.key(2, &deletion.basis, "r", 4, false).unwrap();
    let toggle = live.key(3, &repeated.basis, TOGGLE, 0, false).unwrap();
    assert_eq!(toggle.text, "Cd");
    let prefix = live.step(4, &toggle.basis, "@", 0, false).unwrap();
    assert_eq!(prefix.text, "d");
    drop(live);
    let mut resumed = Session::open(dir.path(), "abcd").unwrap();
    assert_eq!(resumed.projection().unwrap(), prefix);
    let complete = resumed.key(4, &toggle.basis, "@", 0, false).unwrap();
    assert_eq!(complete.text, "");
    assert_eq!(complete.script.as_ref().unwrap().applied, 2);
    let stopped = resumed.key(6, &complete.basis, "@", 0, false).unwrap();
    assert_eq!(stopped.basis, complete.basis);
    let report = stopped.script.as_ref().unwrap();
    assert_eq!(report.applied, 0);
    assert_eq!(report.obstructed.as_ref().unwrap().reason, "no-ascii-byte");
    assert_eq!(report.obstructed.as_ref().unwrap().step.entry, 1);
    drop(resumed);
    let recovered = Session::open(dir.path(), "abcd").unwrap();
    assert_eq!(recovered.projection().unwrap(), stopped);
}
