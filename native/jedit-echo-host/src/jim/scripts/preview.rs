//! Bind the authenticated pair and the two reachable bytes to Jim's pure law.
use super::{b, encode, map, Result, Session, Snapshot, ENTRY, FIRST, INVALID, V};
use crate::jim::{decode_canonical_cbor_v1, STALE_BASIS};
use warp_core::edict_pure;

const PACKAGE: &[u8] = include_bytes!("../../../../../edict/jim/packages/preview.cbor");
const PIN: &str = include_str!("../../../../../edict/jim/packages/preview.sha256");
const MISSING: u64 = 256;
const NO_REFUSAL: usize = 0;
const NO_ASCII_BYTE: usize = 1;
const NOT_ASCII_LETTER: usize = 2;
const EMPTY_PREFIX: usize = 0;
const FIRST_PREFIX: usize = 1;
const FULL_PREFIX: usize = 2;
const MISSING_BYTE_REASON: &str = "no-ascii-byte";
const NON_LETTER_REASON: &str = "not-ascii-letter";
const LIMITS: edict_pure::EvaluationLimits = edict_pure::EvaluationLimits {
    max_package_bytes: 64 * 1024,
    max_input_bytes: 512,
    max_steps: 10_000,
    max_allocated_bytes: 1 << 20,
    max_output_bytes: 256,
};

/// Prediction only. Playback still checks and settles each entry independently.
#[derive(Debug, PartialEq, Eq)]
pub struct ScriptPreview {
    /// Committed projection used for the forecast.
    pub basis: String,
    /// Recording attempt that opened the pair.
    pub macro_id: String,
    /// Expected total successful entries, including a resumed prefix.
    pub prefix: usize,
    /// First predicted refusal in recording order.
    pub obstructed: Option<PredictedStop>,
}

/// A refusal forecast has no attempt or terminal receipt.
#[derive(Debug, PartialEq, Eq)]
pub struct PredictedStop {
    /// One-based position in register a.
    pub entry: usize,
    /// Jim playback refusal code.
    pub reason: &'static str,
}

impl Session {
    /// Predict register a at this reading without preparing or settling a key.
    ///
    /// # Errors
    /// Rejects stale readings, absent or incomplete pairs and invalid evidence.
    pub fn preview_script(&self, basis: &str) -> Result<ScriptPreview> {
        let current = self.projection()?;
        if current.basis != basis {
            return Err(STALE_BASIS.into());
        }
        let report = current.script.ok_or("missing-script")?;
        let (prefix, obstructed) = forecast(&self.snapshot()?)?;
        Ok(ScriptPreview {
            basis: current.basis,
            macro_id: report.macro_id,
            prefix,
            obstructed,
        })
    }
}

fn number(value: u64) -> V {
    V::Integer(value.into())
}

fn forecast(view: &Snapshot) -> Result<(usize, Option<PredictedStop>)> {
    let entries = view.script.strip_prefix(b"a1").ok_or(INVALID)?;
    let ([first, second], []) = entries.as_chunks::<ENTRY>() else {
        return Err("missing-script".into());
    };
    let mut bytes = view.text.bytes();
    let input = encode(&map(vec![
        ("basisHeadId", b(view.head)),
        ("first", number(first[0].into())),
        ("second", number(second[0].into())),
        ("left", number(bytes.next().map_or(MISSING, u64::from))),
        ("right", number(bytes.next().map_or(MISSING, u64::from))),
        ("resume", V::Bool(view.progress.first() == Some(&FIRST))),
    ]))?;
    let mut pin = [0; 32];
    hex::decode_to_slice(PIN.trim(), &mut pin).map_err(|_| INVALID)?;
    let answer = edict_pure::evaluate(PACKAGE, pin, &input, LIMITS).map_err(|_| INVALID)?;
    let V::Map(fields) = decode_canonical_cbor_v1(&answer.output).map_err(|_| INVALID)? else {
        return Err(INVALID.into());
    };
    let field = |name: &str| {
        fields
            .iter()
            .find_map(|(key, value)| match (key, value) {
                (V::Text(key), V::Integer(n)) if key == name => usize::try_from(*n).ok(),
                _ => None,
            })
            .ok_or(INVALID)
    };
    let prefix = field("prefix")?;
    let reason = match (prefix, field("reason")?) {
        (FULL_PREFIX, NO_REFUSAL) => return Ok((prefix, None)),
        (EMPTY_PREFIX | FIRST_PREFIX, NO_ASCII_BYTE) => MISSING_BYTE_REASON,
        (EMPTY_PREFIX | FIRST_PREFIX, NOT_ASCII_LETTER) => NON_LETTER_REASON,
        _ => return Err(INVALID.into()),
    };
    let entry = prefix.checked_add(1).ok_or(INVALID)?;
    Ok((prefix, Some(PredictedStop { entry, reason })))
}
