use jedit_echo_host::host_preview::{preview, Decision, Obstruction::*, Operation::*, Outcome::*};
use std::{fs, io, path::PathBuf};
use tempfile::tempdir;

#[test]
fn dry_run_preserves_files_and_order() -> io::Result<()> {
    let root = tempdir()?;
    let a = root.path().join("a");
    let b = root.path().join("b");
    fs::write(&a, b"original")?;
    let ops = [
        Rename(a.clone(), b.clone()),
        Move(a.clone(), b.clone()),
        Delete(a.clone()),
        Mkdir(b.clone()),
        Copy(a.clone(), b.clone()),
    ];
    let rows = preview(ops.clone());
    assert_eq!(rows.len(), ops.len());
    for (row, op) in rows.iter().zip(ops) {
        assert_eq!(row.operation(), &op);
        assert_eq!(row.outcome(), &Ready);
    }
    assert_eq!(fs::read(a)?, b"original");
    assert!(!b.try_exists()?);
    Ok(())
}

#[test]
fn obstructions_are_local_and_cannot_be_confirmed() -> io::Result<()> {
    let root = tempdir()?;
    let a = root.path().join("a");
    let b = root.path().join("b");
    fs::write(&a, b"original")?;
    let mut rows = preview([
        Mkdir(a),
        Delete(b),
        Delete(root.path().into()),
        Mkdir(PathBuf::from("relative")),
    ]);
    for row in &mut rows {
        row.decide(Decision::Confirm, |_| panic!("blocked"));
    }
    assert_eq!(rows[0].outcome(), &Blocked(Collision));
    assert_eq!(rows[1].outcome(), &Blocked(MissingSource));
    assert_eq!(rows[2].outcome(), &Blocked(NotRegularFile));
    assert_eq!(rows[3].outcome(), &Blocked(InvalidPath));
    Ok(())
}

#[test]
fn confirmation_rechecks_and_records_only_host_evidence() -> io::Result<()> {
    let root = tempdir()?;
    let a = root.path().join("a");
    let mut rows = preview([Mkdir(a.clone()), Mkdir(a.clone()), Mkdir(a.clone())]);
    rows[0].decide(Decision::Decline, |_| panic!("declined"));
    assert_eq!(rows[0].outcome(), &Declined);
    rows[1].decide(Decision::Confirm, |op| {
        assert_eq!(op, &Mkdir(a.clone()));
        fs::create_dir(&a)?;
        Ok(Some(vec![42]))
    });
    assert!(a.is_dir());
    rows[1].decide(Decision::Confirm, |_| panic!("replayed"));
    assert_eq!(rows[1].outcome(), &Applied(Some(vec![42])));
    rows[2].decide(Decision::Confirm, |_| panic!("stale"));
    assert_eq!(rows[2].outcome(), &Blocked(Collision));
    Ok(())
}

#[test]
fn host_refusal_and_missing_proof_are_distinct() -> io::Result<()> {
    let root = tempdir()?;
    let a = root.path().join("a");
    let mut rows = preview([Mkdir(a.clone()), Mkdir(a.clone())]);
    rows[0].decide(Decision::Confirm, |_| {
        Err(io::ErrorKind::PermissionDenied.into())
    });
    assert_eq!(
        rows[0].outcome(),
        &Blocked(Host(io::ErrorKind::PermissionDenied))
    );
    rows[1].decide(Decision::Confirm, |_| fs::create_dir(a).map(|()| None));
    assert_eq!(rows[1].outcome(), &Applied(None));
    Ok(())
}

#[test]
fn changed_source_requires_a_new_preview() -> io::Result<()> {
    let root = tempdir()?;
    let source = root.path().join("original");
    fs::write(&source, b"before")?;
    let mut rows = preview([Delete(source.clone())]);
    fs::rename(&source, root.path().join("elsewhere"))?;
    fs::write(&source, b"replacement")?;
    rows[0].decide(Decision::Confirm, |_| panic!("source changed"));
    assert_eq!(rows[0].outcome(), &Blocked(SourceChanged));
    Ok(())
}

#[cfg(unix)]
#[test]
fn dangling_links_occupy_destinations() -> io::Result<()> {
    let root = tempdir()?;
    let path = root.path().join("link");
    std::os::unix::fs::symlink(root.path().join("absent"), &path)?;
    assert_eq!(preview([Mkdir(path)])[0].outcome(), &Blocked(Collision));
    Ok(())
}
