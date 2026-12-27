//! A host execution stays inspection-only even on a committed Jim basis.
use jedit_echo_host::jim::{
    anchors::{AnchorError, Location},
    diagnostics::{HostCheck, Outcome},
    trace::{ReplayLevel, TraceBuffer},
    Session,
};
use tempfile::tempdir;

#[test]
fn failed_check_keeps_original_bytes_and_navigates_after_edits() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "abé").unwrap();
    let script =
        r#"{print $0; print "buf:1:1:first"; print "buf:1:2:second" > "/dev/stderr"; exit 7}"#;
    let check = HostCheck::new("/usr/bin/awk", [script], root.path(), "buf");
    let mut trace = TraceBuffer::default();
    trace.capture(&session, &check).unwrap();
    let entry = &trace.entries()[0];
    assert_eq!(entry.level(), ReplayLevel::Inspection);
    assert!(entry.source().evidence.is_none());
    let run = entry.transcript();
    assert_eq!(run.command, check);
    assert_eq!(run.environment, blake3::hash(b""));
    assert_eq!(run.source_hash, blake3::hash("abé".as_bytes()));
    assert_eq!(run.stdout.bytes, "abé\nbuf:1:1:first\n".as_bytes());
    assert_eq!(run.stderr.bytes, b"buf:1:2:second\n");
    for chunk in [&run.stdout, &run.stderr] {
        assert_eq!(chunk.hash, blake3::hash(&chunk.bytes));
    }
    assert!(matches!(run.outcome, Outcome::Exited(status) if status.code()==Some(7)));
    let report = &run.diagnostics[1];
    let edited = session.key(1, &run.basis, "x", 0, false).unwrap();
    assert!(matches!(
        run.diagnostics[0].jump(&session),
        Err(AnchorError::Swallowed)
    ));
    assert_eq!(entry.source().text, "abé");
    assert_eq!(
        report.jump(&session).unwrap().location,
        Location::Interval(0, 1)
    );
    session.key(2, &edited.basis, "x", 0, false).unwrap();
    assert!(matches!(
        report.jump(&session),
        Err(AnchorError::MissingHistory)
    ));
}

#[test]
fn prior_echo_receipt_never_promotes_a_host_result() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "ab").unwrap();
    let initial = session.projection().unwrap();
    let edited = session.key(1, &initial.basis, "x", 0, false).unwrap();
    let mut trace = TraceBuffer::default();
    let cat = HostCheck::new("/bin/cat", [], root.path(), "buf");
    trace.capture(&session, &cat).unwrap();
    let missing = HostCheck::new(root.path().join("absent"), [], root.path(), "buf");
    trace.capture(&session, &missing).unwrap();
    assert_eq!(trace.entries().len(), 2);
    assert_eq!(trace.entries()[0].transcript().stdout.bytes, b"b");
    assert!(matches!(
        trace.entries()[1].transcript().outcome,
        Outcome::Obstructed(std::io::ErrorKind::NotFound)
    ));
    let evidence = edited.evidence.unwrap();
    for entry in trace.entries() {
        assert_eq!(entry.level(), ReplayLevel::Inspection);
        assert_eq!(entry.transcript().basis, edited.basis);
        assert_eq!(entry.source().text, "b");
        let cited = entry.source().evidence.as_ref().unwrap();
        assert_eq!(cited.receipt, evidence.receipt);
        assert_eq!(cited.reading, evidence.reading);
    }
}
