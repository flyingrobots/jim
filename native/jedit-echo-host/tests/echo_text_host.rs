use jedit_echo_host::host::JeditEchoHost;
use jedit_echo_host::protocol::{HostBasis, HostRequest, HostResponse};
use jedit_echo_host::records::CheckpointReason;
use sha2::{Digest, Sha256};

/// The basis of a file whose bytes are exactly `text`.
fn file_basis_of(text: &str) -> HostBasis {
    HostBasis::File {
        sha256: hex::encode(Sha256::digest(text.as_bytes())),
        byte_length: text.len() as u64,
    }
}

/// Opens witness.txt as a file whose bytes are exactly `initial_text`.
fn open_request(request_id: u64, initial_text: &str) -> HostRequest {
    HostRequest::Open {
        request_id,
        buffer_key: "witness.txt".to_owned(),
        initial_text: initial_text.to_owned(),
        projection_path: Some("/tmp/witness.txt".to_owned()),
        host_basis: file_basis_of(initial_text),
    }
}

fn checkpoint_request(request_id: u64, buffer_id: String, basis_head_id: String) -> HostRequest {
    HostRequest::DeclareCheckpoint {
        request_id,
        buffer_id,
        basis_head_id,
        reason: CheckpointReason::ManualSave,
    }
}

#[test]
fn generated_checkpoint_declaration_ticks_without_mutating_text_and_recovers() {
    let root = tempfile::tempdir().expect("temporary WAL root should exist");
    let (buffer_id, head_id, checkpoint_id) = {
        let mut host = JeditEchoHost::open(root.path()).expect("Echo host should initialize");
        let HostResponse::Opened { buffer, .. } = host.handle(open_request(1, "hello")) else {
            panic!("buffer should open");
        };
        let HostResponse::Applied { buffer: edited, .. } = host.handle(HostRequest::Replace {
            request_id: 2,
            buffer_id: buffer.buffer_id,
            basis_head_id: buffer.head_id.clone(),
            start_byte: 5,
            end_byte: 5,
            insert_text: " world".to_owned(),
        }) else {
            panic!("replaceRangeAsTick should apply");
        };
        let canonical_head_id = edited.head_id.clone();
        let canonical_root_node_id = edited.root_node_id.clone();
        let canonical_byte_length = edited.byte_length;
        let canonical_line_count = edited.line_count;
        let canonical_buffer_version = edited.buffer_version;
        let HostResponse::CheckpointDeclared {
            buffer: unchanged,
            checkpoint_id,
            basis_head_id,
            basis_byte_length,
            reason,
            receipt_id,
            admitted_tick_id,
            ..
        } = host.handle(checkpoint_request(
            3,
            edited.buffer_id.clone(),
            canonical_head_id.clone(),
        ))
        else {
            panic!("declareCheckpoint should be admitted by Echo");
        };
        assert!(!checkpoint_id.is_empty());
        assert!(!receipt_id.is_empty());
        assert!(!admitted_tick_id.is_empty());
        assert_eq!(basis_head_id, canonical_head_id);
        assert_eq!(basis_byte_length, canonical_byte_length);
        assert_eq!(reason, CheckpointReason::ManualSave);
        assert_eq!(unchanged.head_id, canonical_head_id);
        assert_eq!(unchanged.root_node_id, canonical_root_node_id);
        assert_eq!(unchanged.byte_length, canonical_byte_length);
        assert_eq!(unchanged.line_count, canonical_line_count);
        assert_eq!(unchanged.buffer_version, canonical_buffer_version);

        let HostResponse::Observed {
            window,
            resolved_worldline_tick,
            ..
        } = host.handle(HostRequest::Observe {
            request_id: 4,
            buffer_id: unchanged.buffer_id.clone(),
            basis_head_id: unchanged.head_id.clone(),
            start_byte: 0,
            end_byte: unchanged.byte_length,
            max_bytes: unchanged.byte_length,
        })
        else {
            panic!("checkpoint basis should remain observable");
        };
        assert_eq!(window.text, "hello world");
        assert_eq!(resolved_worldline_tick, 3);
        (unchanged.buffer_id, unchanged.head_id, checkpoint_id)
    };

    let mut recovered = JeditEchoHost::open(root.path()).expect("Echo WAL should recover");
    let HostResponse::CheckpointDeclared {
        checkpoint_id: recovered_checkpoint_id,
        basis_head_id: recovered_basis_head_id,
        receipt_id,
        admitted_tick_id,
        ..
    } = recovered.handle(checkpoint_request(5, buffer_id, head_id.clone()))
    else {
        panic!("recovered Echo history should support checkpoint declaration");
    };
    assert_eq!(recovered_checkpoint_id, checkpoint_id);
    assert_eq!(recovered_basis_head_id, head_id);
    assert!(!receipt_id.is_empty());
    assert!(!admitted_tick_id.is_empty());
}

#[test]
fn checkpoint_declaration_rejects_missing_or_foreign_basis_before_echo_admission() {
    let root = tempfile::tempdir().expect("temporary WAL root should exist");
    let mut host = JeditEchoHost::open(root.path()).expect("Echo host should initialize");
    let HostResponse::Opened { buffer: first, .. } = host.handle(HostRequest::Open {
        request_id: 1,
        buffer_key: "first.txt".to_owned(),
        initial_text: "first".to_owned(),
        projection_path: None,
        host_basis: file_basis_of("first"),
    }) else {
        panic!("first buffer should open");
    };
    let HostResponse::Opened { buffer: second, .. } = host.handle(HostRequest::Open {
        request_id: 2,
        buffer_key: "second.txt".to_owned(),
        initial_text: "second".to_owned(),
        projection_path: None,
        host_basis: file_basis_of("second"),
    }) else {
        panic!("second buffer should open");
    };

    let HostResponse::Obstructed { code, .. } = host.handle(checkpoint_request(
        3,
        first.buffer_id.clone(),
        "00".repeat(32),
    )) else {
        panic!("missing checkpoint basis should be obstructed");
    };
    assert_eq!(code, "missing-fact");

    let HostResponse::Obstructed { code, .. } = host.handle(checkpoint_request(
        4,
        first.buffer_id.clone(),
        second.head_id,
    )) else {
        panic!("foreign checkpoint basis should be obstructed");
    };
    assert_eq!(code, "invalid-request");

    let HostResponse::Observed {
        resolved_worldline_tick,
        ..
    } = host.handle(HostRequest::Observe {
        request_id: 5,
        buffer_id: first.buffer_id,
        basis_head_id: first.head_id,
        start_byte: 0,
        end_byte: first.byte_length,
        max_bytes: first.byte_length,
    })
    else {
        panic!("first buffer should remain observable");
    };
    assert_eq!(resolved_worldline_tick, 2);
}

#[test]
fn generated_operations_tick_in_echo_and_recover_from_the_runtime_wal() {
    let root = tempfile::tempdir().expect("temporary WAL root should exist");
    let (buffer_id, initial_head_id) = {
        let mut host = JeditEchoHost::open(root.path()).expect("Echo host should initialize");
        let HostResponse::Opened { buffer, .. } = host.handle(open_request(1, "hello")) else {
            panic!("createBufferWorldline should open the buffer");
        };
        let buffer_id = buffer.buffer_id.clone();
        let initial_head_id = buffer.head_id.clone();
        let HostResponse::Applied {
            buffer: edited,
            receipt_id,
            admitted_tick_id,
            ..
        } = host.handle(HostRequest::Replace {
            request_id: 2,
            buffer_id: buffer_id.clone(),
            basis_head_id: initial_head_id.clone(),
            start_byte: 5,
            end_byte: 5,
            insert_text: " world".to_owned(),
        })
        else {
            panic!("replaceRangeAsTick should apply");
        };
        assert_ne!(edited.head_id, initial_head_id);
        assert_eq!(edited.byte_length, 11);
        assert!(!receipt_id.is_empty());
        assert!(!admitted_tick_id.is_empty());
        (buffer_id, initial_head_id)
    };

    // The file still holds the imported "hello", so the recovered buffer,
    // with its edit, is reused; its anchor still names the imported head.
    let mut recovered = JeditEchoHost::open(root.path()).expect("Echo WAL should recover");
    let HostResponse::Opened {
        buffer,
        import_anchor,
        receipt_id,
        ..
    } = recovered.handle(open_request(3, "hello"))
    else {
        panic!("recovered buffer should open");
    };
    assert_eq!(buffer.buffer_id, buffer_id);
    assert_ne!(buffer.head_id, initial_head_id);
    assert_eq!(import_anchor.head_id, initial_head_id);
    assert_eq!(receipt_id, None);

    let HostResponse::Observed {
        window,
        reading_id,
        resolved_worldline_tick,
        commit_hash,
        ..
    } = recovered.handle(HostRequest::Observe {
        request_id: 4,
        buffer_id: buffer_id.clone(),
        basis_head_id: buffer.head_id.clone(),
        start_byte: 0,
        end_byte: 11,
        max_bytes: 64,
    })
    else {
        panic!("textWindow should observe the recovered head");
    };
    assert_eq!(window.text, "hello world");
    assert!(!reading_id.is_empty());
    assert_eq!(resolved_worldline_tick, 2);
    assert!(!commit_hash.is_empty());

    let HostResponse::Applied {
        buffer: recovered_edit,
        receipt_id,
        ..
    } = recovered.handle(HostRequest::Replace {
        request_id: 5,
        buffer_id,
        basis_head_id: buffer.head_id.clone(),
        start_byte: 11,
        end_byte: 11,
        insert_text: "!".to_owned(),
    })
    else {
        panic!("recovered Echo host should continue admitting generated edits");
    };
    assert_ne!(recovered_edit.head_id, buffer.head_id);
    assert_eq!(recovered_edit.byte_length, 12);
    assert!(!receipt_id.is_empty());
}

#[test]
fn bounded_window_stops_before_a_split_utf8_code_point() {
    let root = tempfile::tempdir().expect("temporary WAL root should exist");
    let mut host = JeditEchoHost::open(root.path()).expect("Echo host should initialize");
    let HostResponse::Opened { buffer, .. } = host.handle(open_request(1, "ab🙂cd")) else {
        panic!("createBufferWorldline should open the buffer");
    };

    let HostResponse::Observed { window, .. } = host.handle(HostRequest::Observe {
        request_id: 2,
        buffer_id: buffer.buffer_id,
        basis_head_id: buffer.head_id,
        start_byte: 0,
        end_byte: 4,
        max_bytes: 4,
    }) else {
        panic!("bounded textWindow should return the complete UTF-8 prefix");
    };

    assert_eq!(window.start_byte, 0);
    assert_eq!(window.end_byte, 2);
    assert_eq!(window.text, "ab");
    assert!(window
        .support
        .iter()
        .all(|support| support.end_byte <= window.end_byte));
}

#[test]
fn narrow_replace_preserves_untouched_leaf_identity() {
    let root = tempfile::tempdir().expect("temporary WAL root should exist");
    let initial = format!(
        "{}{}{}",
        "a".repeat(4096),
        "b".repeat(4096),
        "c".repeat(4096)
    );
    let mut host = JeditEchoHost::open(root.path()).expect("Echo host should initialize");
    let HostResponse::Opened { buffer, .. } = host.handle(open_request(1, &initial)) else {
        panic!("buffer should open");
    };
    let HostResponse::Observed { window: before, .. } = host.handle(HostRequest::Observe {
        request_id: 2,
        buffer_id: buffer.buffer_id.clone(),
        basis_head_id: buffer.head_id.clone(),
        start_byte: 0,
        end_byte: initial.len() as u64,
        max_bytes: initial.len() as u64,
    }) else {
        panic!("initial rope should be observable");
    };
    let first_leaf = before
        .support
        .first()
        .expect("first leaf support")
        .leaf_id
        .clone();
    let last_leaf = before
        .support
        .last()
        .expect("last leaf support")
        .leaf_id
        .clone();

    let HostResponse::Applied { buffer: edited, .. } = host.handle(HostRequest::Replace {
        request_id: 3,
        buffer_id: buffer.buffer_id.clone(),
        basis_head_id: buffer.head_id.clone(),
        start_byte: 6144,
        end_byte: 6145,
        insert_text: "x".to_owned(),
    }) else {
        panic!("narrow replacement should apply");
    };
    let HostResponse::Observed { window: after, .. } = host.handle(HostRequest::Observe {
        request_id: 4,
        buffer_id: buffer.buffer_id,
        basis_head_id: edited.head_id,
        start_byte: 0,
        end_byte: initial.len() as u64,
        max_bytes: initial.len() as u64,
    }) else {
        panic!("edited rope should be observable");
    };
    assert_eq!(
        after.support.first().expect("first leaf support").leaf_id,
        first_leaf
    );
    assert_eq!(
        after.support.last().expect("last leaf support").leaf_id,
        last_leaf
    );
}

#[test]
fn empty_replace_is_obstructed_without_advancing_the_causal_head() {
    let root = tempfile::tempdir().expect("temporary WAL root should exist");
    let mut host = JeditEchoHost::open(root.path()).expect("Echo host should initialize");
    let HostResponse::Opened { buffer, .. } = host.handle(open_request(1, "hello")) else {
        panic!("buffer should open");
    };

    let HostResponse::Obstructed { message, .. } = host.handle(HostRequest::Replace {
        request_id: 2,
        buffer_id: buffer.buffer_id.clone(),
        basis_head_id: buffer.head_id.clone(),
        start_byte: 2,
        end_byte: 2,
        insert_text: String::new(),
    }) else {
        panic!("empty replacement should not mint a causal text transition");
    };
    assert!(message.contains("no-op"));

    let HostResponse::Opened {
        buffer: unchanged, ..
    } = host.handle(open_request(3, "hello"))
    else {
        panic!("existing buffer should reopen");
    };
    assert_eq!(unchanged.head_id, buffer.head_id);
}

#[test]
fn text_equivalent_replace_is_obstructed_without_advancing_the_causal_head() {
    let root = tempfile::tempdir().expect("temporary WAL root should exist");
    let mut host = JeditEchoHost::open(root.path()).expect("Echo host should initialize");
    let HostResponse::Opened { buffer, .. } = host.handle(open_request(1, "hello")) else {
        panic!("buffer should open");
    };

    let HostResponse::Obstructed { message, .. } = host.handle(HostRequest::Replace {
        request_id: 2,
        buffer_id: buffer.buffer_id.clone(),
        basis_head_id: buffer.head_id.clone(),
        start_byte: 1,
        end_byte: 4,
        insert_text: "ell".to_owned(),
    }) else {
        panic!("text-equivalent replacement should not mint a causal text transition");
    };
    assert!(message.contains("no-op"));

    let HostResponse::Opened {
        buffer: unchanged, ..
    } = host.handle(open_request(3, "hello"))
    else {
        panic!("existing buffer should reopen");
    };
    assert_eq!(unchanged.head_id, buffer.head_id);
}

#[path = "echo_text_host/observed_basis.rs"]
mod observed_basis;

/// Typing near the start of a seven-leaf buffer used to recurse between
/// opposite join directions until the native host aborted.
#[test]
fn consecutive_inserts_preserve_the_whole_multi_leaf_buffer() {
    let wal = tempfile::tempdir().expect("temporary WAL");
    let mut host = JeditEchoHost::open(wal.path()).expect("open host");
    let mut text = "0123456789abcdef\n".repeat(1656);
    let HostResponse::Opened { mut buffer, .. } = host.handle(open_request(1, &text)) else {
        panic!("open multi-leaf buffer");
    };
    let mut cursor = 316;
    let mut request_id = 1;
    for ch in "somee keys in INSERT mode, more text!🦀".chars() {
        request_id += 1;
        let offset = u64::try_from(cursor).expect("fixture offset");
        let response = host.handle(HostRequest::Replace {
            request_id,
            buffer_id: buffer.buffer_id,
            basis_head_id: buffer.head_id,
            start_byte: offset,
            end_byte: offset,
            insert_text: ch.to_string(),
        });
        let HostResponse::Applied { buffer: next, .. } = response else {
            panic!("insert at {offset} failed: {response:?}");
        };
        text.insert(cursor, ch);
        cursor += ch.len_utf8();
        buffer = next;
    }
    let expected_length = u64::try_from(text.len()).expect("expected byte length");
    assert_eq!(buffer.byte_length, expected_length);
    // Short lines generate enough line metadata to exceed a single read budget.
    let mut observed = String::new();
    for chunk in text.as_bytes().chunks(1024) {
        request_id += 1;
        let start_byte = u64::try_from(observed.len()).expect("window start");
        let length = u64::try_from(chunk.len()).expect("window length");
        let response = host.handle(HostRequest::Observe {
            request_id,
            buffer_id: buffer.buffer_id.clone(),
            basis_head_id: buffer.head_id.clone(),
            start_byte,
            end_byte: start_byte + length,
            max_bytes: 4096,
        });
        let HostResponse::Observed { window, .. } = response else {
            panic!("read at {start_byte} failed: {response:?}");
        };
        observed.push_str(&window.text);
    }
    assert_eq!(observed, text);
}
