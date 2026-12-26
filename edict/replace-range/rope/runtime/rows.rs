// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
//! The schema-2 row runner (#296). It runs the locked ReplaceRange package
//! over every runtime case and writes one observation per case for
//! tests/run-rows.mjs to judge. It needs a package that Echo admits; until
//! then it refuses to run rather than pass.
mod cases;
mod runner;

use echo_edict_canonical::{encode_canonical_cbor_v1 as encode, CanonicalValueV1 as Value};
use runner::{run, Case, Grants, Observation, PackageUnderTest};
use serde_json::{json, Value as Json};
use std::{env, fs};
use warp_core::edict_effects::EffectMutation;
use warp_core::edict_pure::EvaluationLimits;
use warp_core::{NodeId, TypeId};

// The frame limits of Jim's Tick host policy
// (native/jedit-echo-host/tests/support/replace_range_tick_harness.rs).
const FRAME_STEPS: u64 = 1 << 29;
const EFFECT_ALLOCATION_CEILING: u64 = 256 * 1024 * 1024;
const MAX_RANGE_EDGES: u64 = 256;
const SLOT_NODE: u8 = 0;
const SLOT_RANGE: u8 = 3;

fn hex32(bytes: &[u8]) -> String {
    hex::encode(bytes)
}

fn input(fields: &Json) -> Vec<u8> {
    // The case carries the exact canonical input, with Jim's edit schedule (jedit#432).
    if let Some(encoded) = fields["inputHex"].as_str() {
        let bytes = hex::decode(encoded).expect("input hex");
        let value = echo_edict_canonical::decode_canonical_cbor_v1(&bytes).expect("canonical input");
        assert_eq!(echo_edict_canonical::encode_canonical_cbor_v1(&value).expect("input"), bytes, "input is canonical");
        return bytes;
    }
    let text = |key: &str| fields[key].as_str().expect("input field").to_owned();
    let integer = |key: &str| Value::Integer(text(key).parse::<u64>().expect("u64 field").into());
    encode(&Value::Map(vec![
        (Value::Text("warpId".into()), Value::Bytes(cases::id(&text("warpId")).to_vec())),
        (Value::Text("bufferId".into()), Value::Bytes(cases::id(&text("bufferId")).to_vec())),
        (Value::Text("basisHeadId".into()), Value::Bytes(cases::id(&text("basisHeadId")).to_vec())),
        (Value::Text("startByte".into()), integer("startByte")),
        (Value::Text("endByte".into()), integer("endByte")),
        (
            Value::Text("replacement".into()),
            Value::Bytes(hex::decode(text("replacementHex")).expect("replacement hex")),
        ),
    ]))
    .expect("canonical input")
}

fn effect(mutation: &EffectMutation) -> Json {
    match mutation {
        EffectMutation::EnsureNode { node, ty, atom } | EffectMutation::CreateNode { node, ty, atom } => json!({
            "kind": "EnsureNode", "node": hex32(&node.local_id.0), "nodeType": hex32(&ty.0),
            "atomType": hex32(&atom.type_id.0), "atomHex": hex::encode(&atom.bytes),
        }),
        EffectMutation::ReplaceAtom { node, expected, atom } => json!({
            "kind": "ReplaceAtom", "node": hex32(&node.local_id.0), "expectedAtomDigest": hex32(expected),
            "atomType": hex32(&atom.type_id.0), "atomHex": hex::encode(&atom.bytes),
        }),
        EffectMutation::EnsureEdge { edge, from, to, ty } => json!({
            "kind": "EnsureEdge", "edge": hex32(&edge.local_id.0), "from": hex32(&from.0),
            "edgeType": hex32(&ty.0), "to": hex32(&to.0),
        }),
        EffectMutation::ReplaceEdge { edge, expected_to, to } => json!({
            "kind": "ReplaceEdge", "edge": hex32(&edge.local_id.0), "expectedTo": hex32(&expected_to.0),
            "to": hex32(&to.0),
        }),
    }
}

/// The frame's read grants, derived from the installed package's
/// `key_declaration` as Echo's Tick derives them (jedit#445): the Buffer's
/// type is the absent-node type, and `withhold` drops one declared range
/// edge type for the negative case.
fn grants(buffer_type: TypeId, withhold: Option<TypeId>) -> Grants {
    Grants::Declared { absent_node_type: buffer_type, withhold }
}

/// The case's graph and input, run under its grants; `None` when it has no
/// Buffer node to root the graph.
fn execute(case: &Json, package: &PackageUnderTest, withhold: Option<TypeId>) -> Option<Observation> {
    let loaded = cases::load(&case.to_string());
    let typed_input = input(&loaded.input);
    let buffer = NodeId(cases::id(case["input"]["bufferId"].as_str().expect("bufferId")));
    let buffer_type = loaded.nodes.iter().find(|node| node.id == buffer).map(|node| node.ty)?;
    let runtime_case = Case {
        warp: loaded.warp,
        root: buffer,
        nodes: loaded.nodes,
        edges: loaded.edges,
        grants: grants(buffer_type, withhold),
        max_edge_scans: MAX_RANGE_EDGES,
        input: typed_input,
    };
    Some(run(&runtime_case, package))
}

/// The negative case (jedit#445): the first committing case, rerun with one
/// edge type it read withheld from its grants, must refuse as Tick does.
fn withheld_grant_refuses(all: &[Json], package: &PackageUnderTest) {
    let (case, withheld) = all
        .iter()
        .find_map(|case| {
            let observation = execute(case, package, None)?;
            observation.output.as_ref().ok()?;
            let read = observation.reads.iter().find(|(class, _, _)| *class == SLOT_RANGE)?.2;
            Some((case, TypeId(read)))
        })
        .expect("a committing case that reads an outgoing range");
    let refused = execute(case, package, Some(withheld)).expect("executed");
    assert_eq!(
        refused.output.as_ref().map(|_| ()).map_err(|error| format!("{error:?}")),
        Err("Read(FootprintLawViolation)".to_owned()),
        "case {} without its {} range grant",
        case["id"],
        hex32(&withheld.0)
    );
    println!("JEDIT_ROPE_WITHHELD_GRANT_REFUSED {} {}", case["id"], hex32(&withheld.0));
}

fn observe(case: &Json, package: &PackageUnderTest) -> Json {
    let Some(observation) = execute(case, package, None) else {
        // A missing Buffer is decided by the program's own read; root the graph elsewhere.
        return json!({ "id": case["id"], "executed": false, "reason": "no Buffer node to root the case" });
    };
    // The frame's range grants must be the package key_declaration's (jedit#445).
    assert_eq!(
        Some(&observation.granted_edge_types),
        observation.declared_edge_types.as_ref(),
        "case {}: range grants differ from the package key_declaration",
        case["id"]
    );
    let names: std::collections::BTreeMap<String, String> = case["edgeTypeNames"]
        .as_object()
        .map(|names| names.iter().map(|(id, name)| (id.clone(), name.as_str().unwrap_or("").to_owned())).collect())
        .unwrap_or_default();
    let nodes: Vec<String> = observation
        .reads
        .iter()
        .filter(|(class, _, _)| *class == SLOT_NODE)
        .map(|(_, id, _)| hex32(id))
        .collect();
    let ranges: Vec<Json> = observation
        .reads
        .iter()
        .filter(|(class, _, _)| *class == SLOT_RANGE)
        .map(|(_, id, ty)| json!({ "from": hex32(id), "type": names.get(&hex32(ty)).cloned().unwrap_or(hex32(ty)) }))
        .collect();
    json!({
        "id": case["id"],
        "executed": true,
        "output": match &observation.output { Ok(bytes) => json!(hex::encode(bytes)), Err(error) => json!(format!("{error:?}")) },
        "effects": observation.mutations.iter().map(effect).collect::<Vec<_>>(),
        "readSet": { "nodes": nodes, "edgeRanges": ranges },
        "derivedOperations": observation.derived_ops.map(|ops| match ops { Ok(count) => json!(count), Err(error) => json!(error) }),
    })
}

/// What the package declares: its operation coordinate, authority profile
/// identity and budget ceiling, which the exact policy names.
fn declared(package: &[u8]) -> (String, [u8; 32], (u64, u64, u64)) {
    let value = echo_edict_canonical::decode_canonical_cbor_v1(package).expect("canonical package");
    let field = |value: &Value, key: &str| -> Value {
        let Value::Map(fields) = value else { panic!("package map") };
        fields
            .iter()
            .find(|(name, _)| *name == Value::Text(key.into()))
            .map(|(_, value)| value.clone())
            .unwrap_or_else(|| panic!("package field {key}"))
    };
    let integer = |value: Value| match value {
        Value::Integer(n) => u64::try_from(n).expect("u64"),
        _ => panic!("integer"),
    };
    let Value::Text(operation) = field(&value, "operation_coordinate") else { panic!("coordinate") };
    let Value::Bytes(authority) = field(&value, "authority_profile_identity") else { panic!("authority") };
    let ceiling = field(&value, "budget_ceiling");
    (
        operation,
        authority.try_into().expect("32-byte authority"),
        (
            integer(field(&ceiling, "steps")),
            integer(field(&ceiling, "read_bytes")),
            integer(field(&ceiling, "write_bytes")),
        ),
    )
}

#[test]
#[ignore = "needs an admitted ReplaceRange package; run through tests/run-rows.mjs"]
fn every_runtime_case_runs_against_the_locked_package() {
    let (Ok(package_path), Ok(pin), Ok(cases_path), Ok(out)) = (
        env::var("JEDIT_ROPE_PACKAGE"),
        env::var("JEDIT_ROPE_PACKAGE_PIN"),
        env::var("JEDIT_ROPE_CASES"),
        env::var("JEDIT_ROPE_OBSERVATIONS"),
    ) else {
        panic!("the row runner needs JEDIT_ROPE_PACKAGE, _PACKAGE_PIN, _CASES and _OBSERVATIONS");
    };
    let bytes = fs::read(package_path).expect("package");
    let (operation, authority, budget) = declared(&bytes);
    let package = PackageUnderTest {
        bytes,
        pin: cases::id(&pin),
        operation,
        authority,
        budget,
        delegated: budget,
        limits: EvaluationLimits {
            max_package_bytes: 4_194_304,
            max_input_bytes: 65_536,
            max_steps: FRAME_STEPS,
            max_allocated_bytes: EFFECT_ALLOCATION_CEILING,
            max_output_bytes: 4096,
        },
    };
    let all: Vec<Json> = serde_json::from_str(&fs::read_to_string(cases_path).expect("cases")).expect("cases json");
    let observations: Vec<Json> = all.iter().map(|case| observe(case, &package)).collect();
    withheld_grant_refuses(&all, &package);
    fs::write(out, serde_json::to_string_pretty(&observations).expect("observations")).expect("write");
    println!("JEDIT_ROPE_ROWS_OBSERVED {}", observations.len());
}
