//! Exercise the same bounded line protocol as the TypeScript client.
#[path = "support/history.rs"]
mod history;

use history::{query, receipt, resume, Host};
use serde_json::{json, Value};

fn edit(host: &mut Host, buffer: &Value) -> Value {
    let changed = host.call(&json!({"kind":"replace","bufferId":buffer["bufferId"],
        "basisHeadId":buffer["headId"],"startByte":0,"endByte":0,"insertText":"x"}));
    assert_eq!(changed["kind"], "applied", "{changed}");
    changed
}

#[test]
fn recovered_edits_do_not_alias_identical_text_or_disclose_another_buffer() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Host::start(dir.path());
    let a = host.open("a");
    let first = edit(&mut host, &a);
    let second = edit(&mut host, &first);
    let b = host.open("b");
    let foreign = edit(&mut host, &b);
    drop(host);
    let mut host = Host::start(dir.path());
    let opened = host.open("a");
    assert_eq!(opened["headId"], second["headId"]);
    let start = query(&opened, 1);
    let page = host.call(&start);
    assert_eq!(page["kind"], "history-page", "{page}");
    assert_eq!(page["calls"], 3);
    let next = host.call(&resume(&start, &page));
    for (response, source) in [(&page, &second), (&next, &first)] {
        let row = &response["rows"][0];
        assert_eq!(row["decision"], "applied");
        let digest = hex::encode(receipt(row).receipt_content_digest);
        assert_eq!(digest, source["receiptId"]);
        assert_ne!(digest, foreign["receiptId"]);
        assert_eq!(response["binding"], "unverified");
        assert_eq!(response["undo"], "unknown");
        assert_eq!(response["redo"], "unknown");
    }
    assert_ne!(page["rows"], next["rows"]);
    assert_eq!(host.open("a")["headId"], opened["headId"]);
}

fn refused(host: &mut Host, query: &Value, code: &str) {
    let response = host.call(query);
    assert_eq!(response["kind"], "obstructed", "{response}");
    assert_eq!(response["code"], code);
    assert_eq!(response.as_object().unwrap().len(), 4, "no hidden evidence");
}

#[test]
fn empty_filtered_calls_stop_at_four_and_resume_is_single_use() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Host::start(dir.path());
    let opened = host.open("a");
    let edited = edit(&mut host, &opened);
    for key in ["b", "c", "d", "e", "f"] {
        host.open(key);
    }
    let a = host.open("a");
    let start = query(&a, 1);
    let page = host.call(&start);
    assert_eq!(page["rows"], json!([]), "{page}");
    assert_eq!(page["calls"], 4);
    assert_eq!(page["coverage"], "incomplete");
    let next = resume(&start, &page);
    let mut wrong = next.clone();
    wrong["direction"] = json!("oldest-first");
    refused(&mut host, &wrong, "history-stale");
    wrong = next.clone();
    wrong["resume"]["frontier"] = json!("0");
    refused(&mut host, &wrong, "history-stale");
    let found = host.call(&next);
    assert_eq!(found["calls"], 2, "{found}");
    assert_eq!(
        hex::encode(receipt(&found["rows"][0]).receipt_content_digest),
        edited["receiptId"]
    );
    refused(&mut host, &next, "history-stale");
    let finish = resume(&start, &found);
    let last = host.call(&finish);
    assert_eq!(last["next"], Value::Null);
    assert_eq!(last["coverage"], "complete");
    refused(&mut host, &finish, "history-stale");
}

#[test]
fn active_scope_expires_on_edit_switch_aba_close_and_restart() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Host::start(dir.path());
    let a = host.open("a");
    for limit in [0, 65] {
        refused(&mut host, &query(&a, limit), "history-invalid");
    }
    let stale = query(&a, 2);
    let changed = edit(&mut host, &a);
    refused(&mut host, &stale, "history-stale");
    let mut current = stale.clone();
    current["basisHeadId"] = changed["headId"].clone();
    assert_eq!(host.call(&current)["kind"], "history-page");
    let b = host.open("b");
    refused(&mut host, &current, "history-denied");
    let mut forged = current.clone();
    forged["historyBinding"] = b["historyBinding"].clone();
    refused(&mut host, &forged, "history-denied");
    let reopened = host.open("a");
    refused(&mut host, &current, "history-denied");
    let request = query(&reopened, 1);
    let mut foreign_worldline = request.clone();
    foreign_worldline["worldlineId"] = json!("00".repeat(32));
    refused(&mut host, &foreign_worldline, "history-denied");
    let wrong_close = json!({"kind":"history-close","historyBinding":b["historyBinding"]});
    refused(&mut host, &wrong_close, "history-denied");
    let pending = resume(&request, &host.call(&request));
    let replacement = resume(&request, &host.call(&request));
    refused(&mut host, &pending, "history-stale");
    let close = json!({"kind":"history-close","historyBinding":reopened["historyBinding"]});
    assert_eq!(host.call(&close)["kind"], "history-closed");
    refused(&mut host, &replacement, "history-denied");
    refused(&mut host, &request, "history-denied");
    let fresh = query(&host.open("a"), 1);
    drop(host);
    let mut cold = Host::start(dir.path());
    refused(&mut cold, &fresh, "history-denied");
    cold.open("a");
    refused(&mut cold, &fresh, "history-denied");
}

#[test]
fn ambiguous_null_resume_cannot_replace_a_pending_read() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Host::start(dir.path());
    let a = host.open("a");
    edit(&mut host, &a);
    let start = query(&host.open("a"), 1);
    let pending = resume(&start, &host.call(&start));
    let mut malformed = start;
    malformed["resume"] = Value::Null;
    refused(&mut host, &malformed, "invalid-protocol-request");
    assert_eq!(host.call(&pending)["coverage"], "complete");
}

#[test]
fn unsupported_checkpoint_weakens_the_whole_traversal_without_mutating_text() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Host::start(dir.path());
    let a = host.open("a");
    let change = edit(&mut host, &a);
    let checkpoint = host.call(
        &json!({"kind":"declare-checkpoint","bufferId":a["bufferId"],
        "basisHeadId":change["headId"],"reason":"manual-save"}),
    );
    assert_eq!(checkpoint["kind"], "checkpoint-declared", "{checkpoint}");
    let current = host.open("a");
    let observe = json!({"kind":"observe","bufferId":current["bufferId"],"basisHeadId":current["headId"],
        "startByte":0,"endByte":current["byteLength"],"maxBytes":current["byteLength"]});
    let before = host.call(&observe);
    assert_eq!(before["text"], "xequal", "{before}");
    let start = query(&current, 1);
    let page = host.call(&start);
    assert_eq!(page["calls"], 2, "{page}");
    assert_eq!(
        page["rows"][0]["operation"],
        jedit_echo_host::generated::contract::OP_REPLACE_RANGE_AS_TICK
    );
    let last = host.call(&resume(&start, &page));
    assert_eq!(last["rows"], json!([]));
    assert_eq!(last["next"], Value::Null);
    assert_eq!(last["coverage"], "incomplete");
    assert_eq!(last["supported"], "retained-edits");
    let after = host.call(&observe);
    for key in ["text", "basisHeadId", "resolvedWorldlineTick", "commitHash"] {
        assert!(!before[key].is_null(), "missing {key}");
        assert_eq!(before[key], after[key]);
    }
}

#[test]
fn other_buffer_progress_does_not_move_the_frozen_frontier() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Host::start(dir.path());
    let other = host.open("other");
    let a = host.open("a");
    let first = edit(&mut host, &a);
    edit(&mut host, &first);
    let mut start = query(&host.open("a"), 1);
    start["direction"] = json!("oldest-first");
    let page = host.call(&start);
    assert_eq!(page["frontier"], "4");
    edit(&mut host, &other);
    let next = host.call(&resume(&start, &page));
    assert_eq!(next["frontier"], "4", "{next}");
    assert_eq!(next["coverage"], "complete");
    assert_eq!(host.call(&start)["frontier"], "5");
}

#[test]
fn restoring_the_same_text_does_not_revive_an_earlier_head_or_cursor() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = Host::start(dir.path());
    let opened = host.open("same-text");
    let first = edit(&mut host, &opened);
    let mut start = query(&opened, 1);
    start["basisHeadId"] = first["headId"].clone();
    let page = host.call(&start);
    let pending = resume(&start, &page);
    let removed = host.call(&json!({
        "kind":"replace", "bufferId":opened["bufferId"], "basisHeadId":first["headId"],
        "startByte":0, "endByte":1, "insertText":""
    }));
    assert_eq!(removed["kind"], "applied");
    let restored = edit(&mut host, &removed);
    assert_ne!(first["headId"], restored["headId"]);
    refused(&mut host, &start, "history-stale");
    refused(&mut host, &pending, "history-stale");
    start["basisHeadId"] = restored["headId"].clone();
    let latest = host.call(&start);
    let earlier = receipt(&page["rows"][0]);
    let later = receipt(&latest["rows"][0]);
    assert_ne!(earlier.worldline_tick_after, later.worldline_tick_after);
    assert_ne!(earlier.submission_id, later.submission_id);
    assert_eq!(
        hex::encode(later.receipt_content_digest),
        restored["receiptId"]
    );
}
