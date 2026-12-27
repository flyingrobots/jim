//! A fresh declaration may only install the checkpoint and its basis fact.
use super::*;
use warp_core::{
    edict_effects::{EffectEvaluationFrame, EffectMutation},
    AttachmentKey, NodeKey, WarpOp,
};

pub(super) type Observation = (Vec<u8>, Option<(Hash, Hash)>);

pub(super) fn fact(fixture: &Case) -> AtomPayload {
    AtomPayload {
        type_id: make_type_id("jedit.text.v2.CheckpointFact"),
        bytes: encode(&map(vec![
            ("bufferId", b(fixture.buffer().0)),
            ("basisHeadId", b(node(fixture, "Head"))),
        ]))
        .unwrap()
        .into(),
    }
}

pub(super) fn inspect(
    proof: &Proof,
    fixture: &Case,
    package: &[u8],
    input: &[u8],
    frame: EffectEvaluationFrame<'_>,
    bytes: Vec<u8>,
) -> Observation {
    if package != CHECKPOINT {
        return (bytes, None);
    }
    let output = decode(&bytes).unwrap();
    let V::Bytes(id) = field(&output, "checkpointId") else {
        panic!("missing checkpoint ID")
    };
    let key = NodeKey {
        warp_id: fixture.warp(),
        local_id: NodeId(id.clone().try_into().unwrap()),
    };
    let ty = make_type_id("jedit.text.v2.Checkpoint");
    let atom = fact(fixture);
    // Even a redundant text ensure could disappear during derivation.
    assert!(
        matches!(frame.buffered_mutations(),
            [EffectMutation::EnsureNode {node, ty: kind, atom: payload}]
            if *node == key && *kind == ty && payload == &atom
        ),
        "expected only the checkpoint ensure"
    );
    let d = &proof.declared;
    let admitted = proof
        .host
        .admit_echo_operation_invocation(
            &EchoOperationInvocationAdmissionPolicy::new(d.authority, GRANT, d.budget),
            &proof.invocation(input),
        )
        .unwrap();
    let completed = frame
        .into_effect_evaluation(d.budget.read_bytes().try_into().unwrap())
        .unwrap();
    let derived = proof
        .host
        .derive_echo_operation_effects(&admitted, completed)
        .unwrap();
    let patch = derived.patch();
    assert_patch(patch.ops(), key, ty, atom);
    (
        bytes,
        Some((
            admitted.invocation().identity().unwrap().as_hash(),
            patch.digest(),
        )),
    )
}

fn assert_patch(ops: &[WarpOp], target: NodeKey, ty: TypeId, atom: AtomPayload) {
    let ([WarpOp::UpsertNode { node, record }, WarpOp::SetAttachment { key, value }]
    | [WarpOp::SetAttachment { key, value }, WarpOp::UpsertNode { node, record }]) = ops
    else {
        panic!("expected only checkpoint node and fact, got {ops:?}")
    };
    assert_eq!(*node, target);
    assert_eq!(record.ty, ty);
    assert_eq!(*key, AttachmentKey::node_alpha(target));
    assert_eq!(*value, Some(AttachmentValue::Atom(atom)));
}
