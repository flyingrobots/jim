use super::*;

#[test]
fn recovery_resolves_the_lost_race_in_a_separate_tick() {
    let dir = tempfile::tempdir().unwrap();
    let mut live = Session::open(dir.path(), "abc").unwrap();
    let initial = live.projection().unwrap();
    let event = Key {
        positions: None,
        sequence: 1,
        basis: &initial.basis,
        key: "x",
        modifiers: 0,
        composing: false,
    };
    // Inject a second private attempt at the same parent. Production ingress
    // coalesces identical payloads before evaluation.
    let original_head = live.snapshot().unwrap().head;
    let losing_attempt = [9; 32];
    let losing = live.prepare(&event, losing_attempt).unwrap();
    let winner = live.key(1, &initial.basis, "x", 0, false).unwrap();
    let committed_head = live.snapshot().unwrap().head;
    assert_ne!(original_head, committed_head);
    let Decision::Pending(conflict) = live.realm.settle(losing).unwrap() else {
        panic!("stale proposal published")
    };
    assert_eq!(live.realm.position(), 1);
    assert_eq!(live.projection().unwrap(), winner);
    drop(live);
    let resolved = Session::open(dir.path(), "abc").unwrap();
    let terminal = resolved.realm.terminal(losing_attempt).unwrap();
    assert_eq!(terminal.order, 3);
    // The resolver must attest both text heads as well as the losing
    // outcome. The realm's parent identities cover more than text.
    let stale = map(vec![
        ("outcome", b(conflict.outcome)),
        ("expected", b(original_head)),
        ("current", b(committed_head)),
        ("disposition", b(b"stale-basis")),
    ]);
    assert_eq!(
        terminal.observation,
        hash(b"echo:effect-observation:v1\0", &encode(&stale).unwrap())
    );
    let receipt = *terminal;
    assert_eq!(resolved.realm.position(), 2);
    assert_eq!(resolved.projection().unwrap(), winner);
    drop(resolved);
    let replayed = Session::open(dir.path(), "abc").unwrap();
    assert_eq!(replayed.realm.terminal(losing_attempt), Some(&receipt));
    assert_eq!(replayed.realm.position(), 2);
    assert_eq!(replayed.projection().unwrap(), winner);
}

#[test]
fn motion_has_one_authenticated_terminal_across_recovery() {
    let dir = tempfile::tempdir().unwrap();
    let mut live = Session::open(dir.path(), "ab").unwrap();
    let before = live.projection().unwrap();
    for (key, modifiers, composing) in [("l", 1, false), ("l", 0, true)] {
        assert!(live
            .key(1, &before.basis, key, modifiers, composing)
            .is_err());
        assert_eq!(live.realm.position(), 0);
    }
    let moved = live.key(1, &before.basis, "l", 0, false).unwrap();
    let snapshot = live.snapshot().unwrap();
    let terminal = *live.realm.terminal(snapshot.attempt).unwrap();
    assert_eq!(terminal.observation, snapshot.observation);
    let proof = moved.motion.as_ref().unwrap();
    assert_eq!(proof.receipt, hex::encode(terminal.identity));
    assert_eq!(proof.order, terminal.order);
    assert_eq!(proof.attempt, hex::encode(snapshot.attempt));
    assert_eq!(live.realm.position(), 1);
    drop(live);
    let mut recovered = Session::open(dir.path(), "ab").unwrap();
    assert_eq!(
        recovered.key(1, &before.basis, "l", 0, false).unwrap(),
        moved
    );
    assert!(recovered.key(2, &before.basis, "x", 0, false).is_err());
    assert_eq!(recovered.realm.position(), 1);
    assert_eq!(recovered.realm.terminal(snapshot.attempt), Some(&terminal));
}

#[test]
fn motion_and_retry_preserve_local_register_history() {
    let dir = tempfile::tempdir().unwrap();
    let mut live = Session::open(dir.path(), "ab").unwrap();
    let before = live.projection().unwrap();
    let mut history = registers::History::new(&live).unwrap();
    history.yank(&live, &before.basis, 0..1).unwrap();
    let prior = history.head().unwrap().clone();

    let moved = history
        .key(&mut live, 1, &before.basis, "l", 0, false)
        .unwrap();
    assert_eq!(live.realm.position(), 1);
    assert!(history.entries().eq([&prior]));
    let retry = history
        .key(&mut live, 1, &before.basis, "l", 0, false)
        .unwrap();
    assert_eq!(retry, moved);
    assert_eq!(live.realm.position(), 1);
    assert!(history.entries().eq([&prior]));

    history.yank(&live, &moved.basis, 1..2).unwrap();
    let latest = history.head().unwrap();
    assert_eq!(latest.sequence, prior.sequence + 1);
    assert_eq!(latest.text, "b");
    assert!(history.entries().eq([latest, &prior]));
}
