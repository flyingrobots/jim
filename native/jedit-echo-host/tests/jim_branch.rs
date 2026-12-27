//! Exercise UTF-8 admission and recovery through the active host.
use jedit_echo_host::{jim::Session, rope::MAX_LEAF_BYTES};
use tempfile::tempdir;

#[test]
fn import_recovers_the_same_head_across_a_scalar_split() {
    let directory = tempdir().unwrap();
    let seed = "a".repeat(MAX_LEAF_BYTES - 1) + "😀\nend";
    let session = Session::open(directory.path(), &seed).unwrap();
    let initial = session.projection().unwrap();
    assert_eq!(initial.text, seed);
    let head = session.window_head().unwrap();
    let check = |host: &Session| {
        assert_eq!(host.window_head().unwrap(), head);
        assert_eq!(host.window(head, 4094..4099, 5).unwrap(), "a😀");
        assert_eq!(host.window(head, 4100..4103, 3).unwrap(), "end");
        assert!(host.window(head, 4094..4099, 4).is_err());
        assert!(host.window(head, 4096..4099, 3).is_err());
        assert!(host.window([0; 32], 4094..4099, 5).is_err());
    };
    check(&session);
    drop(session);
    let recovered = Session::open(directory.path(), &seed).unwrap();
    check(&recovered);
    assert_eq!(recovered.projection().unwrap(), initial);
}

#[test]
fn document_reopens_identical_children_and_observes_the_boundary() {
    use jedit_echo_host::jim::document::Document;
    let dir = tempdir().unwrap();
    let path = dir.path().join("doc");
    let seed = "x".repeat(MAX_LEAF_BYTES * 2);
    let doc = Document::create(&path, &seed).unwrap();
    let head = doc.session().window_head().unwrap();
    drop(doc);
    let doc = Document::reopen(&path).unwrap();
    assert_eq!(doc.session().window(head, 4095..4097, 2).unwrap(), "xx");
    assert_eq!(doc.session().window(head, 0..8192, 8192).unwrap(), seed);
    assert!(doc.session().window(head, 8192..8193, 1).is_err());
}

#[test]
fn leaf_window_tracks_edits() {
    let dir = tempdir().unwrap();
    let mut session = Session::open(dir.path(), "abc").unwrap();
    let head = session.window_head().unwrap();
    assert_eq!(session.window(head, 0..2, 2).unwrap(), "ab");
    let basis = session.projection().unwrap().basis;
    session.key(1, &basis, "x", 0, false).unwrap();
    assert!(session.window(head, 0..2, 2).is_err());
    assert_eq!(
        session
            .window(session.window_head().unwrap(), 0..2, 2)
            .unwrap(),
        "bc"
    );
}

#[test]
fn command_after_verified_branch_window() {
    let dir = tempdir().unwrap();
    let seed = "a".repeat(MAX_LEAF_BYTES) + "b";
    let mut session = Session::open(dir.path(), &seed).unwrap();
    let initial = session.projection().unwrap();
    let head = session.window_head().unwrap();
    let split = u64::try_from(MAX_LEAF_BYTES).unwrap();
    assert_eq!(session.window(head, split - 1..split + 1, 2).unwrap(), "ab");
    let result = session.key(1, &initial.basis, "l", 0, false);
    if result.is_err() {
        assert_eq!(session.window_head().unwrap(), head);
        assert_eq!(session.projection().unwrap(), initial);
    }
    let moved = result.unwrap();
    assert_eq!(moved.sequence, 1);
    assert_eq!(moved.cursor, 1);
    assert_eq!(moved.text, seed);
    assert_ne!(moved.basis, initial.basis);
    assert_eq!(moved.motion.as_ref().unwrap().order, 1);
    assert!(moved.evidence.is_none());
    assert_eq!(session.window_head().unwrap(), head);
    drop(session);
    let mut reopened = Session::open(dir.path(), &seed).unwrap();
    assert_eq!(reopened.projection().unwrap(), moved);
    assert_eq!(
        reopened.key(1, &initial.basis, "l", 0, false).unwrap(),
        moved
    );
    assert!(reopened.key(2, &moved.basis, "l", 0, false).is_err());
    assert_eq!(reopened.projection().unwrap(), moved);
    assert_eq!(reopened.window_head().unwrap(), head);
}

#[test]
fn full_branch_needs_no_window_and_never_admits_an_edit() {
    let dir = tempdir().unwrap();
    let seed = "ab".repeat(MAX_LEAF_BYTES);
    let mut session = Session::open(dir.path(), &seed).unwrap();
    let initial = session.projection().unwrap();
    for (key, modifiers, composing) in [("x", 0, false), ("l", 1, false), ("l", 0, true)] {
        assert!(session
            .key(1, &initial.basis, key, modifiers, composing)
            .is_err());
        assert_eq!(session.projection().unwrap(), initial);
    }
    let moved = session.key(1, &initial.basis, "l", 0, false).unwrap();
    assert_eq!(moved.cursor, 1);
    assert_eq!(moved.text, seed);
    assert_eq!(moved.motion.unwrap().order, 1);
}
