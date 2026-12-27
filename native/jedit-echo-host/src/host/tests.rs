use super::*;
use crate::protocol::{HostRequest, HostResponse};
use crate::records::{decode_fact, CheckpointFact, CheckpointReason, NodeIdBytes};

#[test]
fn checkpoint_response_rejects_lengths_outside_the_graphql_int_domain() {
    let error = checkpoint_contract_byte_length((i32::MAX as u64) + 1)
        .expect_err("oversized checkpoint length must fail before response emission");
    assert!(matches!(error, HostError::InvalidRequest(_)));
    assert_eq!(obstruction_code(&error), "invalid-request");
}

#[test]
fn missing_generated_checkpoint_operation_is_typed() {
    let mut test_only_package = installed_package();
    test_only_package
        .mutation_handlers
        .retain(|handler| handler.op_id != OP_DECLARE_CHECKPOINT);
    let error = require_generated_mutation(&test_only_package, OP_DECLARE_CHECKPOINT)
        .expect_err("missing generated operation should be obstructed");
    assert!(matches!(error, HostError::GeneratedOperationUnavailable(_)));
    assert_eq!(obstruction_code(&error), "generated-operation-unavailable");
}

#[test]
fn checkpoint_fact_reconstructs_from_echo_wal_without_a_runtime_lookup_map() {
    let root = tempfile::tempdir().expect("temporary WAL root should exist");
    let (checkpoint_id, buffer_id, head_id) = {
        let mut host = JeditEchoHost::open(root.path()).expect("Echo host should initialize");
        let HostResponse::Opened { buffer, .. } = host.handle(HostRequest::Open {
            request_id: 1,
            buffer_key: "recovery.txt".to_owned(),
            initial_text: "history".to_owned(),
            projection_path: None,
            host_basis: crate::protocol::HostBasis::Missing,
        }) else {
            panic!("buffer should open");
        };
        let HostResponse::CheckpointDeclared { checkpoint_id, .. } =
            host.handle(HostRequest::DeclareCheckpoint {
                request_id: 2,
                buffer_id: buffer.buffer_id.clone(),
                basis_head_id: buffer.head_id.clone(),
                reason: CheckpointReason::ManualSave,
            })
        else {
            panic!("checkpoint should be declared");
        };
        (checkpoint_id, buffer.buffer_id, buffer.head_id)
    };

    let recovered = JeditEchoHost::open(root.path()).expect("Echo WAL should recover");
    let checkpoint_node_id = parse_node_id(&checkpoint_id).expect("opaque checkpoint id");
    let attachment = recovered
        .store()
        .expect("recovered graph store")
        .node_attachment(&checkpoint_node_id)
        .expect("checkpoint fact should survive restart");
    let checkpoint: CheckpointFact =
        decode_fact(attachment).expect("checkpoint fact should decode");
    assert_eq!(
        checkpoint,
        CheckpointFact {
            worldline_id: NodeIdBytes::from(parse_node_id(&buffer_id).expect("opaque buffer id"),),
            head_id: NodeIdBytes::from(parse_node_id(&head_id).expect("opaque head id")),
            reason: CheckpointReason::ManualSave,
        }
    );
}

#[test]
fn stale_retry_preserves_graph_including_detached_rope_facts() {
    let wal = tempfile::tempdir().unwrap();
    let mut host = JeditEchoHost::open(wal.path()).unwrap();
    let HostResponse::Opened { buffer, .. } = host.handle(HostRequest::Open {
        request_id: 1,
        buffer_key: "a".into(),
        initial_text: "abcd".into(),
        projection_path: None,
        host_basis: HostBasis::Missing,
    }) else {
        panic!("open")
    };
    let edit = |request_id| HostRequest::Replace {
        request_id,
        buffer_id: buffer.buffer_id.clone(),
        basis_head_id: buffer.head_id.clone(),
        start_byte: 0,
        end_byte: 4,
        insert_text: "efgh".into(),
    };
    // Echo’s reachable root excludes detached buffer facts. Hash the entire
    // graph only in this test, keeping production window reads bounded.
    let digest = |host: &JeditEchoHost| host.store().unwrap().canonical_state_hash();
    let before = digest(&host);
    assert!(matches!(host.handle(edit(2)), HostResponse::Applied { .. }));
    let changed = digest(&host);
    assert_ne!(
        before, changed,
        "digest must detect a same-length replacement"
    );
    assert!(
        matches!(host.handle(edit(3)),HostResponse::Obstructed{code,..} if code==STALE_BASIS_CODE)
    );
    assert_eq!(digest(&host), changed);
}

#[test]
fn bounded_text_and_graph_survive_restart() {
    let wal = tempfile::tempdir().unwrap();
    let mut host = JeditEchoHost::open(wal.path()).unwrap();
    let mut reference = String::from("a🙂b");
    let HostResponse::Opened { buffer, .. } = host.handle(HostRequest::Open {
        request_id: 1,
        buffer_key: "recovery".into(),
        initial_text: reference.clone(),
        projection_path: None,
        host_basis: HostBasis::Missing,
    }) else {
        panic!("open")
    };
    let range = 1..5;
    let replacement = "éé";
    reference.replace_range(range.clone(), replacement);
    let digest = |host: &JeditEchoHost| host.store().unwrap().canonical_state_hash();
    let before = digest(&host);
    let HostResponse::Applied { buffer, .. } = host.handle(HostRequest::Replace {
        request_id: 2,
        buffer_id: buffer.buffer_id,
        basis_head_id: buffer.head_id,
        start_byte: range.start as u64,
        end_byte: range.end as u64,
        insert_text: replacement.into(),
    }) else {
        panic!("replace")
    };
    let observe = |host: &mut JeditEchoHost| {
        let HostResponse::Observed { window, .. } = host.handle(HostRequest::Observe {
            request_id: 3,
            buffer_id: buffer.buffer_id.clone(),
            basis_head_id: buffer.head_id.clone(),
            start_byte: range.start as u64,
            end_byte: range.end as u64,
            max_bytes: range.len() as u64,
        }) else {
            panic!("observe edited window")
        };
        assert_eq!(window.basis_head_id, buffer.head_id);
        window.text
    };
    let edited = digest(&host);
    assert_ne!(before, edited);
    let bytes = observe(&mut host);
    assert_eq!(bytes, reference[range.clone()]);
    drop(host);

    let mut recovered = JeditEchoHost::open(wal.path()).unwrap();
    assert_eq!(digest(&recovered), edited);
    assert_eq!(observe(&mut recovered), bytes);
}
