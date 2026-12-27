//! Admit and evaluate the checkpoint proposition on the current realm.
//! The frame is discarded. No node, file or terminal is published here.
use super::{
    b, decode_canonical_cbor_v1, encode, hash, map, release, t, Hash, Result, Session, BASIS_HEAD,
    INVALID, V,
};
use crate::effect_wire::Program;
use sha2::{Digest, Sha256};
use warp_core::edict_effects::EffectKeyDeclaration;

const PACKAGE: &[u8] = include_bytes!("../../tests/fixtures/observer/DeclareCheckpoint.cbor");
const SHA256: &str = "509912e1765a4effe2dc8d5b0b3a8bf23f884c53d6b76ff902986e5aa5deda8c";
const COORDINATE: &str = "jedit.text.declareCheckpoint@2.declareCheckpoint";
const UNITS: u64 = 590_784;

pub(super) fn declare(session: &Session) -> Result<String> {
    let snapshot = session.snapshot()?;
    let head = snapshot.head;
    session.project(snapshot)?;
    evaluate(session, head)
}

fn evaluate(session: &Session, head: Hash) -> Result<String> {
    if hex::encode(Sha256::digest(PACKAGE)) != SHA256 {
        return Err(INVALID.into());
    }
    let input = encode(&map(vec![
        ("warpId", b(session.realm.fence().realm)),
        ("bufferId", b(session.buffer.0)),
        (BASIS_HEAD, b(head)),
    ]))?;
    let host = session.realm.host();
    let authority = hash(b"echo:operation-profile:v1\0", b"jedit.text.authority/v2");
    let policy = release::policy(PACKAGE, COORDINATE, authority, UNITS);
    let limits = policy.effect_host_policy().ok_or(INVALID)?;
    let admitted = host
        .admit_echo_operation_package(&policy, PACKAGE.to_vec())
        .map_err(|_| INVALID)?;
    let package = admitted.package();
    let program = package.program().as_effect_program().ok_or(INVALID)?;
    let profile = program.effect_profile().ok_or(INVALID)?;
    let keys = EffectKeyDeclaration::from_canonical_bytes(profile.declaration_bytes())
        .map_err(|_| INVALID)?
        .select(&input)
        .map_err(|_| INVALID)?;
    let parent = host
        .echo_operation_evaluation_basis_v1(session.head, Program::application(&input))
        .map_err(|_| INVALID)?;
    let mut frame = host
        .effect_evaluation_frame_v1(
            parent,
            &keys.range_edge_types(),
            limits.max_range_edges(),
            package.budget_ceiling(),
            limits.limits(),
        )
        .map_err(|_| INVALID)?
        .with_footprint_law(program.footprint_law().clone())
        .map_err(|_| INVALID)?;
    let aperture = keys.node_aperture(limits.absent_node_type());
    let result = frame
        .evaluate_effect(program, &input, &aperture)
        .map_err(|_| INVALID)?;
    checkpoint_id(result, head)
}

fn checkpoint_id(result: &[u8], head: Hash) -> Result<String> {
    let V::Map(fields) = decode_canonical_cbor_v1(result).map_err(|_| INVALID)? else {
        return Err(INVALID.into());
    };
    if fields.len() != 2 || !fields.contains(&(t(BASIS_HEAD), b(head))) {
        return Err(INVALID.into());
    }
    let id = fields
        .into_iter()
        .find_map(|(key, value)| (key == t("checkpointId")).then_some(value));
    let Some(V::Bytes(bytes)) = id else {
        return Err(INVALID.into());
    };
    let hash: Hash = bytes.try_into().map_err(|_| INVALID)?;
    Ok(hex::encode(hash))
}

#[cfg(test)]
mod tests {
    use super::{declare, Session};
    use crate::effect_wire::{b, map};
    use warp_core::{content_address_v1::content_node_id, make_type_id, WarpId};

    // Independent oracle for the declared content, never used by the adapter.
    fn expected(session: &Session) -> String {
        let head = session.snapshot().unwrap().head;
        let atom = super::super::encode(&map(vec![
            ("bufferId", b(session.buffer.0)),
            ("basisHeadId", b(head)),
        ]))
        .unwrap();
        let id = content_node_id(
            WarpId(session.realm.fence().realm),
            make_type_id("jedit.text.v2.Checkpoint"),
            make_type_id("jedit.text.v2.CheckpointFact"),
            &atom,
            &[],
        )
        .unwrap();
        hex::encode(id.0)
    }

    #[test]
    fn checkpoint_output_refuses_another_head_or_a_short_id() {
        let head = [4; 32];
        let result = |id: &[u8]| {
            super::super::encode(&map(vec![("bufferId", b(id)), ("basisHeadId", b(head))])).unwrap()
        };
        assert!(super::checkpoint_id(&result(&[7; 32]), head).is_err());
        let output = |id: &[u8]| {
            super::super::encode(&map(vec![
                ("checkpointId", b(id)),
                ("basisHeadId", b(head)),
            ]))
            .unwrap()
        };
        assert!(super::checkpoint_id(&output(&[7; 31]), head).is_err());
        assert!(super::checkpoint_id(&output(&[7; 32]), [3; 32]).is_err());
    }

    #[test]
    fn checkpoint_observes_the_live_head_without_editing_or_committing() {
        let dir = tempfile::tempdir().unwrap();
        let mut session = Session::open(dir.path(), "a").unwrap();
        let before = session.projection().unwrap();
        let stale = session.snapshot().unwrap().head;
        let wal = dir.path().join(super::super::REALM_IMAGE);
        let image = std::fs::read(&wal).unwrap();
        let first = declare(&session).unwrap();
        assert_eq!(first, expected(&session));
        assert_eq!(declare(&session).unwrap(), first);
        assert_eq!(session.projection().unwrap(), before);
        assert_eq!(std::fs::read(&wal).unwrap(), image);
        let after = session.key(1, &before.basis, "x", 0, false).unwrap();
        assert!(super::evaluate(&session, stale).is_err());
        let last = declare(&session).unwrap();
        assert_ne!(last, first);
        assert_eq!(last, expected(&session));
        assert_eq!(session.projection().unwrap(), after);
        drop(session);
        let replay = Session::open(dir.path(), "a").unwrap();
        assert_eq!(declare(&replay).unwrap(), last);
        assert_eq!(replay.projection().unwrap(), after);
    }
}
