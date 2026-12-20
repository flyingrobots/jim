use super::{HostRequest, HostResponse, JeditEchoHost, open_request};

#[test]
fn replace_against_a_stale_basis_is_refused_with_stale_basis_and_keeps_the_head() {
    let root = tempfile::tempdir().expect("temporary WAL root should exist");
    let mut host = JeditEchoHost::open(root.path()).expect("Echo host should initialize");
    let HostResponse::Opened { buffer, .. } = host.handle(open_request(1, "hello")) else {
        panic!("buffer should open");
    };
    let observed_head = buffer.head_id.clone();
    let HostResponse::Applied {
        buffer: advanced, ..
    } = host.handle(HostRequest::Replace {
        request_id: 2,
        buffer_id: buffer.buffer_id.clone(),
        basis_head_id: observed_head.clone(),
        start_byte: 5,
        end_byte: 5,
        insert_text: " world".to_owned(),
    })
    else {
        panic!("an edit at the observed head should apply");
    };

    let HostResponse::Obstructed { code, message, .. } = host.handle(HostRequest::Replace {
        request_id: 3,
        buffer_id: buffer.buffer_id.clone(),
        basis_head_id: observed_head.clone(),
        start_byte: 0,
        end_byte: 1,
        insert_text: "J".to_owned(),
    }) else {
        panic!("an edit at a head the caller no longer observes must be refused");
    };
    assert_eq!(code, "stale-basis");
    assert!(message.contains(&observed_head));
    assert!(message.contains(&advanced.head_id));

    let HostResponse::Observed { window, .. } = host.handle(HostRequest::Observe {
        request_id: 4,
        buffer_id: buffer.buffer_id.clone(),
        basis_head_id: advanced.head_id.clone(),
        start_byte: 0,
        end_byte: 11,
        max_bytes: 64,
    }) else {
        panic!("the current head should still observe");
    };
    assert_eq!(window.text, "hello world");

    let HostResponse::Applied { .. } = host.handle(HostRequest::Replace {
        request_id: 5,
        buffer_id: buffer.buffer_id,
        basis_head_id: advanced.head_id,
        start_byte: 0,
        end_byte: 1,
        insert_text: "J".to_owned(),
    }) else {
        panic!("the current head should keep editing");
    };
}
