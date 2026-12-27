//! Public SDK qualification for Jim #758. Fixture setup has hosting authority.
//! Readers receive only ScopedHistory. No private host modules or submission scans.
use std::{cell::Cell, path::Path};

use jedit_echo_host::{
    generated::contract::{
        __echo_wesley_generated::ReplaceRangeAsTickVars, pack_replace_range_as_tick_intent,
        ReplaceRangeAsTickInput, GENERATED_RUST_ARTIFACT_HASH, OP_CREATE_BUFFER_WORLDLINE,
        OP_REPLACE_RANGE_AS_TICK, SCHEMA_SHA256,
    },
    host::JeditEchoHost,
    identity::parse_node_id,
    protocol::{BufferResponse, HostBasis, HostRequest, HostResponse},
};
use warp_core::{
    make_head_id, make_intent_kind, make_node_id, make_type_id,
    scoped_history::{
        Aperture, Classification, Coverage, Decision, Disclosure, Grant, Head, HistoryError,
        HistoryLaw, Limits, Observer, ScopedHistory, View, MAX_CANDIDATES, ROW_BYTES,
    },
    CausalReceiptHistoryDirection as Direction, EngineBuilder, GraphStore, Hash, InboxPolicy,
    IngressEnvelope, IngressTarget, InstalledInvocationEvidence, NodeRecord, PlaybackMode,
    SchedulerKind, TrustedRuntimeHost, TrustedRuntimeWalConfig, WorldlineId, WorldlineRuntime,
    WorldlineState, WorldlineTick, WriterHead, WriterHeadKey,
};

const SELECTED: &str = "a.txt";
const OTHER: &str = "b.txt";
const ALICE: Observer = Observer([1; 32]);
const BOB: Observer = Observer([2; 32]);
const EDITS_ONLY: Disclosure = Disclosure([3; 32]);
const GRANT_EXPIRY: u64 = 10;
const FIRST_GRANT: Grant = Grant([4; 32]);
const NEW_GRANT: Grant = Grant([5; 32]);
const ALL: Limits = Limits {
    candidates: MAX_CANDIDATES,
    row_bytes: MAX_CANDIDATES * ROW_BYTES,
};
const ONE: Limits = Limits {
    candidates: 1,
    row_bytes: ROW_BYTES,
};

// Fixture authority, never constructed from an incoming request. The exact
// authorized view includes the head returned by the public Jim Open call.
struct EditLaw {
    observer: Observer,
    view: View,
    grant: Cell<Option<Grant>>,
    epoch: Cell<u64>,
}

impl EditLaw {
    fn new(observer: Observer, view: View) -> Self {
        Self {
            observer,
            view,
            grant: Cell::new(Some(FIRST_GRANT)),
            epoch: Cell::new(GRANT_EXPIRY - 1),
        }
    }
}

impl HistoryLaw for EditLaw {
    fn authorize(&self, observer: Observer, view: &View) -> Option<Grant> {
        if self.observer == observer && &self.view == view && self.epoch.get() < GRANT_EXPIRY {
            self.grant.get()
        } else {
            None
        }
    }

    // The decoder runs inside Echo's provider, before any row reaches the reader.
    fn classify(
        &self,
        contract: Option<&InstalledInvocationEvidence>,
        intent: &[u8],
    ) -> Classification {
        let Some(evidence) = contract.and_then(InstalledInvocationEvidence::legacy_contract) else {
            return Classification::Unknown;
        };
        let Ok((op, payload)) = echo_wasm_abi::unpack_intent_v1(intent) else {
            return Classification::Unknown;
        };
        if evidence.op_id != op
            || evidence.schema_sha256_hex != SCHEMA_SHA256
            || evidence.artifact_hash_hex != GENERATED_RUST_ARTIFACT_HASH
        {
            return Classification::Unknown;
        }
        match op {
            OP_CREATE_BUFFER_WORLDLINE => Classification::Excluded,
            OP_REPLACE_RANGE_AS_TICK => {
                let Ok(vars) =
                    echo_wasm_abi::codec::decode_from_bytes::<ReplaceRangeAsTickVars>(payload)
                else {
                    return Classification::Unknown;
                };
                match parse_node_id(&vars.input.bufferId) {
                    Ok(id) => Classification::Member(Aperture(*id.as_bytes()), op),
                    Err(_) => Classification::Unknown,
                }
            }
            _ => Classification::Unknown,
        }
    }
}

// Match Jim's writer and root identities so public Echo recovery opens the
// same WAL. No runtime, graph, private receipts or envelope access is needed.
fn worldline() -> WorldlineId {
    WorldlineId::from_bytes([0x4a; 32])
}

#[path = "history_qualification/legacy.rs"]
mod legacy;
fn provider(path: &Path) -> TrustedRuntimeHost {
    let mut runtime = WorldlineRuntime::new();
    runtime
        .register_worldline(worldline(), WorldlineState::empty())
        .expect("worldline");
    runtime
        .register_writer_head(WriterHead::with_routing(
            WriterHeadKey {
                worldline_id: worldline(),
                head_id: make_head_id("jedit.echo-text.default-writer"),
            },
            PlaybackMode::Play,
            InboxPolicy::AcceptAll,
            None,
            true,
        ))
        .expect("writer");
    let mut store = GraphStore::default();
    let root = make_node_id("jedit.echo-text.engine-root");
    store.insert_node(
        root,
        NodeRecord {
            ty: make_type_id("jedit.echo-text.engine-world"),
        },
    );
    let engine = EngineBuilder::new(store, root)
        .scheduler(SchedulerKind::Radix)
        .workers(1)
        .build();
    let mut host = TrustedRuntimeHost::new(runtime, engine).expect("host");
    host.enable_runtime_wal(TrustedRuntimeWalConfig::filesystem(path))
        .expect("recover WAL");
    host.register_contract_package(legacy::package())
        .expect("Jim package");
    host
}

fn open(jim: &mut JeditEchoHost, key: &str, request_id: u64) -> BufferResponse {
    let answer = jim.handle(HostRequest::Open {
        request_id,
        buffer_key: key.to_owned(),
        initial_text: "equal".to_owned(),
        projection_path: None,
        host_basis: HostBasis::Missing,
    });
    let HostResponse::Opened { buffer, .. } = answer else {
        panic!("open failed")
    };
    buffer
}

fn edit(host: &mut TrustedRuntimeHost, buffer: &BufferResponse, text: &str) -> Hash {
    let bytes = pack_replace_range_as_tick_intent(&ReplaceRangeAsTickVars {
        input: ReplaceRangeAsTickInput {
            bufferId: buffer.buffer_id.clone(),
            basisHeadId: buffer.head_id.clone(),
            startByte: 0,
            endByte: 0,
            insertText: text.to_owned(),
        },
    })
    .expect("encode");
    let envelope = IngressEnvelope::local_intent(
        IngressTarget::DefaultWriter {
            worldline_id: worldline(),
        },
        make_intent_kind("echo.intent/eint-v1"),
        bytes,
    );
    let id = host
        .app()
        .submit_intent_with_runtime_wal_ack(envelope)
        .expect("submit")
        .submission_id;
    host.admit_installed_contract_submission(id).expect("admit");
    id
}

fn view(buffer: &BufferResponse, frontier: u64) -> View {
    View {
        worldline_id: worldline(),
        frontier: WorldlineTick::from_raw(frontier),
        direction: Direction::OldestFirst,
        aperture: Aperture(*parse_node_id(&buffer.buffer_id).expect("buffer").as_bytes()),
        head: Head(*parse_node_id(&buffer.head_id).expect("head").as_bytes()),
        disclosure: EDITS_ONLY,
    }
}

struct Fixture {
    wal: tempfile::TempDir,
    selected: View,
    other: View,
    before_edits: View,
    tied: [Hash; 2],
    foreign: Hash,
}

fn fixture() -> Fixture {
    let wal = tempfile::tempdir().expect("isolated WAL");
    legacy::seed(provider(wal.path()), [SELECTED, OTHER]);
    let mut jim = JeditEchoHost::open(wal.path()).expect("open Jim");
    let a = open(&mut jim, SELECTED, 1);
    let b = open(&mut jim, OTHER, 2);
    let before_edits = view(&a, 2);
    drop(jim);
    let mut host = provider(wal.path());
    let foreign = edit(&mut host, &b, "other");
    host.run_until_idle(4).expect("foreign tick");
    let tied = [edit(&mut host, &a, "first"), edit(&mut host, &a, "second")];
    host.run_until_idle(4).expect("competing edits in one tick");
    drop(host);
    let mut jim = JeditEchoHost::open(wal.path()).expect("recover Jim");
    let selected = view(&open(&mut jim, SELECTED, 3), 4);
    let other = view(&open(&mut jim, OTHER, 4), 4);
    assert_ne!(selected.head, before_edits.head);
    Fixture {
        wal,
        selected,
        other,
        before_edits,
        tied,
        foreign,
    }
}

#[test]
fn two_readers_see_disjoint_edits_and_foreign_requests_are_denied() {
    let f = fixture();
    let host = provider(f.wal.path());
    let a = EditLaw::new(ALICE, f.selected);
    let b = EditLaw::new(BOB, f.other);
    let alice = ScopedHistory::new(&host, ALICE, &a);
    let bob = ScopedHistory::new(&host, BOB, &b);
    assert!(matches!(
        alice.read(f.other, ALL, None),
        Err(HistoryError::Denied)
    ));
    assert!(matches!(
        bob.read(f.selected, ALL, None),
        Err(HistoryError::Denied)
    ));
    let visible = bob.read(f.other, ALL, None).expect("Bob");
    assert_eq!(visible.rows.len(), 1);
    assert_eq!(visible.rows[0].receipt.submission_id, f.foreign);
    assert_eq!(visible.coverage, Coverage::Complete);
    assert!(visible.next.is_none());
    let own = alice.read(f.selected, ALL, None).expect("Alice");
    assert_eq!(own.rows.len(), 2);
    let mut received = [
        own.rows[0].receipt.submission_id,
        own.rows[1].receipt.submission_id,
    ];
    let mut expected = f.tied;
    received.sort_unstable();
    expected.sort_unstable();
    assert_eq!(received, expected);
    assert!(own
        .rows
        .iter()
        .all(|r| r.operation == OP_REPLACE_RANGE_AS_TICK));
}

#[test]
fn incomplete_empty_page_is_not_evidence_of_absence() {
    let f = fixture();
    let host = provider(f.wal.path());
    let policy = EditLaw::new(ALICE, f.selected);
    let first = ScopedHistory::new(&host, ALICE, &policy)
        .read(
            f.selected,
            Limits {
                candidates: 3,
                ..ALL
            },
            None,
        )
        .expect("prefix");
    assert!(first.rows.is_empty());
    assert_eq!(first.coverage, Coverage::Incomplete);
    assert!(first.next.is_some());
    let historical = EditLaw::new(ALICE, f.before_edits);
    let empty = ScopedHistory::new(&host, ALICE, &historical)
        .read(f.before_edits, ALL, None)
        .expect("before edits");
    assert!(empty.rows.is_empty());
    assert_eq!(empty.coverage, Coverage::Complete);
    assert!(empty.next.is_none());
}

#[test]
fn byte_and_candidate_limits_split_a_tied_tick_without_losing_a_decision() {
    let f = fixture();
    let host = provider(f.wal.path());
    let newest = View {
        direction: Direction::NewestFirst,
        ..f.selected
    };
    let policy = EditLaw::new(ALICE, newest);
    let reader = ScopedHistory::new(&host, ALICE, &policy);
    for invalid in [
        Limits {
            row_bytes: ROW_BYTES - 1,
            ..ALL
        },
        Limits {
            candidates: 0,
            ..ALL
        },
        Limits {
            candidates: MAX_CANDIDATES + 1,
            ..ALL
        },
    ] {
        assert!(matches!(
            reader.read(newest, invalid, None),
            Err(HistoryError::InvalidLimits)
        ));
    }
    let full = reader.read(newest, ALL, None).expect("full tick");
    assert_eq!(full.rows.len(), 2);
    assert_eq!(full.coverage, Coverage::Complete);
    assert!(full
        .rows
        .iter()
        .any(|row| row.decision == Decision::Applied));
    assert!(full
        .rows
        .iter()
        .any(|row| row.decision == Decision::Rejected));
    assert_eq!(
        full.rows[0].receipt.worldline_tick_after,
        full.rows[1].receipt.worldline_tick_after
    );
    assert_ne!(
        full.rows[0].receipt.submission_id,
        full.rows[1].receipt.submission_id
    );
    // Canonical receipt, u32 operation and a single decision byte, excluding framing.
    assert_eq!(
        ROW_BYTES,
        full.rows[0].receipt.to_canonical_bytes().len() + 4 + 1
    );
    for budget in [
        ONE,
        Limits {
            row_bytes: ROW_BYTES,
            ..ALL
        },
        Limits {
            row_bytes: 2 * ROW_BYTES - 1,
            ..ALL
        },
    ] {
        let first = reader.read(newest, budget, None).expect("first");
        assert_eq!(first.rows, full.rows[..1]);
        assert_eq!(first.coverage, Coverage::Incomplete);
        let cursor = first.next.as_ref().expect("inside tied tick");
        let rest = reader.read(newest, ALL, Some(cursor)).expect("remainder");
        assert_eq!(rest.rows, full.rows[1..]);
        assert_eq!(rest.coverage, Coverage::Complete);
        assert!(rest.next.is_none());
    }
}

#[test]
fn continuation_cannot_change_observer_basis_head_aperture_or_disclosure() {
    let f = fixture();
    let host = provider(f.wal.path());
    let law = EditLaw::new(ALICE, f.selected);
    let alice = ScopedHistory::new(&host, ALICE, &law);
    let first = alice.read(f.selected, ONE, None).expect("prefix");
    let cursor = first.next.as_ref().expect("resume");
    // Issue a separate valid authorization for each request, so denial proves
    // the continuation itself remains bound even when the replacement is allowed.
    for (observer, view) in [
        (BOB, f.selected),
        (
            ALICE,
            View {
                frontier: f.before_edits.frontier,
                ..f.selected
            },
        ),
        (
            ALICE,
            View {
                head: f.before_edits.head,
                ..f.selected
            },
        ),
        (
            ALICE,
            View {
                aperture: f.other.aperture,
                ..f.selected
            },
        ),
        (
            ALICE,
            View {
                disclosure: Disclosure([9; 32]),
                ..f.selected
            },
        ),
        (
            ALICE,
            View {
                direction: Direction::NewestFirst,
                ..f.selected
            },
        ),
    ] {
        let replacement = EditLaw::new(observer, view);
        let reader = ScopedHistory::new(&host, observer, &replacement);
        assert!(matches!(
            reader.read(view, ALL, Some(cursor)),
            Err(HistoryError::Denied)
        ));
    }
    let valid = alice
        .read(f.selected, ALL, Some(cursor))
        .expect("original cursor remains usable");
    assert_eq!(valid.rows.len(), 2);
    assert_eq!(valid.coverage, Coverage::Complete);
    let expired = EditLaw::new(ALICE, f.selected);
    expired.epoch.set(GRANT_EXPIRY);
    assert!(matches!(
        ScopedHistory::new(&host, ALICE, &expired).read(f.selected, ALL, Some(cursor)),
        Err(HistoryError::Denied)
    ));
    law.grant.set(None);
    assert!(matches!(
        alice.read(f.selected, ALL, Some(cursor)),
        Err(HistoryError::Denied)
    ));
    law.grant.set(Some(NEW_GRANT));
    assert!(matches!(
        alice.read(f.selected, ALL, Some(cursor)),
        Err(HistoryError::Denied)
    ));
    assert_eq!(
        alice.read(f.selected, ALL, None).expect("new grant").rows,
        valid.rows
    );
}

#[test]
fn cold_provider_rebuilds_the_same_projection_and_rejects_the_old_session() {
    let f = fixture();
    let (before, cursor) = {
        let host = provider(f.wal.path());
        let law = EditLaw::new(ALICE, f.selected);
        let reader = ScopedHistory::new(&host, ALICE, &law);
        (
            reader.read(f.selected, ALL, None).expect("warm"),
            reader
                .read(f.selected, ONE, None)
                .expect("prefix")
                .next
                .expect("resume"),
        )
    };
    let recovered = provider(f.wal.path());
    let law = EditLaw::new(ALICE, f.selected);
    law.grant.set(Some(NEW_GRANT));
    let reader = ScopedHistory::new(&recovered, ALICE, &law);
    assert!(matches!(
        reader.read(f.selected, ALL, Some(&cursor)),
        Err(HistoryError::Denied)
    ));
    let after = reader.read(f.selected, ALL, None).expect("WAL replay");
    assert_eq!(after.rows.len(), 2);
    assert_eq!(after.rows, before.rows);
    assert_eq!(after.coverage, before.coverage);
    assert!(after.next.is_none());
}

#[path = "history_qualification/native.rs"]
mod native;
