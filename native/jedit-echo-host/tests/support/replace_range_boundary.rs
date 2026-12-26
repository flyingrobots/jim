// Shared by tests/replace_range_rows.rs through include!: the frame that
// observes where an obstructed row's evaluation stopped (jedit#454).

// The rejecting boundary (jedit#454). The refusal receipt names the typed
// outcome only, and the program reads the rope from its input, so Echo's
// read footprint can tell one boundary apart: whether evaluation stopped
// before it read the basis Head. This is conformance evidence from a frame
// with the Tick's own aperture, edge types, budget and limits, tied to the
// Tick by the same refusal; it does not name checks that share the stage.

/// Checks that decide before the Head is read (`outcomes.mts` CHECK_ORDER).
const BEFORE_HEAD: &[&str] = &[
    "buffer-presence",
    "buffer-decode",
    "basis",
    "range-order",
    "replacement",
    "envelope",
];

/// Evaluates the row's edit in a frame with the Tick's parameters and
/// returns the refusal and the nodes the program read.
fn frame_reads(case: &Case) -> (String, BTreeSet<Hash>) {
    let mut proof = open(case, None, false);
    let d = declared();
    let absent = case.ty("nodeTypes", "Buffer");
    let policy =
        EchoOperationAdmissionPolicy::exact(d.identity, &d.coordinate, d.authority, d.budget)
            .with_effect_host_policy(EchoOperationEffectHostPolicyV1::new(
                MAX_RANGE_EDGES,
                absent,
                limits(),
            ));
    let admitted = proof
        .host
        .admit_echo_operation_package(&policy, PACKAGE.to_vec())
        .unwrap();
    let installed = proof
        .host
        .install_admitted_echo_operation_package(admitted)
        .unwrap();
    let program = installed.program().as_effect_program().unwrap().clone();
    let input = case.input(
        &format!("{}/boundary", case.name),
        &case.store(),
        &case.edit(),
    );
    let keys = warp_core::edict_effects::EffectKeyDeclaration::from_canonical_bytes(
        program.effect_profile().unwrap().declaration_bytes(),
    )
    .unwrap()
    .select(&input)
    .unwrap();
    let parent = proof
        .host
        .echo_operation_evaluation_basis_v1(proof.head, Proof::application(&input))
        .unwrap();
    let mut frame = proof
        .host
        .effect_evaluation_frame_v1(
            parent,
            &keys.range_edge_types(),
            MAX_RANGE_EDGES,
            d.budget,
            limits(),
        )
        .unwrap()
        .with_footprint_law(program.footprint_law().clone())
        .unwrap();
    let refusal = match frame.evaluate_effect(&program, &input, &keys.node_aperture(absent)) {
        Ok(_) => "committed".to_owned(),
        Err(error) => format!("{error:?}"),
    };
    let image = frame.into_read_set_image(16 << 20).unwrap();
    let view = warp_core::edict_effects::EffectReadSetView::parse(image.as_bytes()).unwrap();
    let nodes = view
        .rows()
        .iter()
        .filter(|row| row.slot.class == 0)
        .map(|row| row.slot.local_id)
        .collect();
    (refusal, nodes)
}

/// The reasons the program's reads disagree with `deciding` as the row's
/// rejecting boundary.
fn boundary_gaps(name: &str, deciding: &str) -> Vec<String> {
    let case = case(name);
    let expected = &case.case["expected"];
    let (refusal, nodes) = frame_reads(&case);
    let mut gaps = Vec::new();
    if typed_outcome(&refusal).as_deref() != expected["typedOutcome"].as_str() {
        gaps.push(format!("frame refusal {refusal}"));
    }
    let head = id(&case.case["invocation"]["basisHeadId"]);
    let recorded = ids(&expected["readSet"]["nodes"]);
    if !nodes.is_subset(&recorded) {
        gaps.push("the program read a node outside the recorded read set".to_owned());
    }
    match (BEFORE_HEAD.contains(&deciding), nodes.contains(&head)) {
        (true, true) => gaps.push(format!(
            "{deciding} decides before the Head, but it was read"
        )),
        (false, false) => gaps.push(format!(
            "{deciding} decides after the Head, but it was not read"
        )),
        _ => {}
    }
    gaps
}
