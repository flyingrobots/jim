//! Only the immutable genesis and the decoder live here. Jim.edict writes every successor.
use super::{encode, Edit, Hash, Result, INVALID};
use crate::{
    effect_wire::{b, hash, map},
    import_anchor::ImportHostBasis,
    rope::schema,
};
use echo_edict_canonical::CanonicalValueV1 as V;
use sha2::{Digest, Sha256};
use warp_core::*;

const STATE_NODE: &str = "jim.State";
const STATE_ATOM: &str = "jim.StateFact";
const NORMAL: &[u8] = b"normal";
const HOME: u8 = 0;
const RIGHT: u8 = 1;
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
    let ids = schema::support(&graph, buffer).map_err(|_| INVALID)?;
    let (head, support) = (ids.head, ids.root);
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
    pub children: Option<[NodeId; 2]>,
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
    let (ids, sequence, text) = schema::projection(graph, buffer).map_err(|_| INVALID)?;
    let (head, support) = (ids.head, ids.root);
    let Some(AttachmentValue::Atom(atom)) = graph.node_attachment(&state_id()) else {
        return Err(INVALID.into());
    };
    if atom.type_id != make_type_id(STATE_ATOM) {
        return Err(INVALID.into());
    }
    let (mode, rest) = atom.bytes.split_at_checked(NORMAL.len()).ok_or(INVALID)?;
    let ([cursor, pending], mut body) = rest.split_first_chunk().ok_or(INVALID)?;
    if mode != NORMAL || *pending != IDLE {
        return Err(INVALID.into());
    }
    if [take(&mut body)?, take(&mut body)?, take(&mut body)?] != [buffer.0, head.0, support.0] {
        return Err(INVALID.into());
    }
    let prior_head = take(&mut body)?;
    let prior_support = take(&mut body)?;
    let attempt = take(&mut body)?;
    let motion = *cursor == RIGHT
        && sequence == 0
        && body.is_empty()
        && prior_head == head.0
        && prior_support == support.0
        && attempt != GENESIS
        && text.get(..2).is_some_and(<[u8]>::is_ascii);
    let (register, edit, retained) = if motion {
        (String::new(), None, &[][..])
    } else if *cursor == HOME {
        change(
            sequence,
            body,
            [prior_head, prior_support, attempt],
            head.0,
            &text,
        )?
    } else {
        return Err(INVALID.into());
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
    let sequence = if motion { 1 } else { sequence };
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
        children: ids.children,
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

pub(super) fn change<'a>(
    sequence: u64,
    body: &'a [u8],
    [prior_head, prior_support, attempt]: [Hash; 3],
    head: Hash,
    text: &[u8],
) -> Result<(String, Option<Edit>, &'a [u8])> {
    const PAIR: u8 = u8::MAX;
    if let (1.., [PAIR, rest @ ..]) = (sequence, body) {
        let ([a, b, c, d, e, f, g, h], retained) = rest.split_first_chunk().ok_or(INVALID)?;
        let start = u16::from_be_bytes([*a, *b]);
        let end = u16::from_be_bytes([*c, *d]);
        let second = super::Interval {
            start: u16::from_be_bytes([*e, *f]),
            end: u16::from_be_bytes([*g, *h]),
        };
        let text = std::str::from_utf8(text).map_err(|_| INVALID)?;
        if prior_head == head
            || start >= end
            || end >= second.start
            || second.start >= second.end
            || text.get(usize::from(start)..usize::from(end)).is_none()
            || text
                .get(usize::from(second.start)..usize::from(second.end))
                .is_none()
        {
            return Err(INVALID.into());
        }
        let edit = Edit {
            prior_head: hex::encode(prior_head),
            head: hex::encode(head),
            start,
            prior_end: end,
            result_end: end,
            second: Some(second),
        };
        return Ok((String::new(), Some(edit), retained));
    }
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
                && prior_head != head
                && *start == HOME
                && *prior_end == 1
                && *result_end <= *prior_end
                && text
                    .get(..usize::from(*result_end))
                    .is_some_and(<[u8]>::is_ascii) =>
        {
            let edit = Edit {
                prior_head: hex::encode(prior_head),
                head: hex::encode(head),
                start: (*start).into(),
                prior_end: (*prior_end).into(),
                result_end: (*result_end).into(),
                second: None,
            };
            (char::from(*byte).to_string(), Some(edit))
        }
        _ => return Err(INVALID.into()),
    };
    Ok((register, edit, retained))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn disjoint_state_decodes_two_intervals_before_retained_record() {
        let decode =
            |bytes: &'static [u8], head| change(1, bytes, [[1; 32]; 3], head, "AéB".as_bytes());
        let pair = &[255, 0, 0, 0, 1, 0, 3, 0, 4, 42];
        let (register, edit, retained) = decode(pair, [2; 32]).unwrap();
        assert!(register.is_empty());
        assert_eq!(retained, [42]);
        assert_eq!(
            serde_json::to_value(edit.unwrap()).unwrap()["second"],
            serde_json::json!({"start":3,"end":4})
        );
        assert!(decode(pair, [1; 32]).is_err());
        for invalid in [
            &[255, 0, 0, 0, 3, 0, 1, 0, 4][..],
            &[255, 0, 0, 0, 1, 0, 2, 0, 4],
            &[255, 0, 0, 0, 1, 0, 3, 0, 5],
            &[255, 0],
        ] {
            assert!(decode(invalid, [2; 32]).is_err());
        }
    }
}

#[cfg(test)]
mod observation_tests {
    use super::*;
    use crate::jim::Session;

    #[test]
    fn disjoint_atom_decodes_but_cannot_borrow_a_single_edit_terminal() {
        let dir = tempfile::tempdir().unwrap();
        let mut session = Session::open(dir.path(), "aéB").unwrap();
        let basis = session.projection().unwrap().basis;
        session.key(1, &basis, "~", 0, false).unwrap();
        let original = session.snapshot().unwrap();
        let world = session
            .realm
            .host()
            .runtime()
            .worldlines()
            .get(&session.head.worldline_id)
            .unwrap()
            .state();
        let mut graph = world.store(&world.root().warp_id).unwrap().clone();
        let Some(AttachmentValue::Atom(atom)) = graph.node_attachment(&state_id()) else {
            panic!("committed Jim atom missing");
        };
        // Keep the real buffer, heads and retained record in a private graph copy.
        let prefix = atom
            .bytes
            .len()
            .checked_sub(original.retained.len())
            .unwrap()
            .checked_sub(4)
            .unwrap();
        let mut bytes = atom.bytes[..prefix].to_vec();
        bytes.extend([255, 0, 0, 0, 1, 0, 3, 0, 4]);
        bytes.extend(&original.retained);
        let replacement = AtomPayload::new(atom.type_id, bytes.into());
        graph.set_node_attachment(state_id(), Some(AttachmentValue::Atom(replacement)));
        let mut pair = snapshot(&graph, session.buffer).unwrap();
        assert!(pair.edit.as_ref().unwrap().second.is_some());
        assert_ne!(pair.observation, original.observation);
        assert_eq!(session.repeat_source(&pair, 1).unwrap(), None);
        pair.edit.as_mut().unwrap().prior_head = hex::encode(pair.head);
        assert!(session.repeat_source(&pair, 1).is_err());
        assert_eq!(
            session
                .project(snapshot(&graph, session.buffer).unwrap())
                .unwrap_err(),
            INVALID
        );
        assert_eq!(
            session.snapshot().unwrap().observation,
            original.observation
        );
    }
}
