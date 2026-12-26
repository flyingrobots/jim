//! What a settled submission looks like on the wire: the Action outcome and
//! the public observation, mapped field by field.

use warp_core::{
    AmbyteFailureCode, AmbyteObservationV1, AmbyteOutcome, AmbyteReadDependency,
    AmbyteTypedAddress, AmbyteValue, EchoBoundedReadObservationLookupV1,
    EchoOperationActionCoordinateV1, EchoOperationActionOutcomeV1, EchoOperationBoundedReadArmV1,
    EchoOperationViolationCapabilityV1, EchoOperationViolationV1, TrustedRuntimeHost,
};

use super::wire::{
    NodeAddress, Observation, ObservedOutcome, ObservedRead, Posture, ReadResult, Violation,
};

pub fn settled(host: &TrustedRuntimeHost, submission: &[u8; 32]) -> ReadResult {
    let mut result = ReadResult {
        submission_id: hex::encode(submission),
        posture: Posture::Unsettled,
        commit_id: None,
        decided_by_commit_id: None,
        evaluation_basis_id: None,
        observation: None,
        violation: None,
        stopped_at: None,
        obstruction: None,
    };
    let Some(outcome) = host.echo_operation_action_outcome_v1(submission) else {
        if let Some(kind) = host.echo_operation_action_admission_obstruction_v1(submission) {
            result.posture = Posture::AdmissionObstructed;
            result.obstruction = Some(format!("{kind:?}"));
        }
        return result;
    };
    match outcome {
        EchoOperationActionOutcomeV1::Committed(receipt) => {
            result.posture = Posture::Committed;
            result.commit_id = Some(hex::encode(receipt.commit_id()));
            result.observation = observation(host, submission);
        }
        // An effect Action's outcome (echo#1258) is not a bounded read's.
        EchoOperationActionOutcomeV1::Effect(_) => {}
        EchoOperationActionOutcomeV1::BoundedRead(settled) => {
            if let Some(EchoOperationActionCoordinateV1::Commit(decided)) = settled.coordinate() {
                result.decided_by_commit_id = Some(hex::encode(decided.commit_id()));
            }
            match settled.arm() {
                EchoOperationBoundedReadArmV1::RefusedStale {
                    evaluation_basis_id,
                    ..
                } => {
                    result.posture = Posture::RefusedStale;
                    result.evaluation_basis_id = Some(hex::encode(evaluation_basis_id.as_hash()));
                }
                EchoOperationBoundedReadArmV1::Failed { .. } => {
                    result.posture = Posture::Failed;
                    result.observation = observation(host, submission);
                }
                EchoOperationBoundedReadArmV1::RefusedOutsideKeys { .. } => {
                    result.posture = Posture::RefusedOutsideKeys;
                    result.observation = observation(host, submission);
                }
                EchoOperationBoundedReadArmV1::ReadOutsideAperture { address, .. } => {
                    result.posture = Posture::ReadOutsideAperture;
                    result.stopped_at = Some(NodeAddress {
                        warp_id: hex::encode(address.warp_id.0),
                        node_id: hex::encode(address.local_id.0),
                    });
                }
            }
        }
        EchoOperationActionOutcomeV1::Violated(violated) => {
            result.posture = Posture::Violated;
            result.violation = Some(violation(violated.violation()));
        }
        EchoOperationActionOutcomeV1::Obstructed(obstruction) => {
            result.obstruction = Some(format!("{obstruction:?}"));
        }
        EchoOperationActionOutcomeV1::RejectedFootprintConflict(_) => {
            result.obstruction = Some("footprint conflict".to_owned());
        }
    }
    result
}

fn observation(host: &TrustedRuntimeHost, submission: &[u8; 32]) -> Option<Observation> {
    match host.echo_operation_bounded_read_observation_v1(submission)? {
        EchoBoundedReadObservationLookupV1::Retained(observation) => Some(observed(&observation)),
        EchoBoundedReadObservationLookupV1::ObservationBytesNotRetained(_) => None,
    }
}

fn violation(violation: &EchoOperationViolationV1) -> Violation {
    let (code, capability, bound) = match violation {
        EchoOperationViolationV1::CapabilityNotGranted { capability } => (
            "capability-not-granted",
            Some(match capability {
                EchoOperationViolationCapabilityV1::ReadAtoms => "read-atoms",
                EchoOperationViolationCapabilityV1::ReadSlots => "read-slots",
                EchoOperationViolationCapabilityV1::WriteSlots => "write-slots",
            }),
            None,
        ),
        EchoOperationViolationV1::ChargeExceedsBound { bound, .. } => {
            ("charge-exceeds-bound", None, Some(*bound))
        }
        _ => ("other-violation", None, None),
    };
    Violation {
        code,
        capability,
        charge: violation.charge(),
        bound,
    }
}

fn observed(observation: &AmbyteObservationV1) -> Observation {
    let address = |kind, a: &AmbyteTypedAddress| ObservedRead {
        kind,
        warp_id: hex::encode(a.warp()),
        node_id: hex::encode(a.node()),
        type_id: hex::encode(a.atom_type()),
    };
    Observation {
        digest: hex::encode(observation.digest()),
        charge: observation.charge(),
        canonical_hex: hex::encode(observation.encode()),
        outcome: match observation.outcome() {
            AmbyteOutcome::Value(AmbyteValue::Bytes(bytes)) => ObservedOutcome::Value {
                bytes_hex: hex::encode(bytes),
            },
            AmbyteOutcome::Failure(occurrence) => ObservedOutcome::Failure {
                code: match occurrence.code() {
                    AmbyteFailureCode::Missing => "missing",
                    AmbyteFailureCode::WrongType => "wrong-type",
                    AmbyteFailureCode::TooLarge => "too-large",
                    AmbyteFailureCode::Require => "require",
                },
            },
        },
        reads: observation
            .reads()
            .iter()
            .map(|read| match read {
                AmbyteReadDependency::Atom(a) => address("atom", a),
                AmbyteReadDependency::AtomAbsent(a) => address("atom-absent", a),
            })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// W9's low-`U` violation: Echo's F5 record, published with both numbers.
    #[test]
    fn charge_exceeds_bound_is_published_with_charge_and_bound() {
        let published = violation(&EchoOperationViolationV1::ChargeExceedsBound {
            charge: 1_048_584,
            bound: 1_048_583,
        });
        assert_eq!(published.code, "charge-exceeds-bound");
        assert_eq!(published.capability, None);
        assert_eq!(published.charge, 1_048_584);
        assert_eq!(published.bound, Some(1_048_583));
    }

    /// A violation that carries no bound publishes none.
    #[test]
    fn a_capability_violation_has_no_bound() {
        let published = violation(&EchoOperationViolationV1::CapabilityNotGranted {
            capability: EchoOperationViolationCapabilityV1::ReadAtoms,
        });
        assert_eq!(
            (published.code, published.bound, published.charge),
            ("capability-not-granted", None, 0)
        );
    }
}
