//! RFC 0002 physical probe. The retained package accepts a seeded graph, two
//! authored edits on one head and a fixed grant. It has no portable import.
use super::*;
use warp_core::{EchoOperationActionCoordinateV1 as Coordinate, EchoOperationEffectArmV1 as Arm};

struct Race {
    submissions: [Hash; 2],
    decided: [EchoOperationActionOutcomeV1; 2],
    recovered: [EchoOperationActionOutcomeV1; 2],
    before: Basis,
    committed: Basis,
    after_retry: Basis,
    winner_text: Vec<u8>,
    recovered_text: Vec<u8>,
    redelivered: [Hash; 2],
}

#[test]
#[ignore = "red until the Echo trial adapter lands"]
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
    assert_eq!(race.after_retry, race.committed);
    assert_eq!(race.redelivered, race.submissions);
    assert_eq!(race.recovered_text, race.winner_text);
}

fn observe_race() -> Option<Race> {
    None
}

#[test]
#[ignore = "red until the Echo trial adapter lands"]
fn drift_in_a_locked_package_fails_before_installation() {
    let mut altered = PACKAGE.to_vec();
    *altered.last_mut().unwrap() ^= 1;
    assert!(verified_package(PACKAGE));
    assert!(!verified_package(&altered));
}

fn verified_package(_bytes: &[u8]) -> bool {
    false
}
