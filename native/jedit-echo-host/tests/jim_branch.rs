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
