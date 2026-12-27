//! Interrupt publication in a child process without running destructors.
use super::*;
use std::process::Command;
use tempfile::tempdir;

const STOP: &str = "JIM_TEST_MATERIAL_STOP";
const ROOT: &str = "JIM_TEST_MATERIAL_ROOT";
const EXIT: i32 = 78;

pub(super) fn interrupt(point: &str) {
    if std::env::var(STOP).as_deref() == Ok(point) {
        std::process::exit(EXIT);
    }
}

#[test]
fn interrupted_material_publication() {
    if let Some(root) = std::env::var_os(ROOT) {
        let session = Session::open(&PathBuf::from(root), "local").unwrap();
        session.hold([1; 32], "host").unwrap();
        panic!("did not stop at requested phase");
    }
    let points = [
        ("MAT-001", false),
        ("MAT-002", false),
        ("MAT-003", false),
        ("MAT-004", true),
        ("MAT-005", true),
    ];
    for (point, published) in points {
        eprintln!("replay phase {point}: cargo test --lib interrupted_material_publication");
        let root = tempdir().unwrap();
        let status = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "jim::material::tests::interrupted_material_publication",
            ])
            .env(ROOT, root.path())
            .env(STOP, point)
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(EXIT), "{point}");
        let recovered = Session::open(root.path(), "local").unwrap();
        let reference = recovered.reference(Role::Held, [1; 32], "host");
        let expected = if published {
            Ok("host".to_owned())
        } else {
            Err(MaterialUnavailable(Role::Held))
        };
        assert_eq!(recovered.recover_material(reference), expected, "{point}");
        assert_eq!(recovered.hold([1; 32], "host").unwrap(), reference);
        assert_eq!(recovered.projection().unwrap().sequence, 0);
    }
}
