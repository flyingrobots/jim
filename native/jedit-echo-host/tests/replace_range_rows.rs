//! The schema-2 row runner through Echo's Tick (jedit#296): every retained
//! oracle case, under the DL-0159 obligation register.
//!
//! Each of the 40 retained rows of `replace-range-schema-2.fixtures.json`
//! runs as one authored-effect Action through `tick_once` on a filesystem-WAL
//! host, with the compiler-produced ReplaceRange package and Jim's own edit
//! schedule. Nothing here plans, splits or joins a rope; nothing feeds the
//! schema-1 facts to the operation. Every schema-2 addition runs through
//! the same checks against its own gap register (jedit#461).
//!
//! A row passes only on its physical consequence, read from Echo's graph
//! store and compared with the row's separately specified expectation. Text
//! agreement is checked but never sufficient.
//!
//! Committed rows: the receipt commits and names the history tip; the
//! Buffer's canonical head is the expected new Head; the Buffer version is
//! bumped; every expected node exists with its type, atom and edges; the
//! store difference from the basis is exactly the expected write set (nodes,
//! atoms, edges), so no basis node or edge was changed or removed outside it;
//! reachability from the Buffer is the expected set and keeps the shared
//! subtrees; the read-back text is the row's and the byte splice's; and a
//! fresh host on the same WAL recovers the same state, which an idle Tick
//! leaves alone.
//!
//! Obstructed rows: the receipt is an evaluation refusal naming the row's
//! typed outcome; the store is the basis, node for node and edge for edge;
//! the state root did not move; and a fresh host on the WAL agrees.
//!
//! `ROW <PASS|GAP> <id>: <reasons>` is printed per row, then the totals.
#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::print_stdout,
    dead_code,
    reason = "a proof harness fails loudly and reports to the terminal; it shares the Tick harness"
)]

include!("support/replace_range_tick_harness.rs");
include!("support/replace_range_tick_proof.rs");
include!("support/replace_range_boundary.rs");

use std::collections::{BTreeMap, BTreeSet, VecDeque};

type Atom = Option<(Hash, Vec<u8>)>;

/// Every node (type, atom) and edge (from, type, to) of a store, by id.
#[derive(Clone, PartialEq, Eq, Debug)]
struct Snapshot {
    nodes: BTreeMap<Hash, (Hash, Atom)>,
    edges: BTreeMap<Hash, (Hash, Hash, Hash)>,
}

fn snapshot(store: &GraphStore) -> Snapshot {
    let nodes = store
        .iter_nodes()
        .map(|(id, record)| {
            let atom = match store.node_attachment(id) {
                Some(AttachmentValue::Atom(atom)) => Some((atom.type_id.0, atom.bytes.to_vec())),
                _ => None,
            };
            (id.0, (record.ty.0, atom))
        })
        .collect();
    let edges = store
        .iter_edges()
        .flat_map(|(_, edges)| edges.iter())
        .map(|edge| (edge.id.0, (edge.from.0, edge.ty.0, edge.to.0)))
        .collect();
    Snapshot { nodes, edges }
}

/// The write set the store difference shows: new nodes; nodes whose atom is
/// new or changed; edges that are new or retargeted. A removed basis node or
/// edge, or a basis node whose type changed, is a problem.
fn written(
    before: &Snapshot,
    after: &Snapshot,
) -> (BTreeSet<Hash>, BTreeSet<Hash>, BTreeSet<Hash>, Vec<String>) {
    let mut problems = Vec::new();
    for id in before
        .nodes
        .keys()
        .filter(|id| !after.nodes.contains_key(*id))
    {
        problems.push(format!("basis node {} removed", hex::encode(id)));
    }
    for id in before
        .edges
        .keys()
        .filter(|id| !after.edges.contains_key(*id))
    {
        problems.push(format!("basis edge {} removed", hex::encode(id)));
    }
    for (id, (ty, _)) in &before.nodes {
        if let Some((now, _)) = after.nodes.get(id) {
            if now != ty {
                problems.push(format!("basis node {} changed type", hex::encode(id)));
            }
        }
    }
    let nodes = after
        .nodes
        .keys()
        .filter(|id| !before.nodes.contains_key(*id))
        .copied()
        .collect();
    let atoms = after
        .nodes
        .iter()
        .filter(|(id, (_, atom))| before.nodes.get(*id).is_none_or(|(_, old)| old != atom))
        .map(|(id, _)| *id)
        .collect();
    let edges = after
        .edges
        .iter()
        .filter(|(id, edge)| before.edges.get(*id) != Some(edge))
        .map(|(id, _)| *id)
        .collect();
    (nodes, atoms, edges, problems)
}

/// Every node reachable from `from` over any outgoing edge.
fn reachable(snapshot: &Snapshot, from: Hash) -> BTreeSet<Hash> {
    let mut out: BTreeMap<Hash, Vec<Hash>> = BTreeMap::new();
    for (source, _, to) in snapshot.edges.values() {
        out.entry(*source).or_default().push(*to);
    }
    let mut seen = BTreeSet::from([from]);
    let mut queue = VecDeque::from([from]);
    while let Some(node) = queue.pop_front() {
        for next in out.get(&node).into_iter().flatten() {
            if seen.insert(*next) {
                queue.push_back(*next);
            }
        }
    }
    seen
}

fn ids(value: &Value) -> BTreeSet<Hash> {
    value.as_array().unwrap().iter().map(id).collect()
}

fn short(set: &BTreeSet<Hash>) -> Vec<String> {
    set.iter().map(|id| hex::encode(&id[..4])).collect()
}

struct Run {
    proof: Proof,
    outcome: Option<EchoOperationActionOutcomeV1>,
    submission: Hash,
    basis_before: Basis,
}

/// `edit` (the row's own, unless calibrating), cold, on a fresh host over a
/// filesystem WAL.
fn run(case: &Case, wal: &std::path::Path, edit: &Edit) -> Run {
    let mut proof = open(case, Some(wal), true);
    let basis_before = proof.basis();
    let input = case.input(&format!("{}/row", case.name), &case.store(), edit);
    let submission = proof.submit(&format!("{}/row", case.name), &input);
    let outcome = proof
        .host
        .echo_operation_action_outcome_v1(&submission)
        .cloned();
    Run {
        proof,
        outcome,
        submission,
        basis_before,
    }
}

/// The reasons a committed row's consequence differs from its expectation.
fn committed(case: &Case, run: &Run, basis: &Snapshot, after: &Snapshot) -> Vec<String> {
    let expected = &case.case["expected"];
    let mut gaps = Vec::new();
    let Some(EchoOperationActionOutcomeV1::Effect(result)) = &run.outcome else {
        return vec![format!("no effect receipt: {:?}", run.outcome)];
    };
    if !matches!(
        result.arm(),
        warp_core::EchoOperationEffectArmV1::Committed { .. }
    ) {
        return vec![format!("receipt is not committed: {:?}", result.arm())];
    }
    let tip = run
        .proof
        .host
        .provenance()
        .tip_ref(run.proof.head.worldline_id)
        .unwrap()
        .map(|tip| tip.commit_hash);
    match result.coordinate() {
        Some(warp_core::EchoOperationActionCoordinateV1::Commit(decided))
            if Some(decided.commit_id()) == tip => {}
        other => gaps.push(format!(
            "receipt coordinate {other:?} is not the history tip"
        )),
    }
    let store = run.proof.store();
    let head = case.canonical_head(&store);
    if head.0 != id(&expected["headAfter"]["id"]) {
        gaps.push(format!(
            "canonical head {} is not the expected Head",
            hex::encode(head.0)
        ));
    }
    let buffer = case.buffer();
    let version = match &after.nodes.get(&buffer.0) {
        Some((_, Some((_, bytes)))) => match field(&decode(bytes).unwrap(), "version") {
            V::Integer(version) => Some(u64::try_from(*version).unwrap().to_string()),
            _ => None,
        },
        _ => None,
    };
    if version.as_deref() != expected["bufferAfter"]["version"].as_str() {
        gaps.push(format!(
            "Buffer version {version:?} is not {}",
            expected["bufferAfter"]["version"]
        ));
    }
    for node in expected["createdNodes"].as_array().unwrap() {
        let node_id = id(&node["id"]);
        let kind = node["type"].as_str().unwrap();
        match after.nodes.get(&node_id) {
            Some((ty, Some((atom_ty, bytes))))
                if *ty == case.ty("nodeTypes", kind).0
                    && *atom_ty == case.ty("atomTypes", kind).0
                    && hex::encode(bytes) == node["atomHex"].as_str().unwrap() => {}
            other => gaps.push(format!("created {kind} {} differs: {other:?}", &node["id"])),
        }
        for edge in node["edges"].as_array().unwrap() {
            let want = (
                node_id,
                case.ty("edgeTypes", edge["type"].as_str().unwrap()).0,
                id(&edge["to"]),
            );
            if after.edges.get(&id(&edge["id"])) != Some(&want) {
                gaps.push(format!("edge {} of {} differs", &edge["id"], &node["id"]));
            }
        }
    }
    let (nodes, atoms, edges, removed) = written(basis, after);
    gaps.extend(removed);
    for (name, observed) in [("nodes", nodes), ("atoms", atoms), ("edges", edges)] {
        let want = ids(&expected["writeSet"][name]);
        if observed != want {
            gaps.push(format!(
                "written {name} {:?} are not {:?}",
                short(&observed),
                short(&want)
            ));
        }
    }
    let reach = reachable(after, buffer.0);
    let want = ids(&expected["reachability"]["fromBufferAfter"]);
    if reach != want {
        gaps.push(format!(
            "reachable {:?} is not {:?}",
            short(&reach),
            short(&want)
        ));
    }
    let shared = ids(&expected["reachability"]["sharedWithBasisHead"]);
    let basis_head = id(&case.case["invocation"]["basisHeadId"]);
    let from_old = reachable(basis, basis_head);
    if !shared.iter().all(|node| {
        from_old.contains(node)
            && reach.contains(node)
            && basis.nodes.get(node) == after.nodes.get(node)
    }) {
        gaps.push("a shared subtree lost its identity".to_owned());
    }
    let text = case.rope_text(&store);
    if text != case.text("afterHex") || text != case.edit().apply(&case.text("beforeHex")) {
        gaps.push("read-back text differs".to_owned());
    }
    gaps
}

/// The reasons an obstructed row's consequence differs from its expectation.
fn obstructed(
    case: &Case,
    edit: &Edit,
    run: &Run,
    basis: &Snapshot,
    after: &Snapshot,
) -> Vec<String> {
    let expected = &case.case["expected"];
    let outcome = expected["typedOutcome"].as_str().unwrap();
    let mut gaps = Vec::new();
    match &run.outcome {
        Some(EchoOperationActionOutcomeV1::Effect(result))
            if refused_at_input_decode(case, edit) =>
        {
            match result.arm() {
                warp_core::EchoOperationEffectArmV1::EvaluationRefused(refusal)
                    if refusal.stage()
                        == warp_core::EchoOperationEffectEvaluationStageV1::Evaluation
                        && refusal.detail() == INPUT_DECODE_REFUSAL => {}
                arm => gaps.push(format!(
                    "an over-envelope replacement is not refused at input decode: {arm:?}"
                )),
            }
        }
        Some(EchoOperationActionOutcomeV1::Effect(result)) => match result.arm() {
            warp_core::EchoOperationEffectArmV1::EvaluationRefused(refusal)
                if refusal.stage()
                    == warp_core::EchoOperationEffectEvaluationStageV1::Evaluation =>
            {
                if typed_outcome(refusal.detail()).as_deref() != Some(outcome) {
                    gaps.push(format!(
                        "refusal {:?} does not name {outcome}",
                        refusal.detail()
                    ));
                }
            }
            arm => gaps.push(format!("receipt is not an evaluation refusal: {arm:?}")),
        },
        other => gaps.push(format!("no effect receipt: {other:?}")),
    }
    if after != basis {
        gaps.push("the store is not the basis".to_owned());
    }
    if run.proof.basis().0 != run.basis_before.0 {
        gaps.push("the state root moved".to_owned());
    }
    gaps
}

/// The `Replacement` input type's bound, `Bytes<max=4201>` in
/// `edict/replace-range/rope/src/Build.edict`: the v1 envelope's
/// replacement limit, expressed in the operation's input type.
const MAX_REPLACEMENT_BYTES: usize = 4201;

/// Echo's refusal of an invocation input that does not decode as the
/// operation's input type. No program code runs and nothing is written.
const INPUT_DECODE_REFUSAL: &str = "BoundedRead(Evaluation(InvalidInput))";

/// DL-0159 (jedit#462 ruling): a row whose specified refusal is
/// `ResourceLimitExceeded` at `envelope` because its replacement exceeds the
/// input type's bound is refused earlier, at Echo's input decode. That is the
/// executable boundary of the same envelope, ahead of the authored check
/// order, like Echo admission. Any other row keeps its authored refusal.
fn refused_at_input_decode(case: &Case, edit: &Edit) -> bool {
    let expected = &case.case["expected"];
    expected["typedOutcome"] == "ResourceLimitExceeded"
        && expected["decidingCheck"] == "envelope"
        && edit.replacement.len() > MAX_REPLACEMENT_BYTES
}

/// The typed outcome an evaluation refusal names: the `text.` reason kind
/// of an authored obstruction, and nothing else.
fn typed_outcome(detail: &str) -> Option<String> {
    let rest = detail.strip_prefix("AuthoredObstruction { reason_kind: \"text.")?;
    Some(rest[..rest.find('"')?].to_owned())
}

/// A fresh host on the row's WAL must reach the same store, basis and
/// receipt, and an idle Tick must not change them.
fn restart(case: &Case, wal: &std::path::Path, run: Run, after: &Snapshot) -> Vec<String> {
    let basis = run.proof.basis();
    let receipt = run.outcome.clone();
    drop(run.proof);
    let mut fresh = open(case, Some(wal), false);
    let mut gaps = Vec::new();
    if fresh
        .host
        .echo_operation_action_outcome_v1(&run.submission)
        .cloned()
        != receipt
    {
        gaps.push("restart: the receipt differs".to_owned());
    }
    if fresh.basis() != basis || snapshot(&fresh.store()) != *after {
        gaps.push("restart: the recovered state differs".to_owned());
    }
    fresh.host.tick_once().expect("an idle Tick");
    if fresh.basis() != basis || snapshot(&fresh.store()) != *after {
        gaps.push("restart: an idle Tick changed the state".to_owned());
    }
    gaps
}

fn row(name: &str) -> Vec<String> {
    row_with(name, |_| {})
}

/// The row's checks over the outcome of its edit after `change`.
fn row_with(name: &str, change: impl FnOnce(&mut Edit)) -> Vec<String> {
    let case = case(name);
    let dir = tempfile::tempdir().unwrap();
    let basis = snapshot(&case.store());
    let mut edit = case.edit();
    change(&mut edit);
    let run = run(&case, dir.path(), &edit);
    let after = snapshot(&run.proof.store());
    let mut gaps = if case.case["expected"]["posture"] == "committed" {
        committed(&case, &run, &basis, &after)
    } else {
        obstructed(&case, &edit, &run, &basis, &after)
    };
    gaps.extend(restart(&case, dir.path(), run, &after));
    gaps
}

/// Rows whose consequence does not discharge today, with the observed
/// refusal and where the gap is routed. A listed row is a gap, never a pass:
/// the test fails if one starts passing (update the register) or a passing
/// row regresses.
const GAPS: &[(&str, &str)] = &[];

/// Runs `entries` through [`row`] against a gap register and returns the
/// passing count, the count run, and every difference from the register.
fn run_register(entries: &[Value], register: &[(&str, &str)], label: &str) -> Vec<String> {
    let only = std::env::var("JIM_ROWS_ONLY").ok();
    let (mut passing, mut ran, mut unexpected) = (0, 0, Vec::new());
    for entry in entries {
        let name = entry["id"].as_str().unwrap();
        if only.as_deref().is_some_and(|only| only != name) {
            continue;
        }
        ran += 1;
        let gaps = row(name);
        let known = register.iter().find(|(gap, _)| *gap == name);
        if gaps.is_empty() {
            passing += 1;
            println!("ROW PASS {name}");
        } else {
            println!("ROW GAP  {name}: {}", gaps.join("; "));
        }
        match (known, gaps.is_empty()) {
            (None, true) => {}
            (Some((_, observed)), false) if gaps.iter().any(|gap| gap.contains(observed)) => {}
            (Some(_), true) => {
                unexpected.push(format!("{name} now passes; remove it from its register"))
            }
            _ => unexpected.push(format!("{name}: {}", gaps.join("; "))),
        }
    }
    assert!(ran > 0, "JIM_ROWS_ONLY={only:?} selects no retained row");
    println!(
        "ROWS {label} passing {passing}/{ran}; registered gaps {}",
        ran - passing
    );
    unexpected
}

#[test]
fn every_retained_row_discharges_through_tick_once() {
    let fixtures: Value = serde_json::from_str(FIXTURES).unwrap();
    let rows = fixtures["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 40, "the register retains 40 cases");
    let unexpected = run_register(rows, GAPS, "retained");
    assert!(
        unexpected.is_empty(),
        "rows differ from the register: {unexpected:#?}"
    );
}

/// Additions whose consequence does not discharge today; same rules as
/// [`GAPS`].
const ADDITION_GAPS: &[(&str, &str)] = &[];

/// The decode boundary precedes the authored check order: an over-envelope
/// replacement against a stale basis is still refused at input decode, not
/// as `BasisNotCanonical` (DL-0159, Input-decode boundary).
#[test]
fn an_over_envelope_replacement_on_a_stale_basis_refuses_at_input_decode() {
    let gaps = row_with("constructor-8193-bytes", |edit| {
        edit.basis_head = NodeId([0x55; 32]);
    });
    assert!(gaps.is_empty(), "{gaps:#?}");
}

/// The runner's replacement bound matches the authored source's input type.
/// It reads `Build.edict`, not the pinned lawpack Echo enforces; a source
/// change without a republish fails here, which is the safe direction.
#[test]
fn the_decode_boundary_is_the_authored_replacement_type() {
    let build = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../edict/replace-range/rope/src/Build.edict"
    ));
    let declared = format!("type Replacement = Bytes<max={MAX_REPLACEMENT_BYTES}>;");
    assert!(
        build.lines().any(|line| line.trim() == declared),
        "Build.edict no longer declares {declared}"
    );
}

/// Calibration of the selection rule: only a `ResourceLimitExceeded` row at
/// `envelope` whose replacement exceeds the bound expects the decode
/// refusal; the same row at the bound, and any other obstruction, still
/// needs its authored typed outcome.
#[test]
fn an_over_envelope_row_refuses_at_input_decode_only() {
    let over = case("constructor-8193-bytes");
    let edit = over.edit();
    assert!(refused_at_input_decode(&over, &edit));
    let mut short = over.edit();
    short.replacement.truncate(MAX_REPLACEMENT_BYTES);
    assert!(!refused_at_input_decode(&over, &short));
    let stale = case("stale-basis");
    assert!(!refused_at_input_decode(&stale, &stale.edit()));
}

/// Every schema-2 addition runs through the same Tick checks as the retained
/// rows, so an addition's typed outcome cannot drift from the program
/// (jedit#461).
#[test]
fn every_addition_discharges_through_tick_once() {
    let fixtures: Value = serde_json::from_str(FIXTURES).unwrap();
    let additions = fixtures["additions"].as_array().unwrap();
    assert!(!additions.is_empty(), "the register has additions");
    let unexpected = run_register(additions, ADDITION_GAPS, "additions");
    assert!(
        unexpected.is_empty(),
        "additions differ from the register: {unexpected:#?}"
    );
}

// Calibration: a different but valid edit must fail the row, so the checks
// observe the consequence rather than pass whatever commits.

#[test]
fn a_committed_row_refuses_a_different_replacement() {
    let gaps = row_with("middle-ascii-insert", |edit| {
        edit.replacement = b"XZ".to_vec()
    });
    for check in [
        "canonical head",
        "created Leaf",
        "written nodes",
        "reachable",
        "read-back text",
    ] {
        assert!(
            gaps.iter().any(|gap| gap.contains(check)),
            "{check} is checked: {gaps:#?}"
        );
    }
}

#[test]
fn a_committed_row_refuses_an_edit_at_another_position() {
    let gaps = row_with("cross-leaf-rebalance", |edit| edit.start -= 1);
    assert!(
        gaps.iter().any(|gap| gap.contains("canonical head")),
        "{gaps:#?}"
    );
    assert!(
        gaps.iter().any(|gap| gap.contains("read-back text")),
        "{gaps:#?}"
    );
}

#[test]
fn an_obstructed_row_refuses_an_edit_that_commits() {
    let gaps = row_with("reversed-range", |edit| {
        std::mem::swap(&mut edit.start, &mut edit.end)
    });
    assert!(
        gaps.iter()
            .any(|gap| gap.contains("not an evaluation refusal")),
        "{gaps:#?}"
    );
    assert!(
        gaps.iter()
            .any(|gap| gap.contains("the store is not the basis")),
        "{gaps:#?}"
    );
    assert!(
        gaps.iter().any(|gap| gap.contains("the state root moved")),
        "{gaps:#?}"
    );
}

#[test]
fn an_obstructed_row_refuses_another_typed_outcome() {
    // An out-of-bounds range where the register expects RangeOrderInvalid.
    let gaps = row_with("reversed-range", |edit| {
        edit.start = 1 << 40;
        edit.end = 1 << 40;
    });
    assert!(
        gaps.iter()
            .any(|gap| gap.contains("does not name RangeOrderInvalid")),
        "{gaps:#?}"
    );
}

#[test]
fn every_obstructed_row_stops_at_its_boundary_stage() {
    let fixtures: Value = serde_json::from_str(FIXTURES).unwrap();
    let mut unexpected = Vec::new();
    for entry in fixtures["rows"].as_array().unwrap() {
        if entry["expected"]["posture"] == "committed" {
            continue;
        }
        let name = entry["id"].as_str().unwrap();
        let deciding = entry["expected"]["decidingCheck"].as_str().unwrap();
        let gaps = boundary_gaps(name, deciding);
        println!(
            "BOUNDARY {name} {deciding}: {}",
            if gaps.is_empty() {
                "ok".to_owned()
            } else {
                gaps.join("; ")
            }
        );
        if !gaps.is_empty() {
            unexpected.push(format!("{name}: {}", gaps.join("; ")));
        }
    }
    assert!(unexpected.is_empty(), "{unexpected:#?}");
}

// Calibration: naming the wrong stage turns a row red, both ways.
#[test]
fn a_boundary_from_the_wrong_stage_is_refused() {
    assert!(boundary_gaps("out-of-bounds-range", "range-order")
        .iter()
        .any(|gap| gap.contains("decides before the Head")),);
    assert!(boundary_gaps("reversed-range", "range-bounds")
        .iter()
        .any(|gap| gap.contains("decides after the Head")),);
}

// jedit#453 counterpart: the checked `lineBreaks + 1` of the new Head, at
// u64::MAX, through the authored program and Echo's Tick. The sibling claims
// u64::MAX - 1 line breaks and the edit inserts one more, so the new root
// holds u64::MAX and the head line count overflows: ArithmeticOverflow, after
// the Head was read (the counters check is after head-decode).
#[test]
fn the_head_line_count_counter_overflows_at_u64_max() {
    let name = "new-head-line-count-overflow";
    let case = case(name);
    assert_eq!(case.case["expected"]["typedOutcome"], "ArithmeticOverflow");
    assert_eq!(case.case["expected"]["decidingCheck"], "counters");
    let gaps = row(name);
    assert!(gaps.is_empty(), "{gaps:#?}");
    let gaps = boundary_gaps(name, "counters");
    assert!(gaps.is_empty(), "{gaps:#?}");
}

/// The payload bytes of an authored obstruction's refusal detail.
fn obstruction_payload(detail: &str) -> Option<Vec<u8>> {
    let rest = detail.split_once("payload: [")?.1;
    let list = &rest[..rest.find(']')?];
    if list.trim().is_empty() {
        return Some(Vec::new());
    }
    list.split(',')
        .map(|byte| byte.trim().parse().ok())
        .collect()
}

/// The canonical encoding of the `jedit.text@2.Decided` payload
/// `{ check: <name> }`: a one-entry map from the text key `check` to the
/// check's ASCII name as bytes.
fn decided_payload(check: &str) -> Vec<u8> {
    let mut payload = vec![0xa1, 0x65];
    payload.extend_from_slice(b"check");
    let length = u8::try_from(check.len()).unwrap();
    assert!(length < 24, "check names are short");
    payload.push(0x40 | length);
    payload.extend_from_slice(check.as_bytes());
    payload
}

/// Every obstructed row's refusal names its deciding check in the payload,
/// so checks that share a stage are told apart in the receipt (jedit#460).
/// Over-envelope rows refused at input decode carry no authored refusal.
#[test]
fn every_obstructed_row_names_its_deciding_check() {
    let fixtures: Value = serde_json::from_str(FIXTURES).unwrap();
    let entries = fixtures["rows"]
        .as_array()
        .unwrap()
        .iter()
        .chain(fixtures["additions"].as_array().unwrap());
    let mut wrong = Vec::new();
    for entry in entries {
        let name = entry["id"].as_str().unwrap();
        let expected = &entry["expected"];
        if expected["posture"] == "committed" || ADDITION_GAPS.iter().any(|(gap, _)| *gap == name) {
            continue;
        }
        let check = expected["decidingCheck"].as_str().unwrap();
        let case = case(name);
        let edit = case.edit();
        // Refused at Echo's input decode before any program code runs (the
        // #462 ruling), so there is no authored refusal to carry a payload;
        // the row runner holds these rows to that decode refusal.
        if refused_at_input_decode(&case, &edit) {
            continue;
        }
        let dir = tempfile::tempdir().unwrap();
        let run = run(&case, dir.path(), &edit);
        let payload = match &run.outcome {
            Some(EchoOperationActionOutcomeV1::Effect(result)) => match result.arm() {
                warp_core::EchoOperationEffectArmV1::EvaluationRefused(refusal) => {
                    obstruction_payload(refusal.detail())
                }
                _ => None,
            },
            _ => None,
        };
        if payload.as_deref() != Some(decided_payload(check).as_slice()) {
            wrong.push(format!("{name}: expected {check}, payload {payload:?}"));
        }
    }
    assert!(
        wrong.is_empty(),
        "rows whose payload does not name the deciding check: {wrong:#?}"
    );
}

// Calibration: an existing node whose type changes is a store problem, even
// with its atom unchanged.
#[test]
fn a_changed_node_type_is_a_problem() {
    let case = case("middle-ascii-insert");
    let before = snapshot(&case.store());
    let mut after = before.clone();
    let (id, entry) = after.nodes.iter_mut().next().unwrap();
    entry.0 = [0xee; 32];
    let id = *id;
    let (_, atoms, _, problems) = written(&before, &after);
    assert!(!atoms.contains(&id), "the atom is unchanged");
    assert!(
        problems
            .iter()
            .any(|problem| problem.contains("changed type")),
        "{problems:#?}"
    );
}

/// The refusal a reversed-range edit gets through `tick_once` when its valid
/// ASCII replacement is `len` bytes, and the problems with its consequence:
/// the store must be the basis, the state root must not move, and a fresh
/// host on the WAL must agree on the receipt and state.
fn reversed_range_with_replacement(len: usize) -> (String, Vec<String>) {
    let case = case("reversed-range");
    let dir = tempfile::tempdir().unwrap();
    let basis = snapshot(&case.store());
    let mut edit = case.edit();
    assert!(edit.start > edit.end, "the row's range is reversed");
    edit.replacement = vec![b'a'; len];
    let run = run(&case, dir.path(), &edit);
    let after = snapshot(&run.proof.store());
    let detail = match &run.outcome {
        Some(EchoOperationActionOutcomeV1::Effect(result)) => match result.arm() {
            warp_core::EchoOperationEffectArmV1::EvaluationRefused(refusal)
                if refusal.stage()
                    == warp_core::EchoOperationEffectEvaluationStageV1::Evaluation =>
            {
                refusal.detail().to_owned()
            }
            arm => panic!("receipt is not an evaluation refusal: {arm:?}"),
        },
        other => panic!("no effect receipt: {other:?}"),
    };
    let mut gaps = Vec::new();
    if after != basis {
        gaps.push("the store is not the basis".to_owned());
    }
    if run.proof.basis().0 != run.basis_before.0 {
        gaps.push("the state root moved".to_owned());
    }
    gaps.extend(restart(&case, dir.path(), run, &after));
    (detail, gaps)
}

/// jedit#483 (codex amendment on jedit#462): the decode boundary sits
/// exactly at the input type's bound, through Echo's Tick and on a canonical
/// basis. At 4,201 bytes the replacement decodes and the program refuses the
/// reversed range; at 4,202 it never decodes. Neither moves the state.
#[test]
fn a_reversed_range_refuses_by_range_at_the_cap_and_at_decode_past_it() {
    let (at_cap, gaps) = reversed_range_with_replacement(MAX_REPLACEMENT_BYTES);
    assert_eq!(
        typed_outcome(&at_cap).as_deref(),
        Some("RangeOrderInvalid"),
        "{at_cap}"
    );
    assert!(gaps.is_empty(), "{gaps:#?}");
    let (past_cap, gaps) = reversed_range_with_replacement(MAX_REPLACEMENT_BYTES + 1);
    assert_eq!(past_cap, INPUT_DECODE_REFUSAL);
    assert!(gaps.is_empty(), "{gaps:#?}");
}
