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
