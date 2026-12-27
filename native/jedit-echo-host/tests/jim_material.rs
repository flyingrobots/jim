//! File crossing material must survive an actual committed edit and recovery.
use jedit_echo_host::jim::{
    material::{Material, MaterialError, Role},
    Session,
};
use std::fs;
use tempfile::tempdir;

fn object(root: &std::path::Path, material: Material) -> std::path::PathBuf {
    root.join(format!("jim-material-v1-{}", hex::encode(material.address)))
}

#[test]
fn reload_and_compare_use_exact_retained_bytes_after_recovery() {
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "aéb").unwrap();
    let base_observation = session.hold([1; 32], "never a head").unwrap();
    let base = session.comparison_base(base_observation).unwrap();
    fs::remove_file(object(root.path(), base_observation)).unwrap();
    let held = session.hold([2; 32], "\u{feff}host\r\n").unwrap();
    let initial = session.projection().unwrap();
    let frozen = session.freeze_export(&initial.basis).unwrap();
    let edited = session.key(1, &initial.basis, "x", 0, false).unwrap();
    let reload = session.prepare_reload(&edited.basis, held).unwrap();
    assert_eq!(reload.host, "\u{feff}host\r\n");
    assert_eq!(reload.displaced.role, Role::Displaced);
    assert_eq!(
        hex::encode(reload.displaced.origin),
        edited.evidence.as_ref().unwrap().edit.head
    );
    drop(session);

    let recovered = Session::open(root.path(), "aéb").unwrap();
    let comparison = recovered
        .prepare_reconcile(&edited.basis, base, held)
        .unwrap();
    assert_eq!(comparison.base, "never a head");
    assert_eq!(comparison.local, "éb");
    assert_eq!(comparison.host, reload.host);
    assert_eq!(recovered.recover_material(reload.displaced).unwrap(), "éb");
    assert_eq!(recovered.export_bytes(frozen).unwrap(), "aéb".as_bytes());
    assert_eq!(recovered.projection().unwrap(), edited);

    fs::remove_file(object(root.path(), base)).unwrap();
    assert_eq!(
        recovered
            .prepare_reconcile(&edited.basis, base, held)
            .unwrap_err(),
        MaterialError::MergeBaseUnavailable
    );
    assert_eq!(
        recovered.prepare_reload(&edited.basis, held).unwrap().host,
        reload.host
    );
    fs::remove_file(object(root.path(), held)).unwrap();
    assert_eq!(
        recovered.prepare_reload(&edited.basis, held).unwrap_err(),
        MaterialError::MaterialUnavailable(Role::Held)
    );
    assert_eq!(recovered.projection().unwrap(), edited);
}

#[test]
fn corrupt_and_missing_inputs_refuse_even_when_live_text_is_identical() {
    let root = tempdir().unwrap();
    let session = Session::open(root.path(), "abc").unwrap();
    let basis = session.projection().unwrap().basis;
    let held = session.hold([7; 32], "abc").unwrap();
    let base = session.comparison_base(held).unwrap();
    let export = session.freeze_export(&basis).unwrap();
    let local = session.prepare_reload(&basis, held).unwrap().displaced;
    assert_eq!(export.role, Role::PendingExport);
    assert_eq!(base.origin, held.origin);
    assert_ne!(held.address, base.address);
    assert_ne!(local.address, export.address);
    for material in [held, base, local, export] {
        let path = object(root.path(), material);
        assert_eq!(fs::read(&path).unwrap(), b"abc");
        let error = MaterialError::MaterialUnavailable(material.role);
        for damaged in [b"ab".as_slice(), b"xyz", b"abc!", b"\xff"] {
            fs::write(&path, damaged).unwrap();
            assert_eq!(session.recover_material(material), Err(error));
        }
        fs::remove_file(&path).unwrap();
        assert_eq!(session.recover_material(material), Err(error));
    }
}

#[test]
fn no_reload_offer_until_displaced_bytes_are_available() {
    let root = tempdir().unwrap();
    let session = Session::open(root.path(), "local").unwrap();
    let before = session.projection().unwrap();
    let held = session.hold([3; 32], "remote").unwrap();
    let token = session
        .prepare_reload(&before.basis, held)
        .unwrap()
        .displaced;
    let path = object(root.path(), token);
    fs::write(&path, "damaged").unwrap();
    assert_eq!(
        session.prepare_reload(&before.basis, held).unwrap_err(),
        MaterialError::MaterialUnavailable(Role::Displaced)
    );
    assert_eq!(fs::read(path).unwrap(), b"damaged");
    assert_eq!(session.projection().unwrap(), before);
}

#[test]
fn references_bind_realm_observation_and_role() {
    let root = tempdir().unwrap();
    let session = Session::open(root.path(), "x").unwrap();
    let held = session.hold([3; 32], "").unwrap();
    assert_eq!(held, session.hold([3; 32], "").unwrap());
    assert_ne!(held.address, session.hold([4; 32], "").unwrap().address);
    assert_eq!(session.recover_material(held).unwrap(), "");
    let foreign = tempdir().unwrap();
    let other = Session::open(foreign.path(), "x").unwrap();
    fs::copy(object(root.path(), held), object(foreign.path(), held)).unwrap();
    assert_eq!(
        other.recover_material(held),
        Err(MaterialError::MaterialUnavailable(Role::Held))
    );
    assert_eq!(
        session.recover_material(Material {
            origin: [4; 32],
            ..held
        }),
        Err(MaterialError::MaterialUnavailable(Role::Held))
    );
    assert_eq!(
        session.recover_material(Material {
            role: Role::Base,
            ..held
        }),
        Err(MaterialError::MaterialUnavailable(Role::Base))
    );
    assert_eq!(
        session.comparison_base(session.comparison_base(held).unwrap()),
        Err(MaterialError::WrongRole)
    );
}

#[test]
fn acquisition_checks_basis_and_leaf_limits_before_offering_bytes() {
    use jedit_echo_host::rope::MAX_LEAF_BYTES;
    let root = tempdir().unwrap();
    let mut session = Session::open(root.path(), "xy").unwrap();
    let basis = session.projection().unwrap().basis;
    let leaf = "z".repeat(MAX_LEAF_BYTES);
    let held = session.hold([5; 32], &leaf).unwrap();
    assert_eq!(session.recover_material(held).unwrap(), leaf);
    assert_eq!(
        session.hold([5; 32], &(leaf + "a")),
        Err(MaterialError::TooLarge)
    );
    session.key(1, &basis, "x", 0, false).unwrap();
    assert_eq!(
        session.freeze_export(&basis),
        Err(MaterialError::StaleBasis)
    );
    assert_eq!(
        session.prepare_reload(&basis, held).unwrap_err(),
        MaterialError::StaleBasis
    );
    let base = session.comparison_base(held).unwrap();
    assert_eq!(
        session.prepare_reconcile(&basis, base, held).unwrap_err(),
        MaterialError::StaleBasis
    );
}

#[test]
fn restore_requires_exact_bytes_across_seeded_corruption() {
    let root = tempdir().unwrap();
    let session = Session::open(root.path(), "seed").unwrap();
    let bytes = "\u{feff}aé\r\n\0";
    let held = session.hold([7; 32], bytes).unwrap();
    let file = object(root.path(), held);
    const LCG_MULTIPLIER: u64 = 6_364_136_223_846_793_005;
    let mut seed = 378_u64;
    eprintln!("replay seed {seed}: cargo test --test jim_material restore_requires_exact_bytes");
    for length in 0..=bytes.len() {
        let prefix = &bytes.as_bytes()[..length];
        fs::write(&file, prefix).unwrap();
        assert_eq!(
            session.recover_material(held).is_ok(),
            length == bytes.len()
        );
    }
    for _ in 0..64 {
        let mut damaged = bytes.as_bytes().to_vec();
        seed = seed.wrapping_mul(LCG_MULTIPLIER).wrapping_add(1);
        let index = usize::try_from(seed % u64::try_from(bytes.len()).unwrap()).unwrap();
        damaged[index] ^= 1;
        fs::write(&file, damaged).unwrap();
        assert_eq!(
            session.recover_material(held),
            Err(MaterialError::MaterialUnavailable(Role::Held))
        );
    }
    fs::write(&file, bytes).unwrap();
    assert_eq!(session.recover_material(held).unwrap(), bytes);
}

#[test]
fn export_retry_requires_export_material() {
    let root = tempdir().unwrap();
    let session = Session::open(root.path(), "x").unwrap();
    let host = session.hold([0; 32], "x").unwrap();
    let frozen = session
        .freeze_export(&session.projection().unwrap().basis)
        .unwrap();
    assert_eq!(session.export_bytes(host), Err(MaterialError::WrongRole));
    assert_eq!(session.export_bytes(frozen).unwrap(), b"x");
    fs::remove_file(object(root.path(), frozen)).unwrap();
    assert_eq!(
        session.export_bytes(frozen),
        Err(MaterialError::MaterialUnavailable(Role::PendingExport))
    );
}

#[test]
fn v1_host_address_and_file_are_exact() {
    let root = tempdir().unwrap();
    let session = Session::open(root.path(), "original").unwrap();
    let path = root.path().canonicalize().unwrap();
    let directory = path.as_os_str().as_encoded_bytes();
    let realm = blake3::Hasher::new()
        .update(b"jim:file-realm:v1\0")
        .update(&u64::try_from(directory.len()).unwrap().to_le_bytes())
        .update(directory)
        .finalize();
    // Independent v1 vector: realm, role 1, observation and three raw bytes.
    let address = blake3::Hasher::new()
        .update(b"jim:file-material:v1\0\x44\0\0\0\0\0\0\0")
        .update(realm.as_bytes())
        .update(&[1])
        .update(&[9; 32])
        .update(b"A\r\n")
        .finalize();
    let held = session.hold([9; 32], "A\r\n").unwrap();
    assert_eq!(held.address, *address.as_bytes());
    assert_eq!(fs::read(object(root.path(), held)).unwrap(), b"A\r\n");
}
