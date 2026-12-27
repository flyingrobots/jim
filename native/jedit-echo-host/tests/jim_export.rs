//! Exercise real file effects and an independently recovered Echo realm.
use jedit_echo_host::jim::document::Document;
use sha2::{Digest, Sha256};
use std::fs;
use tempfile::tempdir;

#[test]
fn saved_head_survives_later_edits_and_never_replays_an_export() {
    let root = tempdir().unwrap();
    let dir = root.path().join("realm");
    let target = root.path().join("copy");
    let mut doc = Document::create(&dir, "aBéb").unwrap();
    let initial = doc.session().projection().unwrap();
    let edited = doc.key(1, &initial.basis, "x", 0, false).unwrap();
    assert_eq!(
        doc.export(&initial.basis, &target).unwrap_err(),
        "stale-basis"
    );
    assert!(!target.exists());
    assert_eq!(doc.checkpoint().unwrap(), None);
    let saved = doc.export(&edited.basis, &target).unwrap();
    assert_eq!(fs::read(&target).unwrap(), "Béb".as_bytes());
    assert_eq!(saved.digest, hex::encode(Sha256::digest("Béb")));
    assert_eq!(saved.head, edited.evidence.as_ref().unwrap().edit.head);
    assert_eq!(saved.basis, edited.basis);
    assert_eq!(saved.checkpoint_id.len(), 64);
    assert_eq!(doc.session().projection().unwrap(), edited);
    let later = doc.key(2, &edited.basis, "x", 0, false).unwrap();
    assert!(doc.export(&later.basis, &target).is_err());
    assert_eq!(fs::read(&target).unwrap(), "Béb".as_bytes());
    drop(doc);
    fs::remove_file(&target).unwrap();
    let reopened = Document::reopen(&dir).unwrap();
    assert_eq!(reopened.session().projection().unwrap(), later);
    assert_eq!(reopened.checkpoint().unwrap(), Some(saved));
    assert!(!target.exists());
}

#[test]
fn failed_publication_does_not_declare_a_save() {
    let root = tempdir().unwrap();
    let dir = root.path().join("realm");
    let mut doc = Document::create(&dir, "ab").unwrap();
    let view = doc.session().projection().unwrap();
    assert!(doc.export(&view.basis, &dir.join("hidden")).is_err());
    assert!(!dir.join("hidden").exists());
    assert!(doc.export(&view.basis, root.path()).is_err());
    drop(doc);
    assert_eq!(Document::reopen(&dir).unwrap().checkpoint().unwrap(), None);
}

#[test]
fn damaged_or_missing_receipts_are_distinct_from_never_saved() {
    let root = tempdir().unwrap();
    let dir = root.path().join("realm");
    let mut doc = Document::create(&dir, "").unwrap();
    let view = doc.session().projection().unwrap();
    doc.export(&view.basis, &root.path().join("empty")).unwrap();
    drop(doc);
    let receipt = dir.join("saved");
    fs::write(&receipt, b"x").unwrap();
    assert_eq!(
        Document::reopen(&dir).err().unwrap(),
        "invalid-export-record"
    );
    fs::remove_file(receipt).unwrap();
    assert_eq!(
        Document::reopen(&dir).err().unwrap(),
        "missing-export-record"
    );
    fs::remove_file(dir.join("origin")).unwrap();
    assert_eq!(Document::reopen(&dir).err().unwrap(), "missing-import");
}

#[test]
fn a_bare_filename_resolves_against_the_working_directory() {
    let root = tempdir().unwrap();
    let mut doc = Document::create(&root.path().join("realm"), "abc").unwrap();
    let view = doc.session().projection().unwrap();
    let reserved = tempfile::NamedTempFile::new_in(".").unwrap();
    let name = reserved.path().file_name().unwrap().to_owned();
    reserved.close().unwrap();
    doc.export(&view.basis, std::path::Path::new(&name))
        .unwrap();
    let bytes = fs::read(&name).unwrap();
    fs::remove_file(name).unwrap();
    assert_eq!(bytes, b"abc");
}

#[test]
fn directory_only_spellings_never_create_a_file() {
    let root = tempdir().unwrap();
    let mut doc = Document::create(&root.path().join("realm"), "abc").unwrap();
    let view = doc.session().projection().unwrap();
    for name in ["child/", "child/.", "child/./"] {
        let path = root.path().join(name);
        assert!(doc.export(&view.basis, &path).is_err());
        assert!(!root.path().join("child").exists());
        assert_eq!(doc.checkpoint().unwrap(), None);
    }
}

#[test]
fn foreign_unsaved_record_cannot_hide_a_saved_head() {
    let root = tempdir().unwrap();
    let dir = root.path().join("realm");
    let foreign = root.path().join("other");
    let mut doc = Document::create(&dir, "abc").unwrap();
    let view = doc.session().projection().unwrap();
    doc.export(&view.basis, &root.path().join("copy")).unwrap();
    drop(doc);
    drop(Document::create(&foreign, "abc").unwrap());
    fs::copy(foreign.join("saved"), dir.join("saved")).unwrap();
    assert_eq!(
        Document::reopen(&dir).err().unwrap(),
        "invalid-export-record"
    );
}

#[test]
fn exclusive_export_preserves_a_competing_writer_and_the_last_checkpoint() {
    let root = tempdir().unwrap();
    let mut doc = Document::create(&root.path().join("realm"), "aL").unwrap();
    let basis = doc.session().projection().unwrap().basis;
    let saved = doc.export(&basis, &root.path().join("first")).unwrap();
    let basis = doc.key(1, &basis, "x", 0, false).unwrap().basis;
    let target = root.path().join("copy");
    for original in [Some(b"B"), None] {
        if let Some(bytes) = original {
            fs::write(&target, bytes).unwrap();
            assert_eq!(fs::read(&target).unwrap(), bytes);
        } else {
            assert!(!target.try_exists().unwrap());
        }
        fs::write(&target, b"X").unwrap();
        let refusal = doc.export(&basis, &target).unwrap_err();
        assert_eq!(fs::read(&target).unwrap(), b"X");
        assert_eq!(doc.checkpoint().unwrap().as_ref(), Some(&saved));
        assert_eq!(refusal, "ExportGuaranteeUnavailable");
        fs::remove_file(&target).unwrap();
    }
}
