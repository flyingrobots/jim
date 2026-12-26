use warp_core::NodeId;

use crate::error::{HostError, HostResult};
use crate::identity::node_id_hex;
use crate::records::{BufferFact, HeadFact};

use super::fault::{RopeFault, RopeResult};
use super::{GraphFacts, PlanContext, RopeNode};

#[derive(Clone, Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowSupport {
    pub leaf_id: String,
    pub blob_id: String,
    pub content_hash: String,
    pub start_byte: u64,
    pub end_byte: u64,
}

#[derive(Clone, Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowLine {
    pub line_number: u64,
    pub start_byte: u64,
    pub end_byte: u64,
    pub text: String,
}

#[derive(Clone, Debug, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowProjection {
    pub buffer_id: String,
    pub basis_head_id: String,
    pub root_node_id: Option<String>,
    pub byte_length: u64,
    pub line_count: u64,
    pub start_byte: u64,
    pub end_byte: u64,
    pub text: String,
    pub lines: Vec<WindowLine>,
    pub support: Vec<WindowSupport>,
}

pub fn read_window<T: GraphFacts>(
    source: &T,
    buffer_id: NodeId,
    basis_head_id: NodeId,
    start_byte: u64,
    end_byte: u64,
    max_bytes: u64,
) -> HostResult<WindowProjection> {
    if super::schema::is(source, buffer_id, "Buffer") {
        return super::schema::window(
            source,
            buffer_id,
            basis_head_id,
            start_byte,
            end_byte,
            max_bytes,
        );
    }
    let mut context = PlanContext::new(source);
    let _buffer: BufferFact = context.read_fact(buffer_id)?;
    let head: HeadFact = context.read_fact(basis_head_id)?;
    if NodeId::from(head.buffer_id) != buffer_id {
        return Err(HostError::InvalidRequest(
            "basis head belongs to another buffer".to_owned(),
        ));
    }
    if start_byte > end_byte || end_byte > head.byte_length {
        return Err(HostError::InvalidRequest(format!(
            "window {start_byte}..{end_byte} exceeds {} bytes",
            head.byte_length
        )));
    }
    let bounded_end = end_byte.min(start_byte.saturating_add(max_bytes));
    let mut bytes = Vec::new();
    let mut support = Vec::new();
    if let Some(root) = head.root_node_id.map(NodeId::from) {
        collect_range(
            &mut context,
            root,
            0,
            start_byte,
            bounded_end,
            &mut bytes,
            &mut support,
        )
        .map_err(RopeFault::into_host_error)?;
    }
    let (text, actual_end) = complete_utf8_prefix(bytes, start_byte, bounded_end)?;
    support.retain(|item| item.start_byte < actual_end);
    for item in &mut support {
        item.end_byte = item.end_byte.min(actual_end);
    }
    let first_line = if let Some(root) = head.root_node_id.map(NodeId::from) {
        count_breaks_before(&mut context, root, start_byte)?
    } else {
        0
    };
    let lines = window_lines(&text, first_line, start_byte)?;
    Ok(WindowProjection {
        buffer_id: node_id_hex(buffer_id),
        basis_head_id: node_id_hex(basis_head_id),
        root_node_id: head.root_node_id.map(NodeId::from).map(node_id_hex),
        byte_length: head.byte_length,
        line_count: head.line_count,
        start_byte,
        end_byte: actual_end,
        text,
        lines,
        support,
    })
}

pub(super) fn complete_utf8_prefix(
    bytes: Vec<u8>,
    start_byte: u64,
    bounded_end: u64,
) -> HostResult<(String, u64)> {
    match String::from_utf8(bytes) {
        Ok(text) => Ok((text, bounded_end)),
        Err(error) => {
            let utf8_error = error.utf8_error();
            if utf8_error.error_len().is_some() {
                return Err(HostError::InvalidRequest(
                    "window range splits a UTF-8 code point".to_owned(),
                ));
            }
            let valid_length = utf8_error.valid_up_to();
            let mut prefix = error.into_bytes();
            prefix.truncate(valid_length);
            let text = String::from_utf8(prefix)
                .map_err(|_| HostError::InvalidRequest("window range is not UTF-8".to_owned()))?;
            let valid_length = u64::try_from(valid_length).map_err(|_| {
                HostError::InvalidRequest("window UTF-8 prefix length overflow".to_owned())
            })?;
            let actual_end = start_byte
                .checked_add(valid_length)
                .ok_or_else(|| HostError::InvalidRequest("window UTF-8 end overflow".to_owned()))?;
            Ok((text, actual_end))
        }
    }
}

pub(super) fn read_range_bytes<T: GraphFacts>(
    context: &mut PlanContext<'_, T>,
    root: Option<NodeId>,
    start_byte: u64,
    end_byte: u64,
) -> RopeResult<Vec<u8>> {
    let mut bytes = Vec::new();
    let mut support = Vec::new();
    if let Some(root_id) = root {
        collect_range(
            context,
            root_id,
            0,
            start_byte,
            end_byte,
            &mut bytes,
            &mut support,
        )?;
    }
    Ok(bytes)
}

#[allow(clippy::too_many_arguments)]
fn collect_range<T: GraphFacts>(
    context: &mut PlanContext<'_, T>,
    node_id: NodeId,
    node_start: u64,
    range_start: u64,
    range_end: u64,
    output: &mut Vec<u8>,
    support: &mut Vec<WindowSupport>,
) -> RopeResult<()> {
    let metrics = context
        .node_metrics(node_id)
        .map_err(RopeFault::structural_dependency)?;
    let node_end =
        RopeFault::checked_add_u64(node_start, metrics.byte_length, "rope node end overflow")?;
    if range_end <= node_start || range_start >= node_end {
        return Ok(());
    }
    match context
        .rope_node(node_id)
        .map_err(RopeFault::structural_dependency)?
    {
        RopeNode::Branch(branch) => {
            let left = NodeId::from(branch.left);
            let left_length = context
                .node_metrics(left)
                .map_err(RopeFault::structural_dependency)?
                .byte_length;
            collect_range(
                context,
                left,
                node_start,
                range_start,
                range_end,
                output,
                support,
            )?;
            let right_start =
                RopeFault::checked_add_u64(node_start, left_length, "rope child start overflow")?;
            collect_range(
                context,
                NodeId::from(branch.right),
                right_start,
                range_start,
                range_end,
                output,
                support,
            )
        }
        RopeNode::Leaf(leaf) => {
            let overlap_start = range_start.max(node_start);
            let overlap_end = range_end.min(node_end);
            let blob_id = NodeId::from(leaf.blob_id);
            let blob = context.verified_blob_fault(blob_id)?;
            let overlap_start_offset = overlap_start.checked_sub(node_start).ok_or_else(|| {
                RopeFault::declared_rope_inconsistent(
                    "window overlap starts before its rope node".to_owned(),
                )
            })?;
            let overlap_end_offset = overlap_end.checked_sub(node_start).ok_or_else(|| {
                RopeFault::declared_rope_inconsistent(
                    "window overlap ends before its rope node".to_owned(),
                )
            })?;
            let relative_start = RopeFault::checked_add_u64(
                leaf.byte_start,
                overlap_start_offset,
                "leaf range start overflow",
            )?;
            let relative_end = RopeFault::checked_add_u64(
                leaf.byte_start,
                overlap_end_offset,
                "leaf range end overflow",
            )?;
            let relative_start = usize::try_from(relative_start).map_err(|_| {
                RopeFault::declared_rope_inconsistent("window offset exceeds memory".to_owned())
            })?;
            let relative_end = usize::try_from(relative_end).map_err(|_| {
                RopeFault::declared_rope_inconsistent("window end exceeds memory".to_owned())
            })?;
            let slice = blob
                .bytes
                .get(relative_start..relative_end)
                .ok_or_else(|| {
                    RopeFault::fact_malformed(format!("leaf {} exceeds blob", node_id_hex(node_id)))
                })?;
            output.extend_from_slice(slice);
            support.push(WindowSupport {
                leaf_id: node_id_hex(node_id),
                blob_id: node_id_hex(blob_id),
                content_hash: hex::encode(blob.content_hash),
                start_byte: overlap_start,
                end_byte: overlap_end,
            });
            Ok(())
        }
    }
}

fn count_breaks_before<T: GraphFacts>(
    context: &mut PlanContext<'_, T>,
    node_id: NodeId,
    offset: u64,
) -> HostResult<u64> {
    if offset == 0 {
        return Ok(0);
    }
    match context.rope_node(node_id)? {
        RopeNode::Branch(branch) => {
            let left = NodeId::from(branch.left);
            let left_metrics = context.node_metrics(left)?;
            if offset <= left_metrics.byte_length {
                count_breaks_before(context, left, offset)
            } else {
                let right_offset =
                    offset
                        .checked_sub(left_metrics.byte_length)
                        .ok_or_else(|| {
                            HostError::MalformedFact("window branch offset underflow".to_owned())
                        })?;
                let right_breaks =
                    count_breaks_before(context, NodeId::from(branch.right), right_offset)?;
                left_metrics
                    .line_breaks
                    .checked_add(right_breaks)
                    .ok_or_else(|| {
                        HostError::MalformedFact("window line count overflow".to_owned())
                    })
            }
        }
        RopeNode::Leaf(leaf) => {
            let blob = context.blob_bytes(NodeId::from(leaf.blob_id))?;
            let start = usize::try_from(leaf.byte_start)
                .map_err(|_| HostError::InvalidRequest("leaf start exceeds memory".to_owned()))?;
            let absolute_end = leaf.byte_start.checked_add(offset).ok_or_else(|| {
                HostError::MalformedFact("window leaf offset overflow".to_owned())
            })?;
            let end = usize::try_from(absolute_end)
                .map_err(|_| HostError::InvalidRequest("leaf offset exceeds memory".to_owned()))?;
            let bytes = blob.get(start..end).ok_or_else(|| {
                HostError::MalformedFact("line prefix exceeds leaf blob".to_owned())
            })?;
            u64::try_from(bytes.iter().filter(|byte| **byte == b'\n').count())
                .map_err(|_| HostError::MalformedFact("window line count overflow".to_owned()))
        }
    }
}

pub(super) fn window_lines(
    text: &str,
    first_line: u64,
    start_byte: u64,
) -> HostResult<Vec<WindowLine>> {
    let mut lines = Vec::new();
    let mut relative_start = 0usize;
    for (index, segment) in text.split_inclusive('\n').enumerate() {
        let content = segment.strip_suffix('\n').unwrap_or(segment);
        let content = content.strip_suffix('\r').unwrap_or(content);
        let relative_end = relative_start.checked_add(content.len()).ok_or_else(|| {
            HostError::MalformedFact("window line byte length overflow".to_owned())
        })?;
        let line_offset = u64::try_from(index)
            .map_err(|_| HostError::MalformedFact("window line index overflow".to_owned()))?;
        let line_number = first_line
            .checked_add(line_offset)
            .ok_or_else(|| HostError::MalformedFact("window line number overflow".to_owned()))?;
        let relative_start_u64 = u64::try_from(relative_start)
            .map_err(|_| HostError::MalformedFact("window line start overflow".to_owned()))?;
        let relative_end_u64 = u64::try_from(relative_end)
            .map_err(|_| HostError::MalformedFact("window line end overflow".to_owned()))?;
        lines.push(WindowLine {
            line_number,
            start_byte: start_byte.checked_add(relative_start_u64).ok_or_else(|| {
                HostError::MalformedFact("window absolute line start overflow".to_owned())
            })?,
            end_byte: start_byte.checked_add(relative_end_u64).ok_or_else(|| {
                HostError::MalformedFact("window absolute line end overflow".to_owned())
            })?,
            text: content.to_owned(),
        });
        relative_start = relative_start
            .checked_add(segment.len())
            .ok_or_else(|| HostError::MalformedFact("window segment length overflow".to_owned()))?;
    }
    if text.is_empty() || text.ends_with('\n') {
        let line_offset = u64::try_from(lines.len())
            .map_err(|_| HostError::MalformedFact("window line index overflow".to_owned()))?;
        let text_length = u64::try_from(text.len())
            .map_err(|_| HostError::MalformedFact("window text length overflow".to_owned()))?;
        let line_number = first_line
            .checked_add(line_offset)
            .ok_or_else(|| HostError::MalformedFact("window line number overflow".to_owned()))?;
        let end_byte = start_byte.checked_add(text_length).ok_or_else(|| {
            HostError::MalformedFact("window absolute text end overflow".to_owned())
        })?;
        lines.push(WindowLine {
            line_number,
            start_byte: end_byte,
            end_byte,
            text: String::new(),
        });
    }
    Ok(lines)
}
