// Shared by the tick, row and negative tests through include!: the Echo host that
// admits, submits, ticks and checks a ReplaceRange edit.

/// A host whose worldline holds the case's rope. With `wal`, the filesystem
/// WAL at that path is opened (and recovered) first. With `install`, the
/// package is admitted and installed; a recovering host leaves that to the
/// WAL.
fn open(case: &Case, wal: Option<&std::path::Path>, install: bool) -> Proof {
    let store = case.store();
    let root = case.root();
    let head = WriterHeadKey {
        worldline_id: WorldlineId::from_bytes(hash(
            b"jim.replace-range.worldline\0",
            case.name.as_bytes(),
        )),
        head_id: make_head_id("jim.replace-range.writer"),
    };
    let mut runtime = WorldlineRuntime::new();
    runtime
        .register_worldline(
            head.worldline_id,
            WorldlineState::from_root_store(store.clone(), root).unwrap(),
        )
        .unwrap();
    runtime
        .register_writer_head(WriterHead::with_routing(
            head,
            PlaybackMode::Play,
            InboxPolicy::AcceptAll,
            None,
            true,
        ))
        .unwrap();
    let engine = EngineBuilder::new(store, root).workers(1).build();
    let mut host = TrustedRuntimeHost::new(runtime, engine).expect("host");
    if let Some(path) = wal {
        host.enable_runtime_wal(warp_core::TrustedRuntimeWalConfig::filesystem(path))
            .expect("WAL");
    }
    let declared = declared();
    if install {
        time(&case.name, "admission-preparation-cold", || {
            let policy = EchoOperationAdmissionPolicy::exact(
                declared.identity,
                &declared.coordinate,
                declared.authority,
                declared.budget,
            )
            .with_effect_host_policy(EchoOperationEffectHostPolicyV1::new(
                MAX_RANGE_EDGES,
                // A missing node is typed as what the program reads it as: the
                // Buffer, the only node it reads by id (readAtom). A type the
                // footprint law does not list turns absence into
                // Read(FootprintLawViolation) instead of FactMissing (#451).
                case.ty("nodeTypes", "Buffer"),
                limits(),
            ));
            let admitted = host
                .admit_echo_operation_package(&policy, PACKAGE.to_vec())
                .unwrap_or_else(|e| panic!("FIRST FAILURE admission: {e:?}"));
            host.install_admitted_echo_operation_package(admitted)
                .unwrap_or_else(|e| panic!("FIRST FAILURE installation: {e:?}"))
        });
    }
    host.install_echo_operation_action_admission_policy_v1(
        EchoOperationInvocationAdmissionPolicy::new(declared.authority, GRANT, declared.budget),
    );
    Proof {
        host,
        head,
        declared,
        wal: wal.is_some(),
    }
}

/// What a fresh process sees of a worldline: state root, commit id and tick.
type Basis = (Hash, Hash, u64);

impl Proof {
    fn application(input: &[u8]) -> EchoOperationApplicationBasisV1 {
        EchoOperationApplicationBasisV1::new(
            hash(
                b"echo:operation-profile:v1\0",
                b"echo.operation.basis.edict-effect/v1",
            ),
            hash(b"echo:operation-edict-effect-basis:v1\0", input),
        )
    }

    fn basis(&self) -> Basis {
        let basis = self
            .host
            .echo_operation_evaluation_basis_v1(self.head, Self::application(b""))
            .expect("basis");
        (
            basis.state_root(),
            basis.commit_id(),
            basis.worldline_tick().as_u64(),
        )
    }

    fn invocation(&self, input: &[u8]) -> Vec<u8> {
        let basis = self
            .host
            .echo_operation_evaluation_basis_v1(self.head, Self::application(input))
            .expect("basis");
        let app = basis.application_basis();
        let budget = self.declared.budget;
        // A package without an effect profile admits no semantic budget, so
        // `JIM_436_NO_SEMANTIC_BUDGET` probes the next phase without one.
        let semantic = std::env::var_os("JIM_436_NO_SEMANTIC_BUDGET").is_none();
        let mut fields = vec![
            ("schema", t("echo.operation-invocation/v1")),
            ("kind", t("edict-effect-program/v1")),
            ("package_id", b(self.declared.identity)),
            ("operation_coordinate", t(&self.declared.coordinate)),
            ("authority_grant_identity", b(GRANT)),
            (
                "delegated_budget",
                map(vec![
                    ("steps", V::Integer(budget.steps().into())),
                    ("read_bytes", V::Integer(budget.read_bytes().into())),
                    ("write_bytes", V::Integer(budget.write_bytes().into())),
                ]),
            ),
            ("application_input_bytes", V::Bytes(input.to_vec())),
            (
                "evaluation_basis",
                map(vec![
                    ("worldline_id", b(self.head.worldline_id.as_bytes())),
                    ("head_id", b(self.head.head_id.as_bytes())),
                    (
                        "worldline_tick",
                        V::Integer(basis.worldline_tick().as_u64().into()),
                    ),
                    (
                        "commit_global_tick",
                        basis
                            .commit_global_tick()
                            .map_or(V::Null, |tick| V::Integer(tick.as_u64().into())),
                    ),
                    ("state_root", b(basis.state_root())),
                    ("commit_id", b(basis.commit_id())),
                    (
                        "application_basis_schema_identity",
                        b(app.schema_identity()),
                    ),
                    ("application_basis_value_identity", b(app.value_identity())),
                ]),
            ),
        ];
        if semantic {
            fields.push((
                "semantic_budget",
                map(vec![
                    ("tariff", t(TARIFF)),
                    ("units", V::Integer(self.declared.semantic_units.into())),
                ]),
            ));
        }
        encode(&map(fields)).unwrap()
    }

    /// Submit the edit as an Action; on a WAL host, acceptance is durable
    /// when this returns.
    fn accept(&mut self, label: &str, input: &[u8]) -> Hash {
        let bytes = self.invocation(input);
        if let Err(error) = self.host.admit_echo_operation_invocation(
            &EchoOperationInvocationAdmissionPolicy::new(
                self.declared.authority,
                GRANT,
                self.declared.budget,
            ),
            &bytes,
        ) {
            println!("INVOCATION-ADMISSION {label} {error:?}");
        }
        let envelope = warp_core::echo_operation_action_envelope_v1(
            IngressTarget::ExactHead { key: self.head },
            bytes,
        )
        .expect("Action envelope");
        time(label, "submission", || {
            if self.wal {
                self.host
                    .app()
                    .submit_intent_with_runtime_wal_ack(envelope)
                    .expect("durably submitted")
                    .submission_id
            } else {
                self.host
                    .app()
                    .submit_intent(envelope)
                    .expect("submitted")
                    .submission_id
            }
        })
    }

    fn tick(&mut self, label: &str) {
        time(label, "tick-evaluation-settlement", || {
            self.host.tick_once().expect("tick_once")
        });
    }

    fn submit(&mut self, label: &str, input: &[u8]) -> Hash {
        let id = self.accept(label, input);
        self.tick(label);
        id
    }

    fn store(&self) -> GraphStore {
        let state = self
            .host
            .runtime()
            .worldlines()
            .get(&self.head.worldline_id)
            .unwrap()
            .state();
        state.store(&state.root().warp_id).unwrap().clone()
    }

    /// Internal consistency only: the Action committed, and its receipt's
    /// commit id is Echo's history tip. Says nothing about the text.
    fn assert_receipt(&self, label: &str, submission: &Hash) -> EchoOperationActionOutcomeV1 {
        let outcome = self.host.echo_operation_action_outcome_v1(submission);
        let Some(EchoOperationActionOutcomeV1::Effect(result)) = &outcome else {
            panic!(
                "FIRST FAILURE {label} tick: outcome {outcome:?}, admission obstruction {:?}, intent {:?}",
                self.host.echo_operation_action_admission_obstruction_v1(submission),
                self.host.runtime().observe_intent_outcome(submission),
            );
        };
        println!(
            "CHARGE {label} {} units {}",
            result.charge().tariff(),
            result.charge().units()
        );
        assert_charge(label, result.charge().units());
        let warp_core::EchoOperationEffectArmV1::Committed { .. } = result.arm() else {
            panic!("FIRST FAILURE {label} tick: effect arm {:?}", result.arm());
        };
        let Some(warp_core::EchoOperationActionCoordinateV1::Commit(decided)) = result.coordinate()
        else {
            panic!("{label}: committed effect without a commit coordinate");
        };
        let tip = self
            .host
            .provenance()
            .tip_ref(self.head.worldline_id)
            .unwrap()
            .expect("a tip");
        assert_eq!(
            decided.commit_id(),
            tip.commit_hash,
            "{label}: receipt commit id is the history tip"
        );
        outcome.cloned().unwrap()
    }
}

/// The package's declared `effect_profile` bound (jedit#458), at the
/// jedit#473 pins: 1,210,291,657 units above #460, from naming every
/// schedule row (Closure.edict) and the bufferKey limit (Codec.edict).
const CHARGE_BOUND_U: u64 = 51_739_957_024;

/// The exact runtime charge each case's receipt records at the jedit#473 pins
/// (above #460 by 23,716 to 673,128 units: each edge row the schedule loads
/// now also checks that its row is named in order).
/// Cold, reference and recovery runs of one case perform the same edit.
fn expected_charge(label: &str) -> u64 {
    let (case, phase) = label.rsplit_once('/').expect("a <case>/<phase> label");
    match (case, phase) {
        ("middle-ascii-insert", "warm") => 4_287_904,
        ("cross-leaf-rebalance", "warm") => 24_730_671,
        ("middle-ascii-insert", _) => 4_282_563,
        ("cross-leaf-rebalance", _) => 55_517_483,
        _ => panic!("{label}: no pinned charge"),
    }
}

fn assert_charge(label: &str, units: u64) {
    assert!(
        units <= CHARGE_BOUND_U,
        "{label}: charge {units} exceeds the declared bound {CHARGE_BOUND_U}"
    );
    assert_eq!(units, expected_charge(label), "{label}: pinned charge");
}

/// Result correctness: the text read back from the committed rope is the
/// reference model's, and every node the fixture expects exists with its
/// atom.
fn assert_result(case: &Case, store: &GraphStore, expected: &[u8]) {
    assert_eq!(
        String::from_utf8_lossy(&case.rope_text(store)),
        String::from_utf8_lossy(expected),
        "{}: committed rope text is the reference model's",
        case.name
    );
}

fn assert_created_nodes(case: &Case, store: &GraphStore) {
    for node in case.case["expected"]["createdNodes"].as_array().unwrap() {
        let node_id = NodeId(id(&node["id"]));
        let Some(AttachmentValue::Atom(atom)) = store.node_attachment(&node_id) else {
            panic!("{}: expected node {} missing", case.name, node["id"]);
        };
        assert_eq!(
            hex::encode(&atom.bytes),
            node["atomHex"].as_str().unwrap(),
            "node {}",
            node["id"]
        );
    }
}

/// The fixture's edit, cold: a fresh host, the package admitted and
/// prepared, one Tick.
fn cold(name: &str) -> (Case, Proof, Hash) {
    let case = case(name);
    let total = Instant::now();
    let mut proof = open(&case, None, true);
    let basis = case.store();
    assert_eq!(
        case.rope_text(&basis),
        case.text("beforeHex"),
        "the seeded rope holds the fixture's text"
    );
    let input = case.input(&format!("{name}/cold"), &basis, &case.edit());
    let submission = proof.submit(&format!("{name}/cold"), &input);
    println!("PHASE {name}/cold total {}", total.elapsed().as_micros());
    (case, proof, submission)
}
