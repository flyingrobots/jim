//! Needs the package the chain compiled: `#[ignore]`d, and run by
//! `package-chain.mjs` with `--ignored` and `JEDIT_BOUNDED_READ_PACKAGE`.

use sha2::{Digest, Sha256};
use warp_core::{echo_operation_action_envelope_v1, IngressTarget};

use super::wire::{Attachment, BasisChoice, Fact, NodeAddress, Posture, ReadSpec, TypedAddress};
use super::{BoundedReadSessions, OpenRequest};

const WARP: &str = "0101010101010101010101010101010101010101010101010101010101010101";
const NODE: &str = "0202020202020202020202020202020202020202020202020202020202020202";
const TYPE: &str = "0303030303030303030303030303030303030303030303030303030303030303";
const ALPHA_HEX: &str = "616c706861";
/// `U = (5 + 1,048,576) + 2 + 1`, the budget that admits the read.
const U: u64 = 1_048_584;

fn read(budget: u64) -> ReadSpec {
    ReadSpec {
        address: TypedAddress {
            warp_id: WARP.to_owned(),
            node_id: NODE.to_owned(),
            type_id: TYPE.to_owned(),
        },
        expected_hex: ALPHA_HEX.to_owned(),
        budget,
        aperture: vec![NodeAddress {
            warp_id: WARP.to_owned(),
            node_id: NODE.to_owned(),
        }],
        basis: BasisChoice::Current,
    }
}

fn open(wal: &std::path::Path) -> BoundedReadSessions {
    let path = std::env::var("JEDIT_BOUNDED_READ_PACKAGE").expect("the chain names the package");
    let package = std::fs::read(path).expect("compiled package");
    let mut sessions = BoundedReadSessions::new(wal);
    sessions
        .open(OpenRequest {
            session_key: "pending".to_owned(),
            package_hex: hex::encode(&package),
            package_sha256: hex::encode(Sha256::digest(&package)),
            facts: vec![Fact {
                warp_id: WARP.to_owned(),
                node_id: NODE.to_owned(),
                attachment: Attachment::Atom {
                    type_id: TYPE.to_owned(),
                    bytes_hex: ALPHA_HEX.to_owned(),
                },
            }],
            read_atoms: true,
            authorized_nodes: None,
        })
        .expect("open");
    sessions
}

/// Submits `count` reads durably without ticking, as a submit that halted
/// before its tick leaves them: accepted, pending, undecided.
fn accept_without_tick(sessions: &mut BoundedReadSessions, count: u64) {
    let session = sessions.session("pending").expect("session");
    for index in 0..count {
        let invocation = session
            .invocation(&read(U + 1 + index))
            .expect("invocation");
        let envelope = echo_operation_action_envelope_v1(
            IngressTarget::ExactHead { key: session.head },
            invocation,
        )
        .expect("envelope");
        let accepted = session
            .host
            .app()
            .submit_intent_with_runtime_wal_ack(envelope)
            .expect("durable submission");
        session.pending.insert(accepted.submission_id);
    }
}

#[test]
#[ignore = "needs the compiled package; run by the package chain"]
fn a_submit_triggered_tick_refreshes_every_pending_read() {
    let wal = tempfile::tempdir().expect("wal");
    let mut sessions = open(wal.path());
    accept_without_tick(&mut sessions, 32);
    assert_eq!(
        sessions.session("pending").expect("session").pending.len(),
        32
    );

    let settled = sessions
        .submit("pending", vec![read(U)])
        .expect("one more read");
    assert!(settled.halted.is_none());
    assert!(matches!(settled.results[0].posture, Posture::Committed));
    // The one tick settled all 33; none is left pending.
    assert_eq!(
        sessions.session("pending").expect("session").pending.len(),
        0
    );

    // So a full window is accepted.
    let batch = (0..64).map(|index| read(U + 100 + index)).collect();
    let full = sessions.submit("pending", batch).expect("a 64-read batch");
    assert_eq!(full.results.len(), 64);
}

/// The W9 low-`U` mutation run's runtime check (flyingrobots/echo#1085, option
/// 3): after Echo's `ChargeExceedsBound`, nothing was retained. It runs only
/// on the package the mutation run names; the ordinary chain skips it.
#[test]
#[ignore = "needs the mutation run's package; run by low-u-mutation.mjs"]
fn w9_low_u_violation_retains_nothing() {
    const PACKAGE_VARIABLE: &str = "JEDIT_W9_LOW_U_PACKAGE";
    const MARKER: &str = "W9_LOW_U_RUNTIME_OK";
    const M: u64 = 1_048_576;
    let path = std::env::var(PACKAGE_VARIABLE).expect("the mutation run names its package");
    let package = std::fs::read(path).expect("the mutation run's package");
    let wal = tempfile::tempdir().expect("wal");
    let mut sessions = BoundedReadSessions::new(wal.path());
    sessions
        .open(OpenRequest {
            session_key: "low-u".to_owned(),
            package_hex: hex::encode(&package),
            package_sha256: hex::encode(Sha256::digest(&package)),
            facts: vec![Fact {
                warp_id: WARP.to_owned(),
                node_id: NODE.to_owned(),
                attachment: Attachment::Atom {
                    type_id: TYPE.to_owned(),
                    bytes_hex: "61".repeat(usize::try_from(M).expect("M")),
                },
            }],
            read_atoms: true,
            authorized_nodes: None,
        })
        .expect("the low-bound package installs");
    let node: [u8; 32] = hex::decode(NODE)
        .expect("node")
        .try_into()
        .expect("32 bytes");
    let basis = |sessions: &mut BoundedReadSessions| {
        let session = sessions.session("low-u").expect("session");
        format!("{:?}", session.basis(node).expect("basis"))
    };
    let before = basis(&mut sessions);

    let settled = sessions
        .submit("low-u", vec![read(M + 7)])
        .expect("the read is admitted at B = U'");
    let first = &settled.results[0];
    assert!(matches!(first.posture, Posture::Violated));
    let submission: [u8; 32] = hex::decode(&first.submission_id)
        .expect("id")
        .try_into()
        .expect("32 bytes");

    // Nothing was committed: the parent and frontier are those of an untouched
    // session, no observation was retained, and no commit is recorded.
    assert_eq!(
        basis(&mut sessions),
        before,
        "the parent and frontier are unchanged"
    );
    let session = sessions.session("low-u").expect("session");
    assert!(session
        .host
        .echo_operation_bounded_read_observation_v1(&submission)
        .is_none());
    assert!(first.commit_id.is_none() && first.observation.is_none());

    // A lookup of the submission returns the violation again.
    let again = sessions
        .outcome("low-u", &first.submission_id)
        .expect("outcome");
    assert_eq!(
        serde_json::to_value(&again).expect("json"),
        serde_json::to_value(first).expect("json"),
        "the same violation, not a new decision"
    );
    println!("{MARKER}");
}

#[test]
#[ignore = "needs the compiled package; run by the package chain"]
fn unticked_reads_fill_the_recovered_window_until_a_tick() {
    let wal = tempfile::tempdir().expect("wal");
    let mut sessions = open(wal.path());
    accept_without_tick(&mut sessions, super::ADMISSION_WINDOW as u64);
    drop(sessions);

    let mut recovered = open(wal.path());
    assert!(matches!(
        recovered.submit("pending", vec![read(U)]),
        Err(super::HostError::InvalidRequest(_))
    ));
    let ticked = recovered.tick("pending").expect("tick recovered reads");
    assert_eq!(ticked.results.len(), super::ADMISSION_WINDOW);
    assert!(ticked
        .results
        .iter()
        .all(|read| matches!(read.posture, Posture::Committed)));
    let fresh = recovered.submit("pending", vec![read(U)]).expect("space");
    assert!(matches!(fresh.results[0].posture, Posture::Committed));
}
