//! Only the immutable genesis and the decoder live here. Jim.edict writes every successor.
use super::{encode, Edit, Hash, Result, INVALID};
use crate::{
    effect_wire::{b, hash, map},
    rope::schema,
    rope::schema::ImportHostBasis,
};
use echo_edict_canonical::CanonicalValueV1 as V;
use sha2::{Digest, Sha256};
use warp_core::*;

const STATE_NODE: &str = "jim.State";
const STATE_ATOM: &str = "jim.StateFact";
const NORMAL: &[u8] = b"normal";
const HOME: u8 = 0;
const IDLE: u8 = 0;
const GENESIS: [u8; 32] = [0; 32];

pub(super) fn state_id() -> NodeId {
    make_node_id(STATE_NODE)
}

pub(super) fn genesis(realm: Hash, text: &str) -> Result<(WorldlineState, NodeId)> {
    let initial = GraphStore::new(WarpId(realm));
    let basis = ImportHostBasis::File {
        sha256: Sha256::digest(text.as_bytes()).into(),
        byte_length: u64::try_from(text.len()).map_err(|_| INVALID)?,
    };
    let seed =
        schema::seed(&initial, &hex::encode(realm), text, None, &basis).map_err(|_| INVALID)?;
    let buffer = seed.buffer_id;
    let mut graph = seed.into_store();
    let (head, support, _, _) = schema::one_leaf(&graph, buffer).map_err(|_| INVALID)?;
    let mut bytes = NORMAL.to_vec();
    bytes.extend([HOME, IDLE]);
    for field in [buffer.0, head.0, support.0, GENESIS, GENESIS, GENESIS] {
        bytes.extend(field)
    }
    let state = state_id();
    graph.insert_node(
        state,
        NodeRecord {
            ty: make_type_id(STATE_NODE),
        },
    );
    let atom = AtomPayload::new(make_type_id(STATE_ATOM), bytes.into());
    graph.set_node_attachment(state, Some(AttachmentValue::Atom(atom)));
    Ok((
        WorldlineState::from_root_store(graph, state).map_err(|_| INVALID)?,
        buffer,
    ))
}

pub(super) struct Snapshot {
    pub edit: Option<Edit>,
    pub script: Vec<u8>,
    pub progress: Vec<u8>,
    pub retained: Vec<u8>,
    pub head: Hash,
    pub support: Hash,
    pub sequence: u64,
    pub attempt: Hash,
    pub reading: Hash,
    pub observation: Hash,
    pub text: String,
    pub register: String,
    pub mode: String,
    pub cursor: u8,
    pub pending: String,
}

fn take(input: &mut &[u8]) -> Result<Hash> {
    let (id, rest) = input.split_first_chunk().ok_or(INVALID)?;
    *input = rest;
    Ok(*id)
}

pub(super) fn snapshot(graph: &GraphStore, buffer: NodeId) -> Result<Snapshot> {
    let (head, support, sequence, text) = schema::one_leaf(graph, buffer).map_err(|_| INVALID)?;
    let Some(AttachmentValue::Atom(atom)) = graph.node_attachment(&state_id()) else {
        return Err(INVALID.into());
    };
    if atom.type_id != make_type_id(STATE_ATOM) {
        return Err(INVALID.into());
    }
    let (mode, rest) = atom.bytes.split_at_checked(NORMAL.len()).ok_or(INVALID)?;
    let ([cursor, pending], mut body) = rest.split_first_chunk().ok_or(INVALID)?;
    if mode != NORMAL || *cursor != HOME || *pending != IDLE {
        return Err(INVALID.into());
    }
    if [take(&mut body)?, take(&mut body)?, take(&mut body)?] != [buffer.0, head.0, support.0] {
        return Err(INVALID.into());
    }
    let prior_head = take(&mut body)?;
    let prior_support = take(&mut body)?;
    let attempt = take(&mut body)?;
    // The host transports this bounded record without interpreting its
    // operator. Jim checks it against the committed fact before use.
    let (change, retained) = if sequence == 0 {
        (body, &[][..])
    } else {
        const REGISTER_AND_SPAN: usize = 4;
        body.split_at_checked(REGISTER_AND_SPAN).ok_or(INVALID)?
    };
    let (register, edit) = match (sequence, change) {
        (0, []) if [prior_head, prior_support, attempt] == [GENESIS; 3] => (String::new(), None),
        (1.., [byte, start, prior_end, result_end])
            if byte.is_ascii()
                && prior_head != head.0
                && *start == HOME
                && *prior_end == 1
                && *result_end <= *prior_end
                && text
                    .get(..usize::from(*result_end))
                    .is_some_and(<[u8]>::is_ascii) =>
        {
            let edit = Edit {
                prior_head: hex::encode(prior_head),
                head: hex::encode(head.0),
                start: *start,
                prior_end: *prior_end,
                result_end: *result_end,
            };
            (char::from(*byte).to_string(), Some(edit))
        }
        _ => return Err(INVALID.into()),
    };
    const RECORD: usize = 67;
    const PAIR: usize = 132;
    let (retained, tail) = if sequence == 0 {
        (retained, &[][..])
    } else {
        retained.split_at_checked(RECORD).ok_or(INVALID)?
    };
    let (script, progress) = match tail.len() {
        0 | RECORD => (tail, &[][..]),
        _ => tail.split_at_checked(PAIR).ok_or(INVALID)?,
    };
    if !matches!(progress, [] | [1 | 2, ..] if progress.is_empty() || progress.len() == 65) {
        return Err(INVALID.into());
    }
    let observation = encode(&map(vec![
        ("state", b(&atom.bytes)),
        ("text", b(&text)),
        ("headId", b(head.0)),
        ("supportId", b(support.0)),
        ("sequence", V::Integer(sequence.into())),
    ]))?;
    Ok(Snapshot {
        script: script.to_vec(),
        progress: progress.to_vec(),
        mode: std::str::from_utf8(mode).map_err(|_| INVALID)?.to_owned(),
        cursor: *cursor,
        pending: String::new(),
        head: head.0,
        support: support.0,
        sequence,
        attempt,
        reading: window_basis(buffer, prior_head, prior_support),
        observation: hash(b"echo:effect-observation:v1\0", &observation),
        text: String::from_utf8(text).map_err(|_| INVALID)?,
        register,
        retained: retained.to_vec(),
        edit,
    })
}

pub(super) fn window_basis(buffer: NodeId, head: Hash, support: Hash) -> Hash {
    hash(
        b"jim:text-window-basis:v1\0",
        &[buffer.0, head, support].concat(),
    )
}
