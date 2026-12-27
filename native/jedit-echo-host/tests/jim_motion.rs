//! Physical cursor motion must survive Echo recovery without creating an edit.
use jedit_echo_host::jim::Session;
use tempfile::tempdir;

#[test]
fn single_leaf_motion_control() {
    let dir = tempdir().unwrap();
    let mut session = Session::open(dir.path(), "ab").unwrap();
    let initial = session.projection().unwrap();
    let head = session.window_head().unwrap();
    assert_eq!(session.window(head, 0..2, 2).unwrap(), "ab");
    let moved = session.key(1, &initial.basis, "l", 0, false).unwrap();
    assert_eq!(moved.sequence, 1);
    assert_eq!(moved.cursor, 1);
    assert_eq!(moved.text, "ab");
    assert_ne!(moved.basis, initial.basis);
    assert_eq!(session.window_head().unwrap(), head);
    assert!(moved.register.is_empty());
    assert!(moved.evidence.is_none());
    drop(session);
    let mut reopened = Session::open(dir.path(), "ab").unwrap();
    assert_eq!(reopened.projection().unwrap(), moved);
    assert_eq!(reopened.window_head().unwrap(), head);
    assert_eq!(
        reopened.key(1, &initial.basis, "l", 0, false).unwrap(),
        moved
    );
    assert!(reopened.key(2, &initial.basis, "x", 0, false).is_err());
    assert_eq!(reopened.projection().unwrap(), moved);
}

#[test]
fn motion_requires_two_ascii_positions_in_one_leaf() {
    for seed in ["", "a", "éa", "aé"] {
        let dir = tempdir().unwrap();
        let mut session = Session::open(dir.path(), seed).unwrap();
        let before = session.projection().unwrap();
        let head = session.window_head().unwrap();
        assert!(session.key(1, &before.basis, "l", 0, false).is_err());
        assert_eq!(session.projection().unwrap(), before);
        assert_eq!(session.window_head().unwrap(), head);
    }
}
