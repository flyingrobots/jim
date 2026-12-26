//! Test-only SDK transport. One request and one bounded response per child.
//! No credentials, raw intent, host cursor or law cross the process boundary.
use super::*;
use std::{
    io::{Read, Write},
    process::{Command, Stdio},
};
use warp_core::scoped_history::Page;

const SCOPE_BYTES: usize = 32 * 4 + 8 + 1;
const QUERY_BYTES: usize = 1 + SCOPE_BYTES + 1 + 2;
const START: u8 = 1;
const OLDEST_FIRST: u8 = 1;
const CLIENT_DIR: &str = "tests/history_qualification";
const DENIED: u8 = 0;
const COMPLETE: u8 = 1;
const INCOMPLETE: u8 = 2;

fn replace(
    jim: &mut JeditEchoHost,
    original: BufferResponse,
    request_id: u64,
) -> (BufferResponse, String, String) {
    let answer = jim.handle(HostRequest::Replace {
        request_id,
        buffer_id: original.buffer_id,
        basis_head_id: original.head_id,
        start_byte: 0,
        end_byte: 0,
        insert_text: "same edit".to_owned(),
    });
    let HostResponse::Applied {
        buffer,
        receipt_id,
        admitted_tick_id,
        ..
    } = answer
    else {
        panic!("Jim did not apply the edit")
    };
    (buffer, receipt_id, admitted_tick_id)
}

// Public caller context. The trusted endpoint supplies the observer separately.
fn scope(view: View) -> Vec<u8> {
    assert_eq!(view.direction, Direction::OldestFirst);
    let mut bytes = Vec::with_capacity(SCOPE_BYTES);
    bytes.extend(view.worldline_id.as_bytes());
    bytes.extend(view.aperture.0);
    bytes.extend(view.head.0);
    bytes.extend(view.disclosure.0);
    bytes.extend(view.frontier.as_u64().to_le_bytes());
    bytes.push(OLDEST_FIRST);
    bytes
}

fn handle(reader: &ScopedHistory<'_>, query: [u8; QUERY_BYTES]) -> Vec<u8> {
    let mut source = &query[1..];
    let mut take_hash = || {
        let mut hash = [0; 32];
        source.read_exact(&mut hash).expect("scope field");
        hash
    };
    // Parse in wire order. No caller can supply a grant or observer.
    assert_eq!(query[0], START);
    let view = View {
        worldline_id: WorldlineId::from_bytes(take_hash()),
        aperture: Aperture(take_hash()),
        head: Head(take_hash()),
        disclosure: Disclosure(take_hash()),
        frontier: WorldlineTick::from_raw(u64::from_le_bytes(
            source[..8].try_into().expect("frontier"),
        )),
        direction: Direction::OldestFirst,
    };
    assert_eq!(source[8], OLDEST_FIRST);
    let limits = Limits {
        candidates: usize::from(source[9]),
        row_bytes: usize::from(u16::from_le_bytes([source[10], source[11]])),
    };
    match reader.read(view, limits, None) {
        Ok(page) => encode(page, limits),
        Err(HistoryError::Denied) => vec![DENIED],
        Err(error) => panic!("unexpected read failure {error}"),
    }
}

fn encode(page: Page, limits: Limits) -> Vec<u8> {
    let Page {
        coverage,
        next,
        rows,
    } = page;
    let status = match coverage {
        Coverage::Complete => COMPLETE,
        Coverage::Incomplete => INCOMPLETE,
    };
    let mut response = vec![
        status,
        u8::from(next.is_some()),
        u8::try_from(rows.len()).expect("bounded rows"),
    ];
    for row in rows {
        response.extend(row.receipt.to_canonical_bytes());
        response.extend(row.operation.to_le_bytes());
        response.push(match row.decision {
            Decision::Applied => 1,
            Decision::Rejected => 2,
            Decision::NoMatchingRule => 3,
            Decision::Unknown => 4,
        });
    }
    assert!(response.len() <= limits.row_bytes + 3);
    response
}

fn client(module: Option<&Path>, reader: &ScopedHistory<'_>, view: View, limit: u8) -> String {
    let mut cmd = Command::new("node");
    cmd.arg("--experimental-strip-types")
        .arg(Path::new(CLIENT_DIR).join("client.mts"))
        .arg(hex::encode(scope(view)))
        .arg(limit.to_string());
    if let Some(path) = module {
        cmd.arg(path);
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .expect("Node");
    let mut query = [0; QUERY_BYTES];
    child
        .stdout
        .as_mut()
        .expect("request pipe")
        .read_exact(&mut query)
        .expect("query frame");
    let response = handle(reader, query);
    child
        .stdin
        .take()
        .expect("response pipe")
        .write_all(&response)
        .expect("response");
    let output = child.wait_with_output().expect("finish");
    assert!(output.status.success());
    String::from_utf8(output.stdout).expect("client summary")
}

fn compile_module(path: &Path) {
    let status = Command::new("rustup")
        .args([
            "run",
            "stable",
            "rustc",
            "--edition=2021",
            "--target=wasm32-unknown-unknown",
            "--crate-type=cdylib",
        ])
        .arg(Path::new(CLIENT_DIR).join("caller.rs"))
        .arg("-o")
        .arg(path)
        .status()
        .expect("compile WASM");
    assert!(status.success());
}

#[test]
fn jim_receipt_round_trips_through_native_wasm_and_agent_clients() {
    let wal = tempfile::tempdir().expect("WAL");
    let mut jim = JeditEchoHost::open(wal.path()).expect("Jim");
    let a = open(&mut jim, SELECTED, 1);
    let b = open(&mut jim, OTHER, 2);
    let at_open = view(&a, 2);
    let (_, foreign, _) = replace(&mut jim, b, 3);
    let (edited, receipt, tick) = replace(&mut jim, a, 4);
    assert_ne!(foreign, receipt);
    drop(jim);

    let host = provider(wal.path());
    let current = view(&edited, 4);
    let law = EditLaw::new(ALICE, current);
    let historical = EditLaw::new(ALICE, at_open);
    let allowed = ScopedHistory::new(&host, ALICE, &law);
    let denied = ScopedHistory::new(&host, BOB, &law);
    let past = ScopedHistory::new(&host, ALICE, &historical);
    let full = allowed.read(current, ALL, None).expect("native");
    assert_eq!(full.coverage, Coverage::Complete);
    assert!(full.next.is_none());
    let [row] = full.rows.as_slice() else {
        panic!("expected one scoped edit")
    };
    assert_eq!(row.operation, OP_REPLACE_RANGE_AS_TICK);
    assert_eq!(row.decision, Decision::Applied);
    let r = row.receipt;
    assert_eq!(receipt, hex::encode(r.receipt_content_digest));
    assert_eq!(
        tick,
        format!(
            "{}:{}:{}",
            hex::encode(r.worldline_id.as_bytes()),
            r.worldline_tick_after.as_u64(),
            hex::encode(r.commit_hash)
        )
    );
    let expected = format!(
        "complete:0:{}:applied:{receipt}:{tick}:{}",
        row.operation,
        hex::encode(r.to_canonical_bytes())
    );

    let limit = u8::try_from(MAX_CANDIDATES).expect("candidate count");
    assert!(matches!(
        denied.read(current, ALL, None),
        Err(HistoryError::Denied)
    ));
    let prefix = allowed.read(current, ONE, None).expect("native incomplete");
    assert!(prefix.rows.is_empty() && prefix.next.is_some());
    assert_eq!(prefix.coverage, Coverage::Incomplete);
    let empty = past.read(at_open, ALL, None).expect("native empty");
    assert!(empty.rows.is_empty() && empty.next.is_none());
    assert_eq!(empty.coverage, Coverage::Complete);

    let temp = tempfile::tempdir().expect("module directory");
    let wasm = temp.path().join("caller.wasm");
    compile_module(&wasm);
    for module in [None, Some(wasm.as_path())] {
        assert_eq!(client(module, &allowed, current, limit), expected);
        assert_eq!(client(module, &denied, current, limit), "denied");
        assert_eq!(client(module, &allowed, current, 1), "incomplete:1");
        assert_eq!(client(module, &past, at_open, limit), "complete:0");
    }
}
