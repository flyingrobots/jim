use warp_core::NodeId;

use super::fault::{RopeFault, RopeResult};
use super::{GraphFacts, PlanContext, RopeNode};
use crate::records::BranchFact;

enum Sibling {
    Left(NodeId),
    Right(NodeId),
}

// Descend only the taller spine. Rejoining a rebuilt subtree from scratch
// can alternate between (A + B) + C and A + (B + C) indefinitely.
pub(super) fn join<T: GraphFacts>(
    context: &mut PlanContext<'_, T>,
    left: Option<NodeId>,
    right: Option<NodeId>,
) -> RopeResult<Option<NodeId>> {
    let (Some(mut a), Some(mut b)) = (left, right) else {
        return Ok(left.or(right));
    };
    let mut path = Vec::new();
    loop {
        let hl = height(context, a)?;
        let hr = height(context, b)?;
        if hl > RopeFault::checked_add_u32(hr, 1, "right rope height overflow")? {
            let (outer, inner) = children(context, a)?;
            path.push(Sibling::Left(outer));
            a = inner;
        } else if hr > RopeFault::checked_add_u32(hl, 1, "left rope height overflow")? {
            let (inner, outer) = children(context, b)?;
            path.push(Sibling::Right(outer));
            b = inner;
        } else {
            break;
        }
    }
    let mut root = branch(context, a, b)?;
    for sibling in path.into_iter().rev() {
        root = match sibling {
            Sibling::Left(left) => balance(context, left, root)?,
            Sibling::Right(right) => balance(context, root, right)?,
        };
    }
    Ok(Some(root))
}

fn height<T: GraphFacts>(context: &mut PlanContext<'_, T>, id: NodeId) -> RopeResult<u32> {
    context
        .node_metrics(id)
        .map(|m| m.height)
        .map_err(RopeFault::structural_dependency)
}

fn children<T: GraphFacts>(
    context: &mut PlanContext<'_, T>,
    id: NodeId,
) -> RopeResult<(NodeId, NodeId)> {
    let RopeNode::Branch(node) = context
        .rope_node(id)
        .map_err(RopeFault::structural_dependency)?
    else {
        return Err(RopeFault::fact_malformed(
            "unbalanced leaf height".to_owned(),
        ));
    };
    let left = NodeId::from(node.left);
    let right = NodeId::from(node.right);
    let hl = height(context, left)?;
    let hr = height(context, right)?;
    if hl.abs_diff(hr) > 1 || hl.max(hr).checked_add(1) != Some(node.height) {
        return Err(RopeFault::fact_malformed(
            "invalid rope branch height or balance".to_owned(),
        ));
    }
    Ok((left, right))
}

// A join grows a subtree by at most one level. Rotate once when the
// outer child is taller, twice when the inner child is taller.
fn balance<T: GraphFacts>(
    context: &mut PlanContext<'_, T>,
    left: NodeId,
    right: NodeId,
) -> RopeResult<NodeId> {
    let hl = height(context, left)?;
    let hr = height(context, right)?;
    if hl.abs_diff(hr) <= 1 {
        return branch(context, left, right);
    }
    if hl > hr {
        let (outer, inner) = children(context, left)?;
        if height(context, outer)? >= height(context, inner)? {
            let tail = branch(context, inner, right)?;
            return branch(context, outer, tail);
        }
        let (a, b) = children(context, inner)?;
        let head = branch(context, outer, a)?;
        let tail = branch(context, b, right)?;
        return branch(context, head, tail);
    }
    let (inner, outer) = children(context, right)?;
    if height(context, outer)? >= height(context, inner)? {
        let head = branch(context, left, inner)?;
        return branch(context, head, outer);
    }
    let (a, b) = children(context, inner)?;
    let head = branch(context, left, a)?;
    let tail = branch(context, b, outer)?;
    branch(context, head, tail)
}

fn branch<T: GraphFacts>(
    context: &mut PlanContext<'_, T>,
    left_id: NodeId,
    right_id: NodeId,
) -> RopeResult<NodeId> {
    let left_metrics = context
        .node_metrics(left_id)
        .map_err(RopeFault::structural_dependency)?;
    let right_metrics = context
        .node_metrics(right_id)
        .map_err(RopeFault::structural_dependency)?;
    let branch = BranchFact {
        left: left_id.into(),
        right: right_id.into(),
        byte_length: RopeFault::checked_add_u64(
            left_metrics.byte_length,
            right_metrics.byte_length,
            "rope byte length overflow",
        )?,
        utf16_length: RopeFault::checked_add_u64(
            left_metrics.utf16_length,
            right_metrics.utf16_length,
            "rope UTF-16 length overflow",
        )?,
        line_breaks: RopeFault::checked_add_u64(
            left_metrics.line_breaks,
            right_metrics.line_breaks,
            "rope line break count overflow",
        )?,
        height: RopeFault::checked_add_u32(
            left_metrics.height.max(right_metrics.height),
            1,
            "rope height overflow",
        )?,
    };
    context
        .write_content_fact(&branch)
        .map_err(RopeFault::structural_dependency)
}
