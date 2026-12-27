//! Recover caller-held anchor records against actual Echo decisions.
use jedit_echo_host::jim::anchors::{Anchor, AnchorError, Consumer, Location};
use jedit_echo_host::jim::Session;
use tempfile::tempdir;

#[test]
fn all_editor_consumers_follow_the_same_committed_edit_after_restart() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "aéb").unwrap();
    let initial = session.projection().unwrap();
    let consumers = [
        Consumer::Selection,
        Consumer::Comment,
        Consumer::Diagnostic,
        Consumer::AgentTarget,
    ];
    let records = consumers.map(|consumer| {
        let anchor = session
            .anchor(&initial.basis, consumer, Location::Interval(1, 4))
            .unwrap();
        (anchor.id(), anchor.bytes())
    });
    let identities: std::collections::BTreeSet<_> = records.iter().map(|record| record.0).collect();
    assert_eq!(identities.len(), consumers.len());
    let committed = session.key(1, &initial.basis, "x", 0, false).unwrap();
    let receipt = committed.evidence.unwrap().receipt;
    drop(session);
    let reopened = Session::open(root.path(), "aéb").unwrap();
    for (consumer, (id, bytes)) in consumers.into_iter().zip(records) {
        let restored = Anchor::restore(id, &bytes).unwrap();
        assert_eq!(restored.bytes(), bytes);
        let answer = reopened.resolve_anchor(&restored).unwrap();
        assert_eq!(answer.id, id);
        assert_eq!(answer.consumer, consumer);
        assert_eq!(answer.location, Location::Interval(0, 3));
        assert_eq!(answer.basis, committed.basis);
        assert_eq!(answer.evidence.unwrap().receipt, receipt);
    }
}

#[test]
fn an_anchor_cannot_silently_retarget_a_replacement_or_skip_an_edit() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "aA").unwrap();
    let basis = session.projection().unwrap().basis;
    let anchor = session
        .anchor(&basis, Consumer::AgentTarget, Location::Interval(0, 1))
        .unwrap();
    let point = session
        .anchor(&basis, Consumer::Selection, Location::Right(1))
        .unwrap();
    assert_eq!(
        session.resolve_anchor(&point).unwrap().location,
        Location::Right(1)
    );
    let toggled = session.key(1, &basis, "~", 0, false).unwrap();
    assert!(matches!(
        session.resolve_anchor(&anchor),
        Err(AnchorError::Swallowed)
    ));
    assert_eq!(
        session.resolve_anchor(&point).unwrap().location,
        Location::Right(1)
    );
    assert!(matches!(
        session.anchor(&basis, Consumer::Comment, Location::Left(0)),
        Err(AnchorError::StaleBasis)
    ));
    session.key(2, &toggled.basis, "~", 0, false).unwrap();
    assert!(matches!(
        session.resolve_anchor(&anchor),
        Err(AnchorError::MissingHistory)
    ));
}

#[test]
fn capture_rejects_invalid_utf8_positions_and_foreign_buffers() {
    let root = tempdir().unwrap();
    let session = Session::open(root.path(), "é").unwrap();
    let basis = session.projection().unwrap().basis;
    for target in [
        Location::Left(1),
        Location::Interval(0, 1),
        Location::Interval(2, 2),
        Location::Interval(2, 0),
        Location::Right(3),
    ] {
        assert!(matches!(
            session.anchor(&basis, Consumer::Comment, target),
            Err(AnchorError::InvalidLocation)
        ));
    }
    let anchor = session
        .anchor(&basis, Consumer::Comment, Location::Left(2))
        .unwrap();
    let other = tempdir().unwrap();
    let foreign = Session::open(other.path(), "é").unwrap();
    assert!(matches!(
        foreign.resolve_anchor(&anchor),
        Err(AnchorError::ForeignBuffer)
    ));
    let bytes = anchor.bytes();
    for length in 0..bytes.len() {
        assert!(Anchor::restore(anchor.id(), &bytes[..length]).is_err());
    }
    let mut damaged = bytes;
    damaged[0] ^= 1;
    assert!(Anchor::restore(anchor.id(), &damaged).is_err());
}

#[test]
fn a_mark_follows_its_character_until_that_character_is_deleted() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "abc").unwrap();
    let basis = session.projection().unwrap().basis;
    let mark = session.mark(&basis, 1).unwrap();
    let first = session.key(1, &basis, "x", 0, false).unwrap();
    let shifted = session.resolve_anchor(&mark).unwrap();
    assert_eq!(shifted.consumer, Consumer::Mark);
    assert_eq!(shifted.location, Location::Interval(0, 1));
    assert_eq!(shifted.basis, first.basis);
    assert_eq!(shifted.id, mark.id());
    assert_eq!(
        shifted.evidence.unwrap().receipt,
        first.evidence.unwrap().receipt
    );
    let rebound = session.mark(&first.basis, 0).unwrap();
    session.key(2, &first.basis, "x", 0, false).unwrap();
    assert_eq!(
        session.resolve_anchor(&rebound).unwrap_err(),
        AnchorError::Swallowed
    );
    assert_eq!(
        session.resolve_anchor(&mark).unwrap_err(),
        AnchorError::MissingHistory
    );
}

#[test]
fn marks_require_one_complete_scalar_at_the_observed_basis() {
    let root = tempdir().unwrap();
    let session = Session::open(root.path(), "éa").unwrap();
    let basis = session.projection().unwrap().basis;
    let mark = session.mark(&basis, 0).unwrap();
    let restored = Anchor::restore(mark.id(), &mark.bytes()).unwrap();
    assert_eq!(
        session.resolve_anchor(&restored).unwrap().location,
        Location::Interval(0, 2)
    );
    for offset in [1, 3, u64::MAX] {
        assert!(matches!(
            session.mark(&basis, offset),
            Err(AnchorError::InvalidLocation)
        ));
    }
    for location in [Location::Left(0), Location::Interval(0, 3)] {
        assert!(matches!(
            session.anchor(&basis, Consumer::Mark, location),
            Err(AnchorError::InvalidLocation)
        ));
    }
    assert!(matches!(
        session.mark("stale", 0),
        Err(AnchorError::StaleBasis)
    ));
}
