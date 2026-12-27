//! One physical toggle over two positions in the same Jim reading.
use jedit_echo_host::jim::{registers::History, Session};
use tempfile::tempdir;

const TEXT: &str = "!aéaéa.";

#[test]
fn selected_toggle_preserves_gap_and_has_one_recoverable_terminal() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), TEXT).unwrap();
    let prior = session.projection().unwrap();
    let mut history = History::new(&session).unwrap();
    history.yank(&session, &prior.basis, 1..2).unwrap();
    let original = history.head().unwrap();
    let view = session.selected_key(1, &prior.basis, "~", [1, 7]).unwrap();
    assert_eq!(view.text, "!AéaéA.");
    assert_eq!(view.sequence, 1);
    assert!(view.register.is_empty());
    let evidence = view.evidence.as_ref().unwrap();
    assert_eq!(evidence.reading, original.source_basis);
    assert_eq!(evidence.edit.prior_head, original.source_head);
    assert_eq!(evidence.order, 1);
    assert_eq!((evidence.edit.start, evidence.edit.prior_end), (1, 2));
    let last = evidence.edit.second.as_ref().unwrap();
    assert_eq!((last.start, last.end), (7, 8));
    let range = session.explain_range(&view.basis, 1, 8).unwrap();
    let report = serde_json::to_value(range).unwrap();
    let fragments = report["fragments"].as_array().unwrap();
    assert_eq!(fragments.len(), 3);
    assert_eq!(fragments[0]["evidence"]["receipt"], evidence.receipt);
    assert_eq!(fragments[1]["kind"], "import");
    assert_eq!(fragments[1]["sourceStart"], 2);
    assert_eq!(fragments[1]["sourceEnd"], 7);
    assert_eq!(fragments[2]["evidence"]["receipt"], evidence.receipt);
    drop(session);
    let mut reopened = Session::open(root.path(), TEXT).unwrap();
    assert_eq!(reopened.projection().unwrap(), view);
    assert_eq!(
        reopened.selected_key(1, &prior.basis, "~", [1, 7]).unwrap(),
        view
    );
    assert_eq!(
        reopened
            .selected_key(1, &prior.basis, "~", [1, 4])
            .unwrap_err(),
        "stale-basis"
    );
    assert!(reopened.key(2, &view.basis, ".", 0, false).is_err());
    let next = reopened.key(2, &view.basis, "x", 0, false).unwrap();
    assert_eq!(next.text, "AéaéA.");
    assert_eq!(next.evidence.unwrap().order, 2);
}

#[test]
fn invalid_pairs_and_an_advanced_reading_publish_nothing() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), TEXT).unwrap();
    let prior = session.projection().unwrap();
    for pair in [[1, 1], [7, 1], [1, 3], [2, 7], [1, 9]] {
        assert_eq!(
            session
                .selected_key(1, &prior.basis, "~", pair)
                .unwrap_err(),
            "key-obstructed"
        );
        assert_eq!(session.projection().unwrap(), prior);
    }
    let winner = session.key(1, &prior.basis, "x", 0, false).unwrap();
    assert_eq!(winner.evidence.as_ref().unwrap().order, 1);
    assert_eq!(
        session
            .selected_key(2, &prior.basis, "~", [1, 7])
            .unwrap_err(),
        "stale-basis"
    );
    assert_eq!(session.projection().unwrap(), winner);
    assert_eq!(
        session
            .selected_key(2, &winner.basis, "~", [0, 3])
            .unwrap()
            .text,
        "AéAéa."
    );
}

#[test]
fn selection_never_falls_through_to_a_prefix_command() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "abc").unwrap();
    let initial = session.projection().unwrap();
    for (key, positions) in [
        ("x", [0, 2]),
        ("~", [0, 1]),
        ("~", [0, 0]),
        ("~", [0, u16::MAX]),
    ] {
        assert_eq!(
            session
                .selected_key(1, &initial.basis, key, positions)
                .unwrap_err(),
            "key-obstructed"
        );
        assert_eq!(session.projection().unwrap(), initial);
    }
}

#[test]
fn selected_offsets_reach_the_last_byte_of_a_full_leaf() {
    let root = tempdir().unwrap();
    let gap = "é".repeat(2047);
    let text = format!("z{gap}B");
    let mut session = Session::open(root.path(), &text).unwrap();
    let initial = session.projection().unwrap();
    let view = session
        .selected_key(1, &initial.basis, "~", [0, 4095])
        .unwrap();
    assert_eq!(view.text, format!("Z{gap}b"));
    assert_eq!(view.evidence.unwrap().edit.second.unwrap().end, 4096);
}
