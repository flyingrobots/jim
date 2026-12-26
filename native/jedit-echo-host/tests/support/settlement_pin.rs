//! Exercise policy construction only. The observer supplies distinct stages
//! at admission, where Echo checks the read and write footprints.
use super::{declared, exact_policy, PACKAGE};
use warp_core::fenced_realm::Fence;

#[test]
fn every_stage_must_match_its_pin() {
    let release = declared();
    let stage = || (release.identity, PACKAGE.to_vec());
    let stages = std::array::from_fn(|_| stage());
    let policy = exact_policy(&release);
    let single = policy.identity();
    let sequence = policy.with_effect_sequence(stages).unwrap();
    assert_ne!(sequence.identity(), single);

    for position in 0..4 {
        let mut changed = std::array::from_fn(|_| stage());
        let (pin, _) = &mut changed[position];
        pin[0] ^= 1;
        assert!(
            changed[position].1.as_slice() == PACKAGE,
            "keep valid compiler output"
        );
        assert!(exact_policy(&release)
            .with_effect_sequence(changed)
            .is_err());
    }
}

#[test]
fn transfer_changes_the_anchor_of_the_same_attempt() {
    let attempt = declared().identity;
    let original = Fence {
        realm: [1; 32],
        epoch: 1,
    };
    let successor = Fence {
        epoch: original.epoch + 1,
        ..original
    };
    assert_ne!(original.anchor(attempt), successor.anchor(attempt));
}
