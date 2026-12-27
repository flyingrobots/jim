//! Canonical invocation adapter shared by the admitted Edict effect programs.
use crate::error::{HostError, HostResult};
use echo_edict_canonical::{encode_canonical_cbor_v1 as encode, CanonicalValueV1 as V};
use warp_core::{
    EchoOperationApplicationBasisV1, EchoOperationBudgetV1, TrustedRuntimeHost, WriterHeadKey,
};
type Hash = [u8; 32];
const TARIFF: &str = "ambyte-tariff/3";

pub(crate) fn hash(domain: &[u8], bytes: &[u8]) -> Hash {
    let mut hasher = blake3::Hasher::new();
    hasher.update(domain);
    hasher.update(&(bytes.len() as u64).to_le_bytes());
    hasher.update(bytes);
    hasher.finalize().into()
}

pub(crate) fn t(value: &str) -> V {
    V::Text(value.to_owned())
}

pub(crate) fn map(fields: Vec<(&str, V)>) -> V {
    V::Map(fields.into_iter().map(|(k, v)| (t(k), v)).collect())
}

pub(crate) fn b(bytes: impl AsRef<[u8]>) -> V {
    V::Bytes(bytes.as_ref().to_vec())
}

fn echo(e: impl std::fmt::Debug) -> HostError {
    HostError::Echo(format!("effect invocation: {e:?}"))
}

pub(crate) struct Program {
    pub grant: Hash,
    pub identity: Hash,
    pub coordinate: String,
    pub budget: EchoOperationBudgetV1,
    pub units: u64,
}
impl Program {
    pub(crate) fn application(input: &[u8]) -> EchoOperationApplicationBasisV1 {
        EchoOperationApplicationBasisV1::new(
            hash(
                b"echo:operation-profile:v1\0",
                b"echo.operation.basis.edict-effect/v1",
            ),
            hash(b"echo:operation-edict-effect-basis:v1\0", input),
        )
    }

    pub(crate) fn invocation(
        &self,
        host: &TrustedRuntimeHost,
        head: WriterHeadKey,
        input: &[u8],
    ) -> HostResult<Vec<u8>> {
        let basis = host
            .echo_operation_evaluation_basis_v1(head, Self::application(input))
            .map_err(echo)?;
        let app = basis.application_basis();
        let budget = self.budget;
        let mut fields = vec![
            ("schema", t("echo.operation-invocation/v1")),
            ("kind", t("edict-effect-program/v1")),
            ("package_id", b(self.identity)),
            ("operation_coordinate", t(&self.coordinate)),
            ("authority_grant_identity", b(self.grant)),
            (
                "delegated_budget",
                map(vec![
                    ("steps", V::Integer(budget.steps().into())),
                    ("read_bytes", V::Integer(budget.read_bytes().into())),
                    ("write_bytes", V::Integer(budget.write_bytes().into())),
                ]),
            ),
            ("application_input_bytes", V::Bytes(input.to_vec())),
            (
                "evaluation_basis",
                map(vec![
                    ("worldline_id", b(head.worldline_id.as_bytes())),
                    ("head_id", b(head.head_id.as_bytes())),
                    (
                        "worldline_tick",
                        V::Integer(basis.worldline_tick().as_u64().into()),
                    ),
                    (
                        "commit_global_tick",
                        basis
                            .commit_global_tick()
                            .map_or(V::Null, |tick| V::Integer(tick.as_u64().into())),
                    ),
                    ("state_root", b(basis.state_root())),
                    ("commit_id", b(basis.commit_id())),
                    (
                        "application_basis_schema_identity",
                        b(app.schema_identity()),
                    ),
                    ("application_basis_value_identity", b(app.value_identity())),
                ]),
            ),
        ];
        {
            fields.push((
                "semantic_budget",
                map(vec![
                    ("tariff", t(TARIFF)),
                    ("units", V::Integer(self.units.into())),
                ]),
            ));
        }
        encode(&map(fields)).map_err(echo)
    }
}
