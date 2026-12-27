//! Direct file sessions use the real Echo publication log and compiled Jim release.
use jedit_echo_host::jim::Session;

#[test]
fn two_keys_and_reopen_share_a_single_receipt_chain() {
    let dir = tempfile::tempdir().unwrap();
    let mut session = Session::open(dir.path(), "abc").unwrap();
    let initial = session.projection().unwrap();
    let first = session.key(1, &initial.basis, "x", 0, false).unwrap();
    assert_eq!((&*first.text, &*first.register), ("bc", "a"));
    let second = session.key(2, &first.basis, "x", 0, false).unwrap();
    assert_eq!((&*second.text, &*second.register), ("c", "b"));
    assert_eq!(second.sequence, 2);
    let before = first.evidence.unwrap();
    let after = second.evidence.as_ref().unwrap();
    assert_eq!((before.order, after.order), (1, 2));
    assert_ne!(before.reading, after.reading);
    assert_eq!(before.release, after.release);
    drop(session);
    let mut recovered = Session::open(dir.path(), "abc").unwrap();
    assert_eq!(recovered.projection().unwrap(), second);
    assert_eq!(
        recovered.key(2, &first.basis, "x", 0, false).unwrap(),
        second
    );
    assert!(recovered.key(2, &first.basis, "y", 0, false).is_err());
    assert_eq!(recovered.projection().unwrap(), second);
}

#[test]
fn incompatible_genesis_and_concurrent_writers_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let live = Session::open(dir.path(), "abc").unwrap();
    assert!(Session::open(dir.path(), "abc").is_err());
    drop(live);
    assert!(Session::open(dir.path(), "different").is_err());
    assert!(Session::open(dir.path(), "abc").is_ok());
}

#[test]
fn obstruction_leaves_the_projection_and_sequence_available() {
    for (text, key, modifiers, composing) in [
        ("abc", "y", 0, false),
        ("abc", "~", 4, false),
        ("abc", "~", 0, true),
        ("abc", "`", 0, false),
        ("", "~", 0, false),
        ("1", "~", 0, false),
        ("é", "~", 0, false),
        ("abc", "x", 1, false),
        ("abc", "x", 0, true),
        ("", "x", 0, false),
        ("é", "x", 0, false),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let mut live = Session::open(dir.path(), text).unwrap();
        let initial = live.projection().unwrap();
        assert!(live
            .key(1, &initial.basis, key, modifiers, composing)
            .is_err());
        drop(live);
        let recovered = Session::open(dir.path(), text).unwrap();
        assert_eq!(recovered.projection().unwrap(), initial);
    }
}

#[test]
fn leaf_boundary_preserves_the_remainder_without_unicode_splitting() {
    let dir = tempfile::tempdir().unwrap();
    let remainder = "é".repeat(2047) + "\n";
    let full = format!("a{remainder}");
    assert_eq!(full.len(), 4096);
    assert!(
        matches!(Session::open(dir.path(),&format!("{full}{full}b")),Err(e) if e=="file-too-large")
    );
    let mut live = Session::open(dir.path(), &full).unwrap();
    let initial = live.projection().unwrap();
    let view = live.key(1, &initial.basis, "x", 0, false).unwrap();
    assert_eq!(view.text, remainder);
    assert_eq!(
        live.key(2, &view.basis, "x", 0, false).unwrap_err(),
        "key-obstructed"
    );
    assert_eq!(live.projection().unwrap(), view);
}

#[test]
fn one_byte_deletion_has_a_recoverable_empty_projection() {
    let dir = tempfile::tempdir().unwrap();
    let mut live = Session::open(dir.path(), "a").unwrap();
    let initial = live.projection().unwrap();
    let empty = live.key(1, &initial.basis, "x", 0, false).unwrap();
    assert_eq!((&*empty.text, &*empty.register), ("", "a"));
    drop(live);
    let reopened = Session::open(dir.path(), "a").unwrap();
    assert_eq!(reopened.projection().unwrap(), empty);
}

#[test]
fn a_foreign_basis_or_invalid_event_cannot_advance_the_file() {
    let local = tempfile::tempdir().unwrap();
    let foreign = tempfile::tempdir().unwrap();
    let mut live = Session::open(local.path(), "abc").unwrap();
    let other = Session::open(foreign.path(), "abc")
        .unwrap()
        .projection()
        .unwrap();
    let initial = live.projection().unwrap();
    assert_ne!(initial.basis, other.basis);
    for (sequence, basis, key, modifiers, code) in [
        (1, &other.basis, "x", 0, "stale-basis"),
        (2, &initial.basis, "x", 0, "stale-basis"),
        (1, &initial.basis, "", 0, "invalid-key"),
        (1, &initial.basis, "x", 16, "invalid-key"),
        (
            1,
            &initial.basis,
            "123456789012345678901234567890123",
            0,
            "invalid-key",
        ),
    ] {
        assert_eq!(
            live.key(sequence, basis, key, modifiers, false)
                .unwrap_err(),
            code
        );
        assert_eq!(live.projection().unwrap(), initial);
    }
}

#[test]
fn a_damaged_realm_cannot_be_reinitialized_as_a_fresh_file() {
    let dir = tempfile::tempdir().unwrap();
    drop(Session::open(dir.path(), "abc").unwrap());
    let wal = dir.path().join("realm.wal");
    let mut bytes = std::fs::read(&wal).unwrap();
    bytes.pop().unwrap();
    std::fs::write(&wal, &bytes).unwrap();
    assert!(matches!(Session::open(dir.path(),"abc"),Err(e) if e=="realm-unavailable"));
    assert_eq!(std::fs::read(wal).unwrap(), bytes);
}

#[test]
fn initialization_can_retry_before_the_first_image_was_published() {
    for residue in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("realm.lock"), []).unwrap();
        if residue {
            std::fs::write(dir.path().join("realm.next"), b"interrupted").unwrap();
        }
        let session = Session::open(dir.path(), "abc").expect("retry unmarked genesis");
        let initial = session.projection().unwrap();
        assert_eq!((initial.text.as_str(), initial.sequence), ("abc", 0));
        drop(session);
        let recovered = Session::open(dir.path(), "abc").unwrap();
        assert_eq!(recovered.projection().unwrap(), initial);
    }
}

#[test]
fn initialization_cannot_replace_a_lost_image_after_publication() {
    let dir = tempfile::tempdir().unwrap();
    drop(Session::open(dir.path(), "abc").unwrap());
    let wal = dir.path().join("realm.wal");
    std::fs::remove_file(&wal).unwrap();
    assert!(matches!(Session::open(dir.path(), "abc"), Err(code) if code == "realm-unavailable"));
    assert!(!wal.try_exists().unwrap());
}

#[test]
fn no_argument_cannot_start_another_writer() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("realm");
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_jedit-echo-host"))
        .env("JEDIT_ECHO_WAL_DIR", &root)
        .output()
        .unwrap();
    assert!(!output.status.success());
    assert!(!root.exists());
    assert!(output.stdout.is_empty());
}
