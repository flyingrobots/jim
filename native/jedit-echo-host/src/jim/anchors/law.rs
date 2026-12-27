//! This module binds logical edit coordinates to the exact verified pure package.
use super::{AnchorError, Location};
use crate::effect_wire::{b, map};
use echo_edict_canonical::{
    decode_canonical_cbor_v1 as decode, encode_canonical_cbor_v1 as encode, CanonicalValueV1 as V,
};
use warp_core::edict_pure;
use AnchorError::InvalidTransform;

const PACKAGE: &[u8] = include_bytes!("../../../../../edict/anchors/transform.cbor");
const PIN: &str = include_str!("../../../../../edict/anchors/transform.sha256");
const LIMITS: edict_pure::EvaluationLimits = edict_pure::EvaluationLimits {
    max_package_bytes: 64 * 1024,
    max_input_bytes: 512,
    max_steps: 10_000,
    max_allocated_bytes: 1 << 20,
    max_output_bytes: 256,
};

impl Location {
    pub(super) fn bounds(self) -> (u64, u64) {
        match self {
            Self::Left(byte) | Self::Right(byte) => (byte, byte),
            Self::Interval(start, end) => (start, end),
        }
    }
}

fn integer(value: u64) -> V {
    V::Integer(value.into())
}

pub(super) fn evaluate(
    basis: [u8; 32],
    location: Location,
    [edit_start, prior_end, result_end]: [u64; 3],
) -> Result<Location, AnchorError> {
    let (start, end) = location.bounds();
    let input = encode(&map(vec![
        ("basisHeadId", b(basis)),
        ("start", integer(start)),
        ("end", integer(end)),
        ("right", V::Bool(matches!(location, Location::Right(_)))),
        ("editStart", integer(edit_start)),
        ("priorEnd", integer(prior_end)),
        ("resultEnd", integer(result_end)),
    ]))
    .map_err(|_| InvalidTransform)?;
    let mut pin = [0; 32];
    hex::decode_to_slice(PIN.trim(), &mut pin).map_err(|_| InvalidTransform)?;
    let answer =
        edict_pure::evaluate(PACKAGE, pin, &input, LIMITS).map_err(|_| InvalidTransform)?;
    let V::Map(fields) = decode(&answer.output).map_err(|_| InvalidTransform)? else {
        return Err(InvalidTransform);
    };
    let field = |name: &str| {
        fields
            .iter()
            .find_map(|(key, value)| match (key, value) {
                (V::Text(key), V::Integer(n)) if key == name => u64::try_from(*n).ok(),
                _ => None,
            })
            .ok_or(InvalidTransform)
    };
    let start = field("start")?;
    let end = field("end")?;
    match (field("swallowed")?, location) {
        (1, Location::Interval(..)) => Err(AnchorError::Swallowed),
        (0, Location::Interval(..)) if start < end => Ok(Location::Interval(start, end)),
        (0, Location::Left(_)) if start == end => Ok(Location::Left(start)),
        (0, Location::Right(_)) if start == end => Ok(Location::Right(start)),
        _ => Err(InvalidTransform),
    }
}
