use jedit_echo_host::jim::document::Document;
use std::fs;
use tempfile::tempdir;

#[test]
fn delayed_publication_recovers_the_original_leaf_and_compares_without_moving_head() {
    let root = tempdir().unwrap();
    let dir = root.path().join("realm");
    let path = |name| root.path().join(name);
    let mut doc = Document::create(&dir, "xaéa").unwrap();
    let initial = doc.session().projection().unwrap();
    let a = doc.key(1, &initial.basis, "x", 0, false).unwrap();
    let pending = doc.prepare_postcard(&a.basis).unwrap();
    let b = doc.key(2, &a.basis, "x", 0, false).unwrap();
    let (saved, card) = doc
        .publish_postcard(pending, &path("file"), &path("card"))
        .unwrap();
    card.unwrap();
    assert_eq!(saved.basis, a.basis);
    assert_eq!(fs::read(path("file")).unwrap(), a.text.as_bytes());
    doc.export(&b.basis, &path("later")).unwrap();
    drop(doc);
    let doc = Document::reopen(&dir).unwrap();
    let bytes = fs::read(path("card")).unwrap();
    let json = std::str::from_utf8(&bytes).unwrap();
    assert!(!json.contains("aéa") && !json.contains(root.path().to_str().unwrap()));
    let inspect = |file: &[u8], basis: &str| doc.inspect_postcard(&bytes, file, basis);
    let result = inspect(a.text.as_bytes(), &b.basis).unwrap();
    assert_eq!(result.saved, saved);
    assert_eq!(result.historical, a.text);
    assert_eq!(result.current_basis, b.basis);
    assert_eq!(result.first_difference, Some(0));
    assert_eq!(
        inspect(b"changed", &b.basis).unwrap_err(),
        "artifact-changed"
    );
    assert_eq!(
        inspect(a.text.as_bytes(), &a.basis).unwrap_err(),
        "stale-basis"
    );
    assert_eq!(doc.session().projection().unwrap(), b);
    assert_eq!(doc.checkpoint().unwrap().unwrap().basis, b.basis);
}

#[test]
fn identical_exports_keep_distinct_occurrences_and_require_local_history() {
    let root = tempdir().unwrap();
    let path = |name| root.path().join(name);
    let mut doc = Document::create(&path("realm"), "same").unwrap();
    let basis = doc.session().projection().unwrap().basis;
    let mut export = |file, card| {
        let pending = doc.prepare_postcard(&basis).unwrap();
        doc.publish_postcard(pending, &path(file), &path(card))
            .unwrap()
            .1
            .unwrap();
        fs::read(path(card)).unwrap()
    };
    let first = export("one", "a");
    let second = export("two", "b");
    let inspect = |bytes: &[u8]| doc.inspect_postcard(bytes, b"same", &basis);
    let a = inspect(&first).unwrap();
    let b = inspect(&second).unwrap();
    assert_eq!(a.saved.digest, b.saved.digest);
    assert_ne!(a.occurrence, b.occurrence);
    assert_eq!(a.first_difference, None);
    let other = Document::create(&path("other"), "same").unwrap();
    assert_eq!(
        other.inspect_postcard(&first, b"same", &basis).unwrap_err(),
        "workspace-unavailable"
    );
    assert_eq!(inspect(b"{").unwrap_err(), "malformed-postcard");
    assert_eq!(inspect(&[0; 4097]).unwrap_err(), "oversized-postcard");
    let mut json: serde_json::Value = serde_json::from_slice(&first).unwrap();
    json["schema"] = 99.into();
    assert_eq!(
        inspect(&serde_json::to_vec(&json).unwrap()).unwrap_err(),
        "unsupported-postcard"
    );
    for entry in fs::read_dir(path("realm")).unwrap() {
        let entry = entry.unwrap();
        if entry
            .file_name()
            .to_string_lossy()
            .starts_with("jim-material-")
        {
            fs::remove_file(entry.path()).unwrap();
        }
    }
    assert_eq!(inspect(&first).unwrap_err(), "history-unavailable");
}

#[test]
fn publication_failures_preserve_the_primary_outcome() {
    let root = tempdir().unwrap();
    let path = |name| root.path().join(name);
    let mut doc = Document::create(&path("realm"), "abc").unwrap();
    let basis = doc.session().projection().unwrap().basis;
    let prepare = || doc.prepare_postcard(&basis).unwrap();
    let first = prepare();
    let second = prepare();
    fs::write(path("occupied"), "original").unwrap();
    assert!(doc
        .publish_postcard(first, &path("occupied"), &path("absent"))
        .is_err());
    assert!(!path("absent").exists());
    let (saved, result) = doc
        .publish_postcard(second, &path("file"), &path("occupied"))
        .unwrap();
    assert!(result.is_err());
    assert_eq!(doc.checkpoint().unwrap(), Some(saved));
    assert_eq!(fs::read(path("file")).unwrap(), b"abc");
    assert_eq!(fs::read(path("occupied")).unwrap(), b"original");
}

#[test]
fn a_modified_basis_cannot_borrow_a_real_publication() {
    let root = tempdir().unwrap();
    let dir = root.path().join("realm");
    let mut doc = Document::create(&dir, "abc").unwrap();
    let basis = doc.session().projection().unwrap().basis;
    let pending = doc.prepare_postcard(&basis).unwrap();
    let card = root.path().join("card");
    doc.publish_postcard(pending, &root.path().join("file"), &card)
        .unwrap()
        .1
        .unwrap();
    let mut value: serde_json::Value = serde_json::from_slice(&fs::read(card).unwrap()).unwrap();
    value["saved"]["basis"] = "0".repeat(64).into();
    assert_eq!(
        doc.inspect_postcard(&serde_json::to_vec(&value).unwrap(), b"abc", &basis)
            .unwrap_err(),
        "malformed-postcard"
    );
}
