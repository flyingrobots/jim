//! Evaluate a pinned observer on a disposable frame of the current worldline.
use super::{hash, release, Result, Session, INVALID};
use crate::effect_wire::Program;
use sha2::{Digest, Sha256};
use warp_core::edict_effects::EffectKeyDeclaration;

pub(super) struct Observer {
    pub bytes: &'static [u8],
    pub digest: &'static str,
    pub coordinate: &'static str,
    pub units: u64,
}
impl Observer {
    pub fn evaluate(&self, session: &Session, input: &[u8]) -> Result<Vec<u8>> {
        if hex::encode(Sha256::digest(self.bytes)) != self.digest {
            return Err(INVALID.into());
        }
        let host = session.realm.host();
        let authority = hash(b"echo:operation-profile:v1\0", b"jedit.text.authority/v2");
        let policy = release::policy(self.bytes, self.coordinate, authority, self.units);
        let limits = policy.effect_host_policy().ok_or(INVALID)?;
        let admitted = host
            .admit_echo_operation_package(&policy, self.bytes.to_vec())
            .map_err(|_| INVALID)?;
        let package = admitted.package();
        let program = package.program().as_effect_program().ok_or(INVALID)?;
        let profile = program.effect_profile().ok_or(INVALID)?;
        let keys = EffectKeyDeclaration::from_canonical_bytes(profile.declaration_bytes())
            .map_err(|_| INVALID)?
            .select(input)
            .map_err(|_| INVALID)?;
        let parent = host
            .echo_operation_evaluation_basis_v1(session.head, Program::application(input))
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
            .evaluate_effect(program, input, &aperture)
            .map_err(|_| INVALID)?;
        Ok(result.to_vec())
    }
}
