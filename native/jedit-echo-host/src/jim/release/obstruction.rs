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
        STAGES[0],
        include_bytes!("../../../../../edict/jim/packages/selectToggle.cbor"),
        include_bytes!("../../../../../edict/jim/packages/checkToggle.cbor"),
        include_bytes!("../../../../../edict/jim/packages/reportStop.cbor"),
    ];
    let (genesis, release) = admit_sequence(realm, head, state, stages, SEQUENCE_UNITS).unwrap();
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
