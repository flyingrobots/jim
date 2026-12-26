//! Isolated observation of Jim's pinned native host. No production routes.
use super::*;
use warp_core::{
    CausalReceiptHistoryDirection, CausalReceiptHistoryPage, CausalReceiptHistoryRequest,
};

fn opened(host: &mut JeditEchoHost, key: &str, request_id: u64) -> BufferResponse {
    let response = host.handle(HostRequest::Open {
        request_id,
        buffer_key: key.to_owned(),
        initial_text: "hello".to_owned(),
        projection_path: None,
        host_basis: HostBasis::Missing,
    });
    let HostResponse::Opened { buffer, .. } = response else {
        panic!("{response:?}")
    };
    println!(
        "opened {key} buffer={} head={}",
        buffer.buffer_id, buffer.head_id
    );
    buffer
}

fn append(
    host: &mut JeditEchoHost,
    buffer: &BufferResponse,
    request_id: u64,
) -> (BufferResponse, String, String) {
    let response = host.handle(HostRequest::Replace {
        request_id,
        buffer_id: buffer.buffer_id.clone(),
        basis_head_id: buffer.head_id.clone(),
        start_byte: 5,
        end_byte: 5,
        insert_text: " world".to_owned(),
    });
    let HostResponse::Applied {
        buffer,
        receipt_id,
        admitted_tick_id,
        ..
    } = response
    else {
        panic!("{response:?}")
    };
    println!(
        "edited {} head={} receipt={} coordinate={}",
        buffer.buffer_key, buffer.head_id, receipt_id, admitted_tick_id
    );
    (buffer, receipt_id, admitted_tick_id)
}

fn request(host: &JeditEchoHost) -> CausalReceiptHistoryRequest {
    CausalReceiptHistoryRequest {
        worldline_id: host.worldline_id,
        basis_frontier_tick: host
            .host
            .runtime()
            .worldlines()
            .get(&host.worldline_id)
            .expect("worldline")
            .frontier_tick(),
        direction: CausalReceiptHistoryDirection::NewestFirst,
        page_size: 8,
        cursor: None,
    }
}

fn read(host: &mut JeditEchoHost, r: CausalReceiptHistoryRequest) -> CausalReceiptHistoryPage {
    println!("request {r:?}");
    let page = host
        .host
        .app()
        .causal_receipt_history(r)
        .expect("native history");
    println!(
        "coverage {:?} inspected {:?} more={}",
        page.completeness,
        page.inspected,
        page.next_cursor.is_some()
    );
    for row in &page.entries {
        let rf = row.receipt_ref;
        let op = row
            .contract
            .as_ref()
            .and_then(InstalledInvocationEvidence::legacy_contract)
            .map(|e| e.op_id);
        println!(
            "tick={} op={op:?} entry={} submission={} inverse={}",
            rf.worldline_tick_after.as_u64(),
            hex::encode(rf.identity_digest()),
            hex::encode(row.submission_id),
            row.inverse_derivation.is_some()
        );
    }
    page
}

#[test]
fn native_history_probe() {
    let wal = tempfile::tempdir().expect("private WAL");
    let mut host = JeditEchoHost::open(wal.path()).expect("open host");
    let a = opened(&mut host, "a.txt", 1);
    let b = opened(&mut host, "b.txt", 2);
    let (edited, receipt, coordinate) = append(&mut host, &a, 3);
    let pinned = request(&host);
    let other = append(&mut host, &b, 4);
    let check = host.handle(HostRequest::DeclareCheckpoint {
        request_id: 5,
        buffer_id: edited.buffer_id.clone(),
        basis_head_id: edited.head_id.clone(),
        reason: CheckpointReason::ManualSave,
    });
    assert!(
        matches!(check, HostResponse::CheckpointDeclared { .. }),
        "{check:?}"
    );
    let before = request(&host);
    let refused = host.handle(HostRequest::Replace {
        request_id: 6,
        buffer_id: edited.buffer_id.clone(),
        basis_head_id: edited.head_id.clone(),
        start_byte: 500,
        end_byte: 500,
        insert_text: "!".to_owned(),
    });
    println!("refusal {refused:?}");
    assert!(matches!(refused, HostResponse::Obstructed { .. }));
    assert_eq!(before, request(&host));
    let page = read(&mut host, before.clone());
    let prior = read(&mut host, pinned.clone());
    assert_eq!(before, request(&host));
    drop(host);
    let mut recovered = JeditEchoHost::open(wal.path()).expect("reopen WAL");
    let again = read(&mut recovered, before.clone());
    assert_eq!(page, again);
    assert_eq!(prior, read(&mut recovered, pinned));
    assert_eq!(again.entries.len(), 5);
    assert_eq!(prior.entries, again.entries[2..]);
    verify_edit(&mut recovered, &again.entries[2], &a, &receipt, &coordinate);
    verify_edit(&mut recovered, &again.entries[1], &b, &other.1, &other.2);
    verify_checkpoint(&recovered, &again.entries[0], &edited);
    verify_continuation(&mut recovered, &again);
    assert_eq!(before, request(&recovered));
}

fn retained<'a>(
    host: &'a JeditEchoHost,
    row: &warp_core::CausalReceiptHistoryEntry,
    expected: u32,
) -> &'a [u8] {
    assert_eq!(row.submission_id, row.receipt_ref.submission_id);
    let contract = row
        .contract
        .as_ref()
        .and_then(InstalledInvocationEvidence::legacy_contract)
        .expect("installed evidence");
    assert_eq!(contract.op_id, expected);
    let envelope = host
        .host
        .runtime()
        .witnessed_submission_envelope(&row.submission_id)
        .expect("retained envelope");
    let warp_core::IngressPayload::LocalIntent { intent_bytes, .. } = envelope.payload();
    let (op, vars) = echo_wasm_abi::unpack_intent_v1(intent_bytes).expect("typed intent");
    assert_eq!(op, expected);
    vars
}

fn verify_edit(
    host: &mut JeditEchoHost,
    row: &warp_core::CausalReceiptHistoryEntry,
    original: &BufferResponse,
    receipt: &str,
    coordinate: &str,
) {
    let IntentOutcome::Applied { receipt: r, .. } =
        host.host.app().observe_intent_outcome(&row.submission_id)
    else {
        panic!("expected admitted edit")
    };
    assert_eq!(tick_id(&r), coordinate);
    assert_eq!(hex::encode(r.tick_receipt_digest), receipt);
    assert_eq!(r.causal_receipt_ref, row.receipt_ref);
    let vars: ReplaceRangeAsTickVars =
        echo_wasm_abi::codec::decode_from_bytes(retained(host, row, OP_REPLACE_RANGE_AS_TICK))
            .expect("replace input");
    let input = vars.input;
    assert_eq!(
        input.bufferId, original.buffer_id,
        "wrong buffer for retained edit"
    );
    assert_eq!(input.basisHeadId, original.head_id);
    assert_eq!((input.startByte, input.endByte), (5, 5));
    assert_eq!(input.insertText, " world");
    println!(
        "matched {} tick={} buffer={} basis={} range=5..5 inserted={:?}",
        original.buffer_key,
        r.worldline_tick_after.as_u64(),
        input.bufferId,
        input.basisHeadId,
        input.insertText
    );
}

fn verify_checkpoint(
    host: &JeditEchoHost,
    row: &warp_core::CausalReceiptHistoryEntry,
    edited: &BufferResponse,
) {
    let vars: DeclareCheckpointVars =
        echo_wasm_abi::codec::decode_from_bytes(retained(host, row, OP_DECLARE_CHECKPOINT))
            .expect("checkpoint input");
    assert_eq!(vars.input.bufferId, edited.buffer_id);
    assert_eq!(vars.input.basisHeadId, edited.head_id);
    println!(
        "matched checkpoint buffer={} basis={}",
        vars.input.bufferId, vars.input.basisHeadId
    );
}

fn verify_continuation(host: &mut JeditEchoHost, full: &CausalReceiptHistoryPage) {
    let mut req = request(host);
    req.page_size = 2;
    let mut seen = Vec::new();
    for _ in 0..3 {
        let page = read(host, req.clone());
        seen.extend(page.entries);
        req.cursor = page.next_cursor;
        if req.cursor.is_none() {
            break;
        }
    }
    assert_eq!(seen, full.entries);
    assert!(req.cursor.is_none());
}

fn queue(host: &mut JeditEchoHost, buffer: &BufferResponse, text: &str) {
    let bytes = pack_replace_range_as_tick_intent(&ReplaceRangeAsTickVars {
        input: ReplaceRangeAsTickInput {
            bufferId: buffer.buffer_id.clone(),
            basisHeadId: buffer.head_id.clone(),
            startByte: 5,
            endByte: 5,
            insertText: text.to_owned(),
        },
    })
    .expect("pack replace");
    let envelope = IngressEnvelope::local_intent(
        IngressTarget::DefaultWriter {
            worldline_id: host.worldline_id,
        },
        make_intent_kind(EINT_INTENT_KIND),
        bytes,
    );
    let submission = host
        .host
        .app()
        .submit_intent_with_runtime_wal_ack(envelope)
        .expect("submit");
    host.host
        .admit_installed_contract_submission(submission.submission_id)
        .expect("admit");
}

#[test]
fn same_tick_history_probe() {
    let wal = tempfile::tempdir().expect("WAL");
    let mut host = JeditEchoHost::open(wal.path()).expect("host");
    let a = opened(&mut host, "first.txt", 1);

    queue(&mut host, &a, " A");
    queue(&mut host, &a, " B");
    host.host
        .run_until_idle(MAX_SCHEDULER_PASSES)
        .expect("drain");
    let req = request(&host);
    let page = read(&mut host, req.clone());
    let mut one = req.clone();
    one.page_size = 1;
    let first = read(&mut host, one.clone());
    one.cursor = Some(first.next_cursor.expect("continuation"));
    let second = read(&mut host, one);
    let left = first.entries[0].receipt_ref;
    let right = second.entries[0].receipt_ref;
    assert_eq!(left.worldline_tick_after, right.worldline_tick_after);
    assert_ne!(left.submission_id, right.submission_id);
    assert_ne!(left.identity_digest(), right.identity_digest());
    assert_eq!(
        page.entries[..2],
        [first.entries[0].clone(), second.entries[0].clone()]
    );
    drop(host);
    let mut recovered = JeditEchoHost::open(wal.path()).expect("reopen");
    assert_eq!(page, read(&mut recovered, req));
    let mut decisions = Vec::new();
    for row in &page.entries[..2] {
        let input: ReplaceRangeAsTickVars = echo_wasm_abi::codec::decode_from_bytes(retained(
            &recovered,
            row,
            OP_REPLACE_RANGE_AS_TICK,
        ))
        .expect("replace");
        assert_eq!(input.input.bufferId, a.buffer_id);
        let (kind, receipt) = match recovered
            .host
            .app()
            .observe_intent_outcome(&row.submission_id)
        {
            IntentOutcome::Applied { receipt, .. } => ("applied", receipt),
            IntentOutcome::Rejected { receipt, .. } => ("rejected", receipt),
            _ => panic!("expected a retained decision"),
        };
        assert_eq!(receipt.causal_receipt_ref, row.receipt_ref);
        println!(
            "recovered tick={} entry={} decision={kind} requested={:?}",
            receipt.worldline_tick_after.as_u64(),
            hex::encode(row.receipt_ref.identity_digest()),
            input.input.insertText
        );
        decisions.push(kind);
    }
    decisions.sort_unstable();
    assert_eq!(decisions, ["applied", "rejected"]);
}

/// A run of unrelated edits can exhaust an interaction without showing a row.
/// The original cursor must still lead to the selected buffer's older edit.
#[test]
fn resume_after_unrelated_edits_keeps_the_original_frontier() {
    use warp_core::CausalReceiptHistoryObstruction::CursorScopeMismatch;
    const PAGE_CALLS: u64 = 4;
    const FIRST_OTHER_REQUEST: u64 = 4;
    const ADVANCE_REQUEST: u64 = FIRST_OTHER_REQUEST + PAGE_CALLS + 1;
    let wal = tempfile::tempdir().expect("private WAL");
    let mut host = JeditEchoHost::open(wal.path()).expect("open host");
    let selected = opened(&mut host, "selected.txt", 1);
    let mut other = opened(&mut host, "other.txt", 2);
    let (_, receipt, coordinate) = append(&mut host, &selected, 3);
    for id in FIRST_OTHER_REQUEST..ADVANCE_REQUEST {
        other = append(&mut host, &other, id).0;
    }
    let mut pinned = request(&host);
    pinned.page_size = 1;
    for _ in 0..PAGE_CALLS {
        read_other(&mut host, &mut pinned, &other);
    }

    // Advancing another buffer changes the worldline frontier, not our view.
    append(&mut host, &other, ADVANCE_REQUEST);
    let current = request(&host);
    let mut shifted = pinned.clone();
    shifted.basis_frontier_tick = current.basis_frontier_tick;
    let mut reversed = pinned.clone();
    reversed.direction = CausalReceiptHistoryDirection::OldestFirst;
    for invalid in [shifted, reversed] {
        assert!(matches!(
            host.host.app().causal_receipt_history(invalid),
            Err(CursorScopeMismatch)
        ));
    }
    read_other(&mut host, &mut pinned, &other);
    let resumed = read(&mut host, pinned);
    let [entry] = resumed.entries.as_slice() else {
        panic!("expected the selected buffer's edit")
    };
    verify_edit(&mut host, entry, &selected, &receipt, &coordinate);
    assert_eq!(current, request(&host));
}

fn read_other(
    host: &mut JeditEchoHost,
    pinned: &mut CausalReceiptHistoryRequest,
    other: &BufferResponse,
) {
    let page = read(host, pinned.clone());
    let [entry] = page.entries.as_slice() else {
        panic!("expected one unrelated edit")
    };
    let vars: ReplaceRangeAsTickVars =
        echo_wasm_abi::codec::decode_from_bytes(retained(host, entry, OP_REPLACE_RANGE_AS_TICK))
            .expect("replace input");
    assert_eq!(vars.input.bufferId, other.buffer_id);
    pinned.cursor = Some(page.next_cursor.expect("older history remains"));
}
