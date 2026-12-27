//! Shared identities for the direct-file import.
pub(crate) mod schema;
use warp_core::NodeId;
pub const MAX_LEAF_BYTES: usize = 4096;
pub const BUFFER_NODE_ID_DOMAIN: &[u8] = b"jedit.text.buffer-key.v1\0";
pub fn buffer_node_id(buffer_key: &str) -> NodeId {
    crate::identity::content_node_id(BUFFER_NODE_ID_DOMAIN, buffer_key.as_bytes())
}
