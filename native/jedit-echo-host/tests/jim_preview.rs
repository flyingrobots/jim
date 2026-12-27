//! Compare read-only predictions with the production playback terminals.
use jedit_echo_host::jim::Session;
use tempfile::tempdir;

const RECORD: u8 = 4;

#[test]
fn second_entry_refusal_is_repeatable_before_admission() {
    let dir = tempdir().unwrap();
    let mut live = Session::open(dir.path(), "ab1").unwrap();
    let start = live.projection().unwrap();
    let first = live.key(1, &start.basis, "d", RECORD, false).unwrap();
    assert!(live.preview_script(&first.basis).is_err());
    let ready = live.key(2, &first.basis, "t", RECORD, false).unwrap();
    assert!(live.preview_script(&first.basis).is_err());
    let proposal = live.preview_script(&ready.basis).unwrap();
    assert_eq!(proposal, live.preview_script(&ready.basis).unwrap());
    assert_eq!(proposal.basis, ready.basis);
    assert_eq!(proposal.macro_id, ready.script.as_ref().unwrap().macro_id);
    assert_eq!(proposal.prefix, 1);
    let stop = proposal.obstructed.unwrap();
    assert_eq!((stop.entry, stop.reason), (2, "not-ascii-letter"));
    assert_eq!(live.projection().unwrap(), ready);
    drop(live);
    let mut reopened = Session::open(dir.path(), "ab1").unwrap();
    assert_eq!(reopened.projection().unwrap(), ready);
    let played = reopened.key(3, &ready.basis, "@", 0, false).unwrap();
    let resumed = reopened.preview_script(&played.basis).unwrap();
    assert_eq!(resumed.prefix, 1);
    assert_eq!(resumed.obstructed.as_ref(), Some(&stop));
    let actual = played.script.unwrap().obstructed.unwrap();
    assert_eq!(
        (actual.step.entry, actual.reason),
        (stop.entry, stop.reason)
    );
}

#[test]
fn complete_pair_then_empty_first_entry() {
    let dir = tempdir().unwrap();
    let mut live = Session::open(dir.path(), "abcd").unwrap();
    let start = live.projection().unwrap();
    let first = live.key(1, &start.basis, "d", RECORD, false).unwrap();
    let ready = live.key(2, &first.basis, "r", RECORD, false).unwrap();
    let full = live.preview_script(&ready.basis).unwrap();
    assert_eq!(full.prefix, 2);
    assert_eq!(full.obstructed, None);
    assert_eq!(live.projection().unwrap(), ready);
    let empty = live.key(3, &ready.basis, "@", 0, false).unwrap();
    assert_eq!(empty.text, "");
    let blocked = live.preview_script(&empty.basis).unwrap();
    assert_eq!(blocked.prefix, 0);
    let stop = blocked.obstructed.unwrap();
    assert_eq!((stop.entry, stop.reason), (1, "no-ascii-byte"));
    assert_eq!(live.projection().unwrap(), empty);
}

#[test]
fn toggle_keeps_the_letter_in_reach_and_deletion_can_expose_utf8() {
    let dir = tempdir().unwrap();
    let mut live = Session::open(dir.path(), "aé").unwrap();
    let start = live.projection().unwrap();
    assert!(live.preview_script(&start.basis).is_err());
    let first = live.key(1, &start.basis, "t", RECORD, false).unwrap();
    let ready = live.key(2, &first.basis, "t", RECORD, false).unwrap();
    assert_eq!(live.preview_script(&ready.basis).unwrap().prefix, 2);
    let played = live.key(3, &ready.basis, "@", 0, false).unwrap();
    assert_eq!(played.script.as_ref().unwrap().applied, 2);
    let exposed = live.key(5, &played.basis, "x", 0, false).unwrap();
    let forecast = live.preview_script(&exposed.basis).unwrap();
    let stop = forecast.obstructed.unwrap();
    assert_eq!((stop.entry, stop.reason), (1, "no-ascii-byte"));
    let refused = live.key(6, &exposed.basis, "@", 0, false).unwrap();
    let actual = refused.script.unwrap().obstructed.unwrap();
    assert_eq!(
        (actual.step.entry, actual.reason),
        (stop.entry, stop.reason)
    );
}
