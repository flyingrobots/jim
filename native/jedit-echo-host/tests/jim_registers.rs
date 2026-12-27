//! Register witnesses over real Jim projections and reopened Echo decisions.
use jedit_echo_host::jim::{
    registers::{History, Origin, Register, Shape},
    Session,
};
use sha2::{Digest, Sha256};
use tempfile::tempdir;

#[test]
fn settled_entries_follow_their_own_receipts_across_repeat_and_recovery() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "abc").unwrap();
    let mut ring = History::new(&session).unwrap();
    assert!(ring.head().is_none());
    assert!(ring.cycle().next().is_none());
    let genesis = session.projection().unwrap();
    ring.yank(&session, &genesis.basis, 0..1).unwrap();
    let copy = ring.head().unwrap().clone();
    let first = ring
        .key(&mut session, 1, &genesis.basis, "x", 0, false)
        .unwrap();
    let settled = first.evidence.as_ref().unwrap();
    let removed = ring.head().unwrap().clone();
    assert_eq!(removed.name, Register::Unnamed);
    assert_eq!(removed.shape, Shape::Characterwise);
    assert_eq!(removed.text, "a");
    assert_eq!(removed.digest, hex::encode(Sha256::digest(b"a")));
    assert_eq!(removed.source_range, 0..1);
    assert_eq!(removed.source_basis, settled.reading);
    assert_eq!(removed.source_basis, copy.source_basis);
    assert_eq!(removed.source_head, settled.edit.prior_head);
    assert_eq!(removed.source_head, copy.source_head);
    assert_eq!(removed.command_id, settled.attempt);
    assert_eq!(
        removed.origin,
        Origin::Settled {
            receipt: settled.receipt.clone(),
            order: settled.order
        }
    );
    assert_eq!(
        ring.key(&mut session, 1, &genesis.basis, "x", 0, false)
            .unwrap(),
        first
    );
    assert!(ring
        .key(&mut session, 2, &first.basis, "?", 0, false)
        .is_err());
    assert_eq!(ring.entries().count(), 2);
    drop(session);
    let mut session = Session::open(root.path(), "abc").unwrap();
    let repeated = ring
        .key(&mut session, 2, &first.basis, ".", 0, false)
        .unwrap();
    let second = repeated.evidence.as_ref().unwrap();
    assert_eq!(second.repeat.as_ref().unwrap().receipt, settled.receipt);
    let newer = ring.head().unwrap().clone();
    assert_eq!(newer.text, "b");
    assert_eq!(newer.source_basis, second.reading);
    assert_eq!(newer.source_head, settled.edit.head);
    assert_eq!(newer.command_id, second.attempt);
    assert_eq!(
        newer.origin,
        Origin::Settled {
            receipt: second.receipt.clone(),
            order: second.order
        }
    );
    assert_ne!(newer.command_id, removed.command_id);
    let changed = ring
        .key(&mut session, 3, &repeated.basis, "~", 0, false)
        .unwrap();
    let change = ring.head().unwrap().clone();
    assert_eq!(change.text, "c");
    assert_eq!(changed.text, "C");
    assert_eq!(change.command_id, changed.evidence.unwrap().attempt);
    assert_eq!(
        ring.cycle().take(5).collect::<Vec<_>>(),
        [&change, &newer, &removed, &copy, &change]
    );
    assert_eq!(ring.head(), Some(&change));
    drop(session);
    let reopened = Session::open(root.path(), "abc").unwrap();
    let restored = History::new(&reopened).unwrap();
    assert_eq!(restored.entries().count(), 1);
    assert_eq!(restored.head().unwrap().origin, change.origin);
    assert_eq!(restored.head().unwrap().source_basis, change.source_basis);
    assert_eq!(restored.head().unwrap().command_id, change.command_id);
}

#[test]
fn yank_is_a_checked_read_and_eviction_cannot_rewrite_older_evidence() {
    let root = tempdir().unwrap();
    let session = Session::open(root.path(), "aéb").unwrap();
    let before = session.projection().unwrap();
    let mut ring = History::new(&session).unwrap();
    for invalid in [1..2, 2..3, 3..3, 0..5] {
        assert!(ring.yank(&session, &before.basis, invalid).is_err());
    }
    assert!(ring.yank(&session, "stale", 1..3).is_err());
    assert!(ring.head().is_none());
    for _ in 0..9 {
        ring.yank(&session, &before.basis, 1..3).unwrap();
    }
    let head = ring.head().unwrap();
    assert_eq!(head.text, "é");
    assert_eq!(head.source_range, 1..3);
    assert_eq!(head.digest, hex::encode(Sha256::digest("é".as_bytes())));
    assert_eq!(
        head.origin,
        Origin::Yank {
            basis: before.basis.clone()
        }
    );
    assert_eq!(
        ring.entries()
            .map(|entry| entry.sequence)
            .collect::<Vec<_>>(),
        [9, 8, 7, 6, 5, 4, 3, 2]
    );
    let ids: std::collections::BTreeSet<_> = ring.entries().map(|e| &e.command_id).collect();
    assert_eq!(ids.len(), 8);
    assert_eq!(before, session.projection().unwrap());
    drop(session);
    let reopened = Session::open(root.path(), "aéb").unwrap();
    assert!(History::new(&reopened).unwrap().head().is_none());
    assert_eq!(ring.head(), Some(head));
}

#[test]
fn a_ring_cannot_follow_a_foreign_or_skipped_transition() {
    let a = tempdir().unwrap();
    let b = tempdir().unwrap();
    let mut first = Session::open(a.path(), "abc").unwrap();
    let mut other = Session::open(b.path(), "abc").unwrap();
    let mut ring = History::new(&first).unwrap();
    let foreign = other.projection().unwrap();
    assert!(ring.yank(&other, &foreign.basis, 0..1).is_err());
    assert!(ring
        .key(&mut other, 1, &foreign.basis, "x", 0, false)
        .is_err());
    assert_eq!(other.projection().unwrap(), foreign);
    let original = first.projection().unwrap();
    let bypass = first.key(1, &original.basis, "x", 0, false).unwrap();
    assert!(ring
        .key(&mut first, 2, &bypass.basis, "x", 0, false)
        .is_err());
    assert!(ring.yank(&first, &bypass.basis, 0..1).is_err());
    assert!(ring.head().is_none());
    assert_eq!(first.projection().unwrap(), bypass);
}

#[test]
fn retry_cannot_displace_a_more_recent_local_copy() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "abcd").unwrap();
    let initial = session.projection().unwrap();
    let mut ring = History::new(&session).unwrap();
    let first = ring
        .key(&mut session, 1, &initial.basis, "x", 0, false)
        .unwrap();
    let settled = ring.head().unwrap().clone();
    ring.yank(&session, &first.basis, 1..3).unwrap();
    let copy = ring.head().unwrap().clone();
    assert_eq!(copy.text, "cd");
    assert_eq!(copy.source_head, first.evidence.as_ref().unwrap().edit.head);
    assert_eq!(
        ring.key(&mut session, 1, &initial.basis, "x", 0, false)
            .unwrap(),
        first
    );
    assert_eq!(ring.entries().collect::<Vec<_>>(), [&copy, &settled]);
    assert_eq!(session.projection().unwrap().register, "a");
    let replay = History::new(&session).unwrap();
    assert_eq!(replay.head(), Some(&settled));
}

#[test]
fn macro_history_retains_both_writes_once_in_receipt_order() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "abc").unwrap();
    let mut ring = History::new(&session).unwrap();
    let initial = session.projection().unwrap();
    let first = ring
        .key(&mut session, 1, &initial.basis, "d", 4, false)
        .unwrap();
    let ready = ring
        .key(&mut session, 2, &first.basis, "t", 4, false)
        .unwrap();
    let played = ring
        .key(&mut session, 3, &ready.basis, "@", 0, false)
        .unwrap();
    let steps = &played.script.as_ref().unwrap().transitions;
    assert_eq!(ring.entries().len(), 4);
    for (entry, step) in ring.entries().take(2).zip(steps.iter().rev()) {
        assert_eq!(entry.command_id, step.attempt);
        assert_eq!(entry.source_head, step.prior_head);
        assert!(matches!(&entry.origin, Origin::Settled {receipt, ..} if receipt == &step.receipt));
    }
    let writes = ring.entries().cloned().collect::<Vec<_>>();
    assert_eq!(writes[0].text, "c");
    assert_eq!(writes[1].text, "B");
    assert_eq!(
        ring.key(&mut session, 3, &ready.basis, "@", 0, false)
            .unwrap(),
        played
    );
    assert!(ring.entries().eq(&writes));
}
