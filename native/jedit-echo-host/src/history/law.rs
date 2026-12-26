use warp_core::{
    scoped_history::{Aperture, Classification, Grant, HistoryLaw, Observer, View},
    ContractOperationKind, InstalledInvocationEvidence,
};

use crate::{
    generated::contract::{
        __echo_wesley_generated::ReplaceRangeAsTickVars, GENERATED_RUST_ARTIFACT_HASH,
        OP_CREATE_BUFFER_WORLDLINE, OP_REPLACE_RANGE_AS_TICK, SCHEMA_SHA256,
    },
    identity::parse_node_id,
};

use super::Active;

/// The session and recovered host are borrowed immutably throughout a read.
/// No request (including close or another open) can interleave with it.
pub(super) struct EditLaw<'a> {
    pub active: &'a Active,
    pub view: View,
}

impl HistoryLaw for EditLaw<'_> {
    fn authorize(&self, observer: Observer, view: &View) -> Option<Grant> {
        (observer == self.active.observer && *view == self.view).then_some(self.active.grant)
    }

    fn classify(
        &self,
        contract: Option<&InstalledInvocationEvidence>,
        intent: &[u8],
    ) -> Classification {
        if contract.is_none() {
            if let Some(buffer) = crate::authored::history_buffer(intent) {
                return Classification::Member(Aperture(buffer), OP_REPLACE_RANGE_AS_TICK);
            }
        }
        let Some(evidence) = contract.and_then(InstalledInvocationEvidence::legacy_contract) else {
            return Classification::Unknown;
        };
        let Ok((operation, payload)) = echo_wasm_abi::unpack_intent_v1(intent) else {
            return Classification::Unknown;
        };
        if evidence.op_id != operation
            || evidence.op_kind != ContractOperationKind::Mutation
            || evidence.schema_sha256_hex != SCHEMA_SHA256
            || evidence.artifact_hash_hex != GENERATED_RUST_ARTIFACT_HASH
        {
            return Classification::Unknown;
        }
        match operation {
            OP_CREATE_BUFFER_WORLDLINE => Classification::Excluded,
            OP_REPLACE_RANGE_AS_TICK => {
                // Echo charges the complete witness before calling the law. The
                // generated decoder slices within that input before allocating.
                let Ok(vars) =
                    echo_wasm_abi::codec::decode_from_bytes::<ReplaceRangeAsTickVars>(payload)
                else {
                    return Classification::Unknown;
                };
                let input = vars.input;
                let (Ok(buffer), Ok(_basis)) = (
                    parse_node_id(&input.bufferId),
                    parse_node_id(&input.basisHeadId),
                ) else {
                    return Classification::Unknown;
                };
                Classification::Member(Aperture(*buffer.as_bytes()), operation)
            }
            _ => Classification::Unknown,
        }
    }
}
