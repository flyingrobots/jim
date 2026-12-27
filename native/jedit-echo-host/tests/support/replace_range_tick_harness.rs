// Shared by the tick, row and negative tests through include!: the fixture case,
// declared package values and the edit the proof submits.

use std::time::Instant;

use bytes::Bytes;
use echo_edict_canonical::{
    decode_canonical_cbor_v1 as decode, encode_canonical_cbor_v1 as encode, CanonicalValueV1 as V,
};
#[path = "edit_schedule/mod.rs"]
pub mod edit_schedule;
use edit_schedule::{
    edit_schedule, encode_input, ScheduleEdit, ScheduleError, ScheduleTypes,
};
use serde_json::Value;
use warp_core::{
    edict_pure::EvaluationLimits, make_head_id, make_type_id, AtomPayload, AttachmentValue,
    EchoOperationActionOutcomeV1, EchoOperationAdmissionPolicy, EchoOperationApplicationBasisV1,
    EchoOperationBudgetV1, EchoOperationEffectHostPolicyV1, EchoOperationInvocationAdmissionPolicy,
    EdgeId, EdgeRecord, EngineBuilder, GraphStore, InboxPolicy, IngressTarget, NodeId, NodeRecord,
    PlaybackMode, TrustedRuntimeHost, TypeId, WarpId, WorldlineId, WorldlineRuntime,
    WorldlineState, WriterHead, WriterHeadKey,
};

type Hash = [u8; 32];

const FIXTURES: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../contracts/jedit/acceptance/replace-range-schema-2/replace-range-schema-2.fixtures.json"
));
const SCHEDULE_VECTORS: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../contracts/jedit/acceptance/replace-range-schema-2/edit-schedule-v1.vectors.json"
));
const PACKAGE: &[u8] =
    include_bytes!("../fixtures/replace-range-candidate/executable-operation-package.cbor");

/// The echo#1123 ceilings, as explicit configuration of the admission policy.
const CEILING_STEPS: u64 = 1 << 29;
const CEILING_ALLOCATED_BYTES: u64 = 256 * 1024 * 1024;
const TARIFF: &str = "ambyte-tariff/3";
/// The package's `effect_profile` bound `U` in tariff/3 units; the semantic
/// budget covers it exactly.
const SEMANTIC_UNITS: u64 = 51_739_957_024;
const MAX_RANGE_EDGES: u64 = 256;
const GRANT: Hash = [0x36; 32];

fn hash(domain: &[u8], bytes: &[u8]) -> Hash {
    let mut hasher = blake3::Hasher::new();
    hasher.update(domain);
    hasher.update(&(bytes.len() as u64).to_le_bytes());
    hasher.update(bytes);
    hasher.finalize().into()
}

fn t(value: &str) -> V {
    V::Text(value.to_owned())
}

fn map(fields: Vec<(&str, V)>) -> V {
    V::Map(fields.into_iter().map(|(k, v)| (t(k), v)).collect())
}

fn b(bytes: impl AsRef<[u8]>) -> V {
    V::Bytes(bytes.as_ref().to_vec())
}

fn field<'a>(value: &'a V, key: &str) -> &'a V {
    let V::Map(fields) = value else { panic!("map") };
    &fields
        .iter()
        .find(|(k, _)| *k == t(key))
        .unwrap_or_else(|| panic!("{key}"))
        .1
}

fn int(value: &V) -> u64 {
    let V::Integer(n) = value else {
        panic!("integer")
    };
    u64::try_from(*n).unwrap()
}

fn id(value: &Value) -> Hash {
    hex::decode(value.as_str().expect("hex id"))
        .unwrap()
        .try_into()
        .unwrap()
}

fn time<T>(case: &str, phase: &str, f: impl FnOnce() -> T) -> T {
    let start = Instant::now();
    let out = f();
    println!("PHASE {case} {phase} {}", start.elapsed().as_micros());
    out
}

/// What the package declares: coordinate, authority profile and budget.
struct Declared {
    coordinate: String,
    authority: Hash,
    budget: EchoOperationBudgetV1,
    identity: Hash,
    semantic_units: u64,
}

fn declared() -> Declared {
    declared_for(PACKAGE, SEMANTIC_UNITS)
}

fn declared_for(bytes: &[u8], semantic_units: u64) -> Declared {
    let package = decode(bytes).expect("canonical package");
    let V::Text(coordinate) = field(&package, "operation_coordinate") else {
        panic!()
    };
    let V::Bytes(authority) = field(&package, "authority_profile_identity") else {
        panic!()
    };
    let ceiling = field(&package, "budget_ceiling");
    Declared {
        coordinate: coordinate.clone(),
        authority: authority.clone().try_into().unwrap(),
        budget: EchoOperationBudgetV1::new(
            int(field(ceiling, "steps")),
            int(field(ceiling, "read_bytes")),
            int(field(ceiling, "write_bytes")),
        ),
        identity: warp_core::echo_operation_package_id_v1(bytes).as_hash(),
        semantic_units,
    }
}

fn limits() -> EvaluationLimits {
    EvaluationLimits {
        max_package_bytes: 2 * 1024 * 1024,
        max_input_bytes: 65_536,
        max_steps: CEILING_STEPS,
        max_allocated_bytes: CEILING_ALLOCATED_BYTES,
        max_output_bytes: 4096,
    }
}

struct Case {
    name: String,
    profile: Value,
    case: Value,
}

fn case(name: &str) -> Case {
    let fixtures: Value = serde_json::from_str(FIXTURES).unwrap();
    let case = fixtures["rows"]
        .as_array()
        .unwrap()
        .iter()
        .chain(fixtures["additions"].as_array().unwrap())
        .find(|c| c["id"] == name)
        .unwrap_or_else(|| panic!("no case {name}"))
        .clone();
    Case {
        name: name.to_owned(),
        profile: fixtures["profile"].clone(),
        case,
    }
}

impl Case {
    fn ty(&self, group: &str, kind: &str) -> TypeId {
        TypeId(id(&self.profile[group][kind]["id"]))
    }

    fn warp(&self) -> WarpId {
        WarpId(id(&self.profile["warp"]["id"]))
    }

    fn store(&self) -> GraphStore {
        let basis = &self.case["basis"];
        let mut graph = GraphStore::new(self.warp());
        for node in basis["nodes"].as_array().unwrap() {
            let kind = node["type"].as_str().unwrap();
            let node_id = NodeId(id(&node["id"]));
            graph.insert_node(
                node_id,
                NodeRecord {
                    ty: self.ty("nodeTypes", kind),
                },
            );
            let atom = hex::decode(node["atomHex"].as_str().unwrap()).unwrap();
            graph.set_node_attachment(
                node_id,
                Some(AttachmentValue::Atom(AtomPayload {
                    type_id: self.ty("atomTypes", kind),
                    bytes: Bytes::from(atom),
                })),
            );
        }
        for edge in basis["edges"].as_array().unwrap() {
            let from = NodeId(id(&edge["from"]));
            graph.insert_edge(
                from,
                EdgeRecord {
                    id: EdgeId(id(&edge["id"])),
                    from,
                    to: NodeId(id(&edge["to"])),
                    ty: self.ty("edgeTypes", edge["type"].as_str().unwrap()),
                },
            );
        }
        if graph.node(&self.buffer()).is_none() {
            // A row without its Buffer (missing-buffer) still needs a
            // worldline root; the program reads by id, never from the root.
            graph.insert_node(
                self.root(),
                NodeRecord {
                    ty: make_type_id("jim.replace-range.worldline-root"),
                },
            );
        }
        graph
    }

    fn schedule_types(&self) -> ScheduleTypes {
        ScheduleTypes {
            leaf: self.ty("nodeTypes", "Leaf"),
            branch: self.ty("nodeTypes", "Branch"),
            root: self.ty("edgeTypes", "root"),
            left: self.ty("edgeTypes", "left"),
            right: self.ty("edgeTypes", "right"),
        }
    }

    fn buffer(&self) -> NodeId {
        NodeId(id(&self.case["invocation"]["bufferId"]))
    }

    /// The worldline root: the Buffer, or a separate root node when the
    /// row has no Buffer.
    fn root(&self) -> NodeId {
        let buffer = self.buffer();
        let present = self.case["basis"]["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|node| NodeId(id(&node["id"])) == buffer);
        if present {
            buffer
        } else {
            NodeId(hash(b"jim.replace-range.worldline-root\0", &buffer.0))
        }
    }

    /// The fixture's own edit.
    fn edit(&self) -> Edit {
        let inv = &self.case["invocation"];
        Edit {
            basis_head: NodeId(id(&inv["basisHeadId"])),
            start: inv["startByte"].as_str().unwrap().parse().unwrap(),
            end: inv["endByte"].as_str().unwrap().parse().unwrap(),
            replacement: hex::decode(inv["replacementHex"].as_str().unwrap()).unwrap(),
        }
    }

    fn text(&self, key: &str) -> Vec<u8> {
        hex::decode(self.case["text"][key].as_str().unwrap()).unwrap()
    }

    /// Jim's schedule and the invocation input for `edit`, each phase timed.
    fn input(&self, label: &str, graph: &GraphStore, edit: &Edit) -> Vec<u8> {
        let edit = ScheduleEdit {
            buffer_id: self.buffer(),
            basis_head_id: edit.basis_head,
            start_byte: edit.start,
            end_byte: edit.end,
            replacement: &edit.replacement,
        };
        let built = time(label, "schedule-build", || {
            edit_schedule(graph, self.schedule_types(), &edit)
        });
        let schedule = match built {
            Ok(schedule) => schedule,
            // Jim refuses a plan past capacity (#446). The operation's own
            // refusal of the truncated schedule a careless host would send
            // stays tested: submit the committed vector, which records the
            // same refusal, for the fixture's own edit only.
            Err(error) => return self.refused_input(label, &edit, &error),
        };
        let input = time(label, "input-encoding", || {
            encode_input(graph.warp_id(), &edit, &schedule)
        });
        println!("INPUT {label} {} bytes", input.len());
        input
    }

    /// The truncated input the reference builder commits for a fixture
    /// case Jim's builder refuses with `error`.
    fn refused_input(&self, label: &str, edit: &ScheduleEdit<'_>, error: &ScheduleError) -> Vec<u8> {
        let vectors: Value = serde_json::from_str(SCHEDULE_VECTORS).unwrap();
        let vector = vectors["vectors"]
            .as_array()
            .unwrap()
            .iter()
            .find(|v| v["id"] == self.case["id"])
            .unwrap_or_else(|| panic!("{label}: schedule refused ({error}) and no vector"));
        let kind = match error {
            ScheduleError::TooManyRows(_) => "TooManyRows",
            ScheduleError::TooManyEdges(_) => "TooManyEdges",
            ScheduleError::TooManyOccurrences(_) => "TooManyOccurrences",
        };
        assert_eq!(vector["builderError"].as_str(), Some(kind), "{label}: {error}");
        let own = self.edit();
        assert_eq!(
            (edit.basis_head_id, edit.start_byte, edit.end_byte, edit.replacement),
            (own.basis_head, own.start, own.end, own.replacement.as_slice()),
            "{label}: only the fixture's own edit has a vector"
        );
        println!("SCHEDULE {label} refused: {error}; submitting the committed truncated input");
        hex::decode(vector["inputHex"].as_str().unwrap()).unwrap()
    }

    /// The single target of `from`'s edge of type `kind`, if any.
    fn out(&self, store: &GraphStore, from: NodeId, kind: &str) -> Option<NodeId> {
        let ty = self.ty("edgeTypes", kind);
        let mut targets = store.edges_from(&from).filter(|e| e.ty == ty);
        let target = targets.next().map(|e| e.to);
        assert!(targets.next().is_none(), "{kind}: more than one edge");
        target
    }

    fn canonical_head(&self, store: &GraphStore) -> NodeId {
        self.out(store, self.buffer(), "canonicalHead")
            .expect("the buffer has a canonical head")
    }

    /// The buffer's text, read back from the rope its canonical head names:
    /// the in-order concatenation of its leaves' bytes.
    fn rope_text(&self, store: &GraphStore) -> Vec<u8> {
        let mut text = Vec::new();
        if let Some(root) = self.out(store, self.canonical_head(store), "root") {
            self.walk(store, root, &mut text);
        }
        text
    }

    fn walk(&self, store: &GraphStore, node: NodeId, text: &mut Vec<u8>) {
        let ty = store.node(&node).expect("rope node").ty;
        if ty == self.ty("nodeTypes", "Leaf") {
            let Some(AttachmentValue::Atom(atom)) = store.node_attachment(&node) else {
                panic!("leaf without an atom");
            };
            let atom = decode(&atom.bytes).unwrap();
            let V::Bytes(bytes) = field(&atom, "bytes") else {
                panic!("leaf bytes");
            };
            text.extend_from_slice(bytes);
        } else if ty == self.ty("nodeTypes", "Branch") {
            self.walk(store, self.out(store, node, "left").expect("left"), text);
            self.walk(store, self.out(store, node, "right").expect("right"), text);
        } else {
            panic!("rope node of an unexpected type");
        }
    }
}

/// One ReplaceRange edit against a basis head.
struct Edit {
    basis_head: NodeId,
    start: u64,
    end: u64,
    replacement: Vec<u8>,
}

impl Edit {
    /// The reference model: `text` with `[start, end)` replaced.
    fn apply(&self, text: &[u8]) -> Vec<u8> {
        let start = usize::try_from(self.start).unwrap();
        let end = usize::try_from(self.end).unwrap();
        [&text[..start], &self.replacement[..], &text[end..]].concat()
    }
}

struct Proof {
    host: TrustedRuntimeHost,
    head: WriterHeadKey,
    declared: Declared,
    wal: bool,
}
