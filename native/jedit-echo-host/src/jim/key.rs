//! Terminal key encoding and attempt identity.
use super::{b, encode, hash, map, Hash, Result, V};

const KEY_BYTES: usize = 32;
const MODIFIER_MASK: u8 = 0b1111;

pub(super) struct Key<'a> {
    pub(super) sequence: u64,
    pub(super) basis: &'a str,
    pub(super) key: &'a str,
    pub(super) modifiers: u8,
    pub(super) composing: bool,
    pub(super) positions: Option<[u16; 2]>,
}

impl Key<'_> {
    pub(super) fn fields(&self) -> Vec<(&'static str, V)> {
        vec![
            ("sequence", V::Integer(self.sequence.into())),
            ("key", b(self.key)),
            ("modifiers", V::Integer(self.modifiers.into())),
            ("composing", V::Bool(self.composing)),
            ("source", b("terminal")),
            ("principal", b("local")),
        ]
    }

    pub(super) fn command_fields(&self, view: &super::state::Snapshot) -> Vec<(&'static str, V)> {
        let mut fields = self.fields();
        let [left, right] = self.positions.unwrap_or_default();
        fields.extend([
            ("selected", V::Bool(self.positions.is_some())),
            ("leftByte", V::Integer(left.into())),
            ("rightByte", V::Integer(right.into())),
            (
                "boundedText",
                b(if self.positions.is_some() {
                    view.text.as_str()
                } else {
                    ""
                }),
            ),
        ]);
        if let Some([left, right]) = view.children {
            fields.extend([("leftId", b(left.0)), ("rightId", b(right.0))]);
        }
        fields
    }

    pub(super) fn identity(&self, realm: Hash, release: Hash) -> Result<Hash> {
        if !(1..=KEY_BYTES).contains(&self.key.len())
            || self.modifiers > MODIFIER_MASK
            || self.sequence == 0
            || self.basis.len() != 64
            || !self
                .basis
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
        {
            return Err("invalid-key".into());
        }
        let mut fields = self.fields();
        if let Some([first, second]) = self.positions {
            fields.push((
                "positions",
                b([first.to_be_bytes(), second.to_be_bytes()].concat()),
            ));
        }
        fields.extend([
            ("basis", b(self.basis)),
            ("realm", b(realm)),
            ("release", b(release)),
        ]);
        Ok(hash(b"jim:terminal-attempt:v1\0", &encode(&map(fields))?))
    }
}
