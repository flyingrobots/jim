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
