//! Host output is inspectable even when no location is usable.
use jedit_echo_host::jim::{
    anchors::{AnchorError, Consumer, Location},
    diagnostics::{HostCheck, Outcome, Stream},
    Session,
};
use tempfile::tempdir;

#[test]
fn host_reports_follow_the_source_and_preserve_failed_exit() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "aéb").unwrap();
    let script = r#"{print $0; print "buf:1:2:error: accent" > "/dev/stderr"; exit 7}"#;
    let check = HostCheck::new("/usr/bin/awk", [script], root.path(), "buf");
    let run = check.run(&session).unwrap();
    assert_eq!(run.command, check);
    assert_eq!(run.environment, blake3::hash(b""));
    assert_eq!(run.source_hash, blake3::hash("aéb".as_bytes()));
    assert!(matches!(run.outcome, Outcome::Exited(status) if status.code()==Some(7)));
    assert_eq!(run.stdout.bytes, "aéb\n".as_bytes());
    assert_eq!(run.stderr.bytes, b"buf:1:2:error: accent\n");
    assert_eq!(run.stderr.hash, blake3::hash(&run.stderr.bytes));
    assert_eq!(run.diagnostics.len(), 1);
    let report = &run.diagnostics[0];
    assert_eq!(report.stream, Stream::Stderr);
    assert_eq!(report.message, "error: accent");
    let before = report.jump(&session).unwrap();
    assert_eq!(before.location, Location::Interval(1, 3));
    let after = session.key(1, &before.basis, "x", 0, false).unwrap();
    let jump = report.jump(&session).unwrap();
    assert_eq!(jump.consumer, Consumer::Diagnostic);
    assert_eq!(jump.location, Location::Interval(0, 2));
    assert_eq!(jump.basis, after.basis);
}

#[test]
fn reject_foreign_and_invalid_reports_and_refuse_deleted_targets() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "aé").unwrap();
    let output = "other:1:1:no\nbuf:0:1:no\nbuf:1:3:no\nbuf:1:4:no\nbuf:1:1:yes";
    let run = HostCheck::new("/usr/bin/printf", [output], root.path(), "buf")
        .run(&session)
        .unwrap();
    assert_eq!(run.stdout.bytes, output.as_bytes());
    assert_eq!(run.diagnostics.len(), 1);
    let report = &run.diagnostics[0];
    assert_eq!(report.stream, Stream::Stdout);
    assert_eq!(report.message, "yes");
    session.key(1, &run.basis, "x", 0, false).unwrap();
    assert!(matches!(report.jump(&session), Err(AnchorError::Swallowed)));
}

#[test]
fn missing_checker_is_an_obstruction() {
    let root = tempdir().unwrap();
    let session = Session::open(root.path(), "a").unwrap();
    let run = HostCheck::new(root.path().join("absent"), [], root.path(), "buf")
        .run(&session)
        .unwrap();
    assert!(matches!(
        run.outcome,
        Outcome::Obstructed(std::io::ErrorKind::NotFound)
    ));
    assert!(run.diagnostics.is_empty());
}

#[test]
fn diagnostic_rows_count_cr_lf_and_crlf_as_single_breaks() {
    let root = tempdir().unwrap();
    let output = "buf:2:1:second\nbuf:1:2:break\nbuf:2:2:break";
    for (source, expected) in [
        ("a\rb\nc", vec![Location::Interval(2, 3)]),
        ("a\nb\rc", vec![Location::Interval(2, 3)]),
        ("a\r\nb\rc", vec![Location::Interval(3, 4)]),
        ("a\r\rb", vec![]),
    ] {
        let buffer = tempdir().unwrap();
        let session = Session::open(buffer.path(), source).unwrap();
        let run = HostCheck::new("/usr/bin/printf", [output], root.path(), "buf")
            .run(&session)
            .unwrap();
        let locations: Vec<_> = run
            .diagnostics
            .iter()
            .map(|report| report.jump(&session).unwrap().location)
            .collect();
        assert_eq!(locations, expected, "{source:?}");
    }
}
