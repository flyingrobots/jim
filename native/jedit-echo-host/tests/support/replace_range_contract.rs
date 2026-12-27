use serde::{Deserialize, Serialize};
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum SemanticObstructionCode {
    RangeOrderInvalid,
    RangeOutOfBounds,
    Utf8BoundaryInvalid,
    NoOp,
    BasisNotCanonical,
    ArithmeticOverflow,
    FactMissing,
    FactMalformed,
    ContentIdentityMismatch,
    MalformedRope,
}

impl SemanticObstructionCode {
    pub const ALL: [Self; 10] = [
        Self::RangeOrderInvalid,
        Self::RangeOutOfBounds,
        Self::Utf8BoundaryInvalid,
        Self::NoOp,
        Self::BasisNotCanonical,
        Self::ArithmeticOverflow,
        Self::FactMissing,
        Self::FactMalformed,
        Self::ContentIdentityMismatch,
        Self::MalformedRope,
    ];

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::RangeOrderInvalid => "range-order-invalid",
            Self::RangeOutOfBounds => "range-out-of-bounds",
            Self::Utf8BoundaryInvalid => "utf8-boundary-invalid",
            Self::NoOp => "no-op",
            Self::BasisNotCanonical => "basis-not-canonical",
            Self::ArithmeticOverflow => "arithmetic-overflow",
            Self::FactMissing => "fact-missing",
            Self::FactMalformed => "fact-malformed",
            Self::ContentIdentityMismatch => "content-identity-mismatch",
            Self::MalformedRope => "malformed-rope",
        }
    }
}

pub const ORACLE_SCHEMA_VERSION: u32 = 1;
pub const ORACLE_COORDINATE: &str = "jedit.text.ReplaceRange.oracle@1";
pub const APPLICATION_SCHEMA_COORDINATE: &str = "jedit.text.schema@1";
pub const INVOCATION_SCHEMA_COORDINATE: &str = "jedit.text.ReplaceRange.oracle-invocation@1";
pub const HISTORICAL_PLANNER_CHECKPOINT_COMMIT: &str = "c70e12d73b4b00bc92412bab67e1761f7dd22f82";
pub const HISTORICAL_PLANNER_CHECKPOINT_ROLE: &str = "provenance-only";
pub const EVIDENCE_GRADE: &str = "deterministic-self-validation";
pub const INDEPENDENCE_LIMIT: &str = "independent finite-corpus evidence begins only when a separately implemented Echo evaluator agrees";
pub const ORACLE_WARP_LABEL: &str = "jedit.replace-range.oracle.v1";
pub const OBSTRUCTED_PATCH_POSTURE: &str = "no-mutation-plan";

#[cfg(test)]
mod tests {
    use std::collections::BTreeSet;

    use super::*;

    #[test]
    fn operation_contract_constants_are_frozen() {
        assert_eq!(ORACLE_SCHEMA_VERSION, 1);
        assert_eq!(ORACLE_COORDINATE, "jedit.text.ReplaceRange.oracle@1");
        assert_eq!(APPLICATION_SCHEMA_COORDINATE, "jedit.text.schema@1");
        assert_eq!(
            INVOCATION_SCHEMA_COORDINATE,
            "jedit.text.ReplaceRange.oracle-invocation@1"
        );
        assert_eq!(HISTORICAL_PLANNER_CHECKPOINT_COMMIT.len(), 40);
        assert_eq!(HISTORICAL_PLANNER_CHECKPOINT_ROLE, "provenance-only");
        assert_eq!(EVIDENCE_GRADE, "deterministic-self-validation");
        assert!(INDEPENDENCE_LIMIT.contains("separately implemented Echo evaluator"));
        assert_eq!(ORACLE_WARP_LABEL, "jedit.replace-range.oracle.v1");
        assert_eq!(OBSTRUCTED_PATCH_POSTURE, "no-mutation-plan");
    }

    #[test]
    fn semantic_obstruction_wire_values_are_bijective() {
        let mut wire_values = BTreeSet::new();
        for code in SemanticObstructionCode::ALL {
            let encoded = serde_json::to_string(&code).expect("obstruction code should encode");
            assert_eq!(encoded, format!("\"{}\"", code.as_str()));
            assert_eq!(
                serde_json::from_str::<SemanticObstructionCode>(&encoded)
                    .expect("obstruction code should decode"),
                code
            );
            assert!(wire_values.insert(code.as_str()));
        }
        assert_eq!(wire_values.len(), SemanticObstructionCode::ALL.len());
        assert!(serde_json::from_str::<SemanticObstructionCode>("\"unknown\"").is_err());
    }
}
