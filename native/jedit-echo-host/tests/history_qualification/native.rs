#[path = "../support/history.rs"]
mod history;

use super::{fixture, SELECTED};
use history::{query, receipt, resume, Host};

#[test]
fn process_pages_keep_both_decisions_in_a_tied_tick_after_recovery() {
    let fixture = fixture();
    let mut host = Host::start(fixture.wal.path());
    let opened = host.open(SELECTED);
    let query = query(&opened, 1);
    let first = host.call(&query);
    let second = host.call(&resume(&query, &first));
    let mut decisions = Vec::new();
    let mut submissions = Vec::new();
    for page in [&first, &second] {
        assert_eq!(page["calls"], 1, "{page}");
        assert_eq!(page["frontier"], "4");
        let row = &page["rows"][0];
        decisions.push(row["decision"].as_str().unwrap());
        let receipt = receipt(row);
        assert_eq!(receipt.worldline_tick_after.as_u64(), 4);
        submissions.push(receipt.submission_id);
    }
    decisions.sort_unstable();
    assert_eq!(decisions, ["applied", "rejected"]);
    let mut expected = fixture.tied;
    expected.sort_unstable_by(|a, b| b.cmp(a));
    assert_eq!(submissions, expected);
}
