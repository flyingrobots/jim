//! The public edit route must commit the selected bytes on the observed basis.
use serde_json::json;
use std::path::Path;
#[path = "support/history.rs"]
mod history;
use history::Host;

fn wal_bytes(path: &Path) -> u64 {
    std::fs::read_dir(path)
        .unwrap()
        .map(|entry| {
            let item = entry.unwrap();
            if item.file_type().unwrap().is_dir() {
                wal_bytes(&item.path())
            } else {
                item.metadata().unwrap().len()
            }
        })
        .sum()
}

fn check(initial: &str, start: u64, end: u64, expected: &str) {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Host::start(dir.path());
    let open = json!({"kind":"open","bufferKey":"test","initialText":initial,"hostBasis":{"kind":"missing"}});
    let opened = host.call(&open);
    assert_eq!(opened["kind"], "opened", "{opened}");
    let edit = json!({"kind":"replace","bufferId":opened["bufferId"],"basisHeadId":opened["headId"],
        "startByte":start,"endByte":end,"insertText":"!", "package":"caller data", "packageSha256":"override"});
    let changed = host.call(&edit);
    assert_eq!(changed["kind"], "applied", "{changed}");
    let observe = json!({"kind":"observe","bufferId":opened["bufferId"],"basisHeadId":changed["headId"],
        "startByte":0,"endByte":expected.len(),"maxBytes":expected.len()});
    let after = host.call(&observe);
    assert_eq!(after["text"], expected, "{after}");
    let digest =
        include_str!("fixtures/replace-range-candidate/executable-operation-package.sha256").trim();
    assert_eq!(
        changed["packageSha256"], digest,
        "missing authored package evidence"
    );
    assert_eq!(changed["commitId"], after["commitHash"]);
    assert!(after["commitHash"].is_string());
    let len = wal_bytes(dir.path());
    assert!(len > 0);
    let stale = host.call(&edit);
    assert_eq!(stale["code"], "stale-basis");
    assert_eq!(wal_bytes(dir.path()), len);
    let unchanged = host.call(&observe);
    assert_eq!(unchanged["commitHash"], after["commitHash"]);
    assert!(after["stateRoot"].is_string());
    assert_eq!(unchanged["stateRoot"], after["stateRoot"]);
    let mut query = history::query(&opened, 1);
    query["basisHeadId"] = changed["headId"].clone();
    let page = host.call(&query);
    assert_eq!(
        hex::encode(history::receipt(&page["rows"][0]).receipt_content_digest),
        changed["receiptId"]
    );
    assert!(host.call(&history::resume(&query, &page))["rows"]
        .as_array()
        .unwrap()
        .is_empty());
    drop(host);
    let mut recovered = Host::start(dir.path());
    assert_eq!(recovered.call(&open)["headId"], changed["headId"]);
    assert_eq!(recovered.call(&observe)["text"], expected);
}
#[test]
fn reject_foreign_basis_before_write() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Host::start(dir.path());
    let a = host.open("a");
    let b = host.open("b");
    let before = wal_bytes(dir.path());
    let refusal=host.call(&json!({"kind":"replace","bufferId":a["bufferId"],"basisHeadId":b["headId"],"startByte":0,"endByte":0,"insertText":"x"}));
    assert_eq!(refusal["code"], "stale-basis");
    assert_eq!(wal_bytes(dir.path()), before);
}

#[test]
fn selected_repetition() {
    check("abcabc", 3, 6, "abc!");
}
#[test]
fn multibyte_range() {
    check("é🙂é", 2, 6, "é!é");
}

#[test]
fn authored_key_bound_is_measured_in_utf8_bytes_before_admission() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Host::start(dir.path());
    let key = "é".repeat(2048);
    let accepted = host.open(&key);
    let edited=host.call(&json!({"kind":"replace","bufferId":accepted["bufferId"],"basisHeadId":accepted["headId"],"startByte":0,"endByte":1,"insertText":"z"}));
    assert_eq!(edited["kind"], "applied");
    let before = wal_bytes(dir.path());
    let refused=host.call(&json!({"kind":"open","bufferKey":format!("{key}x"),"initialText":"abc","hostBasis":{"kind":"missing"}}));
    assert_eq!(refused["code"], "invalid-request");
    assert_eq!(wal_bytes(dir.path()), before);
}
