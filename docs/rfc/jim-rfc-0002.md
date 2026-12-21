---
title: RFC 0002 — Runtime-neutral application models for Ambyte
summary: Define how Jim declares a versioned domain model, how Ambyte preserves its laws, and how different runtimes realize the same edit.
type: decision
created: 2026-12-20T14:27:00-08:00
status: accepted
related: ["flyingrobots/jim#760", "../jim-component-ownership.md", "../data-model.md"]
---

# RFC 0002 — Runtime-neutral application models for Ambyte

**Editor’s Edition · Accepted design for [Jim #760](https://github.com/flyingrobots/jim/issues/760).** Give applications ownership of their domain models and operations. Let Ambyte carry those contracts through compilation. Require each runtime to demonstrate how it preserves them. Use Jim's `ReplaceRange` as the first test.

A writer and an agent both see `hello world` at revision R7. The writer replaces `world` with `Jim`. The agent tries to replace the same bytes with `Desk` against R7. Once the writer's change commits, the agent's request must fail as stale. Can we make that promise on Echo and on a runtime that has never heard of a graph?

[Acceptance ADR](adr-jim-0002.md) · [Editorial review](jim-0002-yap.md)

Sections 1–10 explain the design. Section 11 controls the bounded trial wherever examples leave room for interpretation. The sketches illustrate proposed interfaces. No runtime has earned a conformance claim through this decision.

## Contents

Start with the [recommendation](#executive-summary), or follow the edit from its declaration to replay.

1. [Separate the three models](#1-separate-the-three-models)
2. [Declare the application contract](#2-declare-the-application-contract)
3. [Give Echo a versioned graph schema](#3-give-echo-a-versioned-graph-schema)
4. [Lower one edit to different runtimes](#4-lower-one-edit-to-different-runtimes)
5. [Bind the footprint to the operation](#5-bind-the-footprint-to-the-operation)
6. [Version the release](#6-version-the-release)
7. [Change a model without changing the past](#7-change-a-model-without-changing-the-past)
8. [Keep Jim independent of its host](#8-keep-jim-independent-of-its-host)
9. [Test portability with a journal](#9-test-portability-with-a-journal)
10. [Decisions and evidence](#10-decisions-and-evidence)
11. [Trial contract](#11-trial-contract)

The [appendix](#appendix) distinguishes existing implementation evidence from proposed work.

## Map of the proposal

Follow one edit through its domain types, permitted effects, runtime implementation and eventual replay.

```mermaid
mindmap
  root((Jim edit))
    Domain
      Buffer
      Revision
    Operations
      Intent
      Optic
      Footprint
    Realization
      Echo
      Journal
      git-warp
    Evolution
      Release
      Replay
```

_Figure 1. The domain and operation contracts must remain intelligible when the runtime changes._

The decisive test is whether the journal can explain why the agent lost the race without inventing a node or an edge.

## Executive summary

**Adopt a portable application contract with explicit runtime realizations.** Use GraphQL schema definition language (SDL) and Wesley as Jim's preferred way to declare shapes. Put behavioral laws in versioned Ambyte lawpacks. Let each target profile supply the operations, footprint rules, verification and atomicity guarantees its runtime actually supports.

| Option | Benefit | Cost | Recommendation |
| --- | --- | --- | --- |
| Make Echo's WARP schema the application model | One description serves the current implementation. | A journal has to emulate graph identities and traversal to express a text edit. | Use this vocabulary within the Echo target. |
| Give each host an independent implementation | Each host can optimize its own representation. | Native, browser and embedded clients can disagree about stale edits, disclosure and replay. | Reject for shared domain behavior. |
| Specify the application law once and verify each lowering | The same edit and refusal cases exercise every target. | Each target needs an explicit mapping, compatibility evidence and a verifier. | Recommend for the first portability trial. |

_Table 1. The extra cost of a verified mapping buys a way to detect a target that changes the meaning of an edit._

A target must decline any operation it cannot perform faithfully. A successful build alone gives a caller no authority to execute it.

## 1. Separate the three models

The application model gives a buffer a stable identity. The operational model says when a replacement is lawful. The realization model tells a particular runtime how to make the replacement indivisible.

| Model | Jim example | Owner |
| --- | --- | --- |
| Application | Buffer, revision, text, checkpoint, identity and invariants | Jim, including the reusable `jedit.text` capability |
| Operational | `ReplaceRange` Intent, `TextWindow` Optic, guards, effects, budgets and refusals | Application lawpack authors, checked by Ambyte |
| Realization | Echo rope facts and rewrites, or a journal record and conditional append | Application target adapter, constrained by the runtime's target profile |

_Table 1.1. Ownership follows the question each model answers. Echo can enforce structural rules without understanding text editing._

A **lawpack** is a versioned bundle of types, laws and permitted effects imported by exact digest. A **target profile** describes a runtime's available primitives, their costs, verification rules and atomic application semantics. **Lowering** translates a checked operation into those primitives.

```mermaid
flowchart TD
    S["Jim declarations in GraphQL SDL"] --> W["Wesley shape facts"]
    W --> L["Jim lawpack exports"]
    L --> C["Ambyte Core IR"]
    A["Jim behavior in Ambyte"] --> C
    C --> E["Echo lowering"]
    C --> J["Journal lowering"]
    C --> G["Candidate git-warp lowering"]
    ES["Jim graph schema for Echo"] --> E
    E --> ER["Verified graph rewrite"]
    J --> JR["Guarded journal append"]
    G --> GR["Patch proposal"]
```

_Figure 1.1. Wesley contributes shape information to Jim's lawpack. Ambyte compiles the behavior. Each adapter must discharge the resulting obligations on its target._

The arrows show proposed build dependencies. Echo is the current runtime. The journal is a proposed reference implementation. git-warp is a candidate with no Ambyte integration assumed here. A Jim-specific Echo adapter may itself use Ambyte and import Echo primitives explicitly. Portable Jim code must be able to compile without those imports.

## 2. Declare the application contract

Jim should publish one vocabulary for each public capability. Use Wesley to lower SDL to versioned shape information. A source profile maps that information into lawpack exports. Ambyte supplies the operation bodies and checks the imported types, bounds, guards and effects. Other applications may author those same exports directly.

### 2.1. Shapes and bounds

This **illustrative SDL** proposes a model namespace and individually versioned operations. The directives and custom scalars require a source profile. The example omits scalar definitions, result unions and directive definitions.

```graphql
schema @model(namespace: "jim.text", version: "1.0.0") {
  query: Query
  mutation: Mutation
}

type Buffer @entity {
  id: BufferId!
  revision: RevisionId!
  content: TextContent!
}

input ReplaceRangeInput {
  buffer: BufferId!
  expectedRevision: RevisionId!
  start: ByteOffset!
  end: ByteOffset!
  replacement: TextBytes!
}

type Mutation {
  replaceRange(input: ReplaceRangeInput!): EditResult! @intent(version: 1)
}

type Query {
  textWindow(input: TextWindowInput!): TextReading! @optic(version: 1)
}
```

_Listing 2.1. The model names a revision and a bounded text operation. It leaves the representation of text to the target._

A `TextContent` value denotes logical content. Its presence in the model grants no whole-document read. The source profile must resolve encoding, maximum input and output sizes, collection bounds and recursion limits before a locked build succeeds. A host cannot supply missing semantic bounds at admission.

Each fact has one author. Generate the imported Ambyte types from the declared shapes and reject inconsistent bindings. Keep the operational meaning of `replaceRange` in one lawpack. A GraphQL mutation declaration supplies neither a resolver with direct storage access nor permission to commit.

### 2.2. Declarations and occurrences

An **Intent** declares a proposed consequence. An **Optic** requests a bounded observation. Both belong to the published application contract. A particular invocation also has a principal, an invocation identity and frozen inputs.

| Item | Example | Identity to retain |
| --- | --- | --- |
| Declaration | Replace a range under an expected revision | Versioned operation and its defining law |
| Invocation | Writer W requests bytes `[6, 11)` of buffer B at R7 become `Jim` | Principal, invocation ID, scope, causal references and frozen bytes |
| Executable interpretation | Verified program for the selected target | Release, adapter, target profile and program digests |
| Occurrence | Runtime commits the writer's request | Causal position, decision, receipt and supporting evidence |
| Representation | Echo ingress facts or a journal entry | Target-specific identities and codecs |

_Table 2.1. The same declaration can have many invocations. An invocation keeps its identity through retries and recovery._

An Echo representation may include an Intent node. The portable declaration requires a witnessed occurrence with the specified semantics. A journal can meet that requirement with an ordered record.

## 3. Give Echo a versioned graph schema

Jim should declare its WARP representation separately, using an Echo-specific Wesley profile. Echo owns the generic schema vocabulary and enforcement. Jim chooses the domain names, composition, addressing rules and legal relationships.

The **illustrative target declaration** below shows a branch with two child slots. The proposed profile would also declare legal endpoint types, atom encodings, addressing modes, cardinality, structural constraints, schema dependencies and migration rules.

```graphql
type RopeBranch @node {
  left: RopeNode! @edge
  right: RopeNode! @edge
  height: UInt32!
  byteLength: UInt64!
}
```

_Listing 3.1. This declaration belongs to Jim's Echo realization. A journal need never define a rope branch._

Echo can check that an edge connects permitted types and that a write respects the installed schema. Jim's law validates rope balance and the correspondence between a branch's byte length and its children. The schema describes facts reconstructible from witnessed history. Its existence gives no host a queryable current-state graph.

### 3.1. Namespaces and identities

Treat the namespace as a declared type owner. Qualify node, atom and edge types, including edge names as ordinary as `root` and `left`. Use the registered namespace, kind and stable local type key as inputs to a canonical target identity rule. Reject conflicting registrations. Keep display names separate.

| Identity | Example | What it distinguishes |
| --- | --- | --- |
| Namespace | `jim.text` and `desk.project` | Two applications can both declare a type called `Document`. |
| Type | `jim.text.Buffer@1` | An incompatible reinterpretation needs a distinct type identity. |
| Instance scope | Workspace A, document B | Equal paths in independent embeddings must not alias. Clients deliberately opening the same scope can share a buffer. |
| Revision | R7 | Equal bytes at different causal positions can have different histories. |
| Authority | Principal, live binding incarnation and grants | Knowing a valid identifier gives no permission to use it. |

_Table 3.1. Type ownership, object identity, revision and permission answer independent questions._

Keep stable type keys across compatible additions. Including the entire model version in every instance ID would force a global rekey for an optional field. Preserve historical `jedit.text` identities exactly. The proposed `jim.text` spelling is an example, and adoption would require an explicit mapping before changing a published identifier.

## 4. Lower one edit to different runtimes

The portable operation describes the result a client can rely on. Each target must enforce the same revision guard at the point where the change becomes irrevocable. A preflight check in the UI can improve feedback, but another writer can still win between preflight and commit.

### 4.1. The edit contract

Start with buffer B at R7 containing the UTF-8 bytes of `hello world`. Request a replacement of the half-open byte range `[6, 11)` with `Jim`. A successful commit produces `hello Jim` at a new revision R8. R7 still reads `hello world`. A second writer targeting R7 cannot apply the same offsets to R8.

This **illustrative Ambyte pseudocode** omits import digests and error mappings. The operation imports semantic effects from a text lawpack. The guard requires atomic enforcement by the target.

```text
intent replaceRange(input: text.ReplaceRangeInput)
  returns text.EditResult
  profile text.edit
  basis input.expectedRevision
  budget <= text.editBudget {
  let buffer = text.observeBuffer(input.buffer);
  require buffer.revision == input.expectedRevision else text.StaleRevision();
  return text.replace(buffer, input.expectedRevision, input.start, input.end, input.replacement);
}
```

_Listing 4.1. Both the read and the proposed change have declared obligations. The text lawpack owns the byte-range and UTF-8 rules._

For this trial, the contract refuses an out-of-bounds range, a split UTF-8 character or a replacement that leaves the bytes unchanged. The adapter must preserve typed refusals, effect limits and atomicity. A stale result may identify the caller's own basis. Disclosing the winning revision requires permission to observe it.

### 4.2. What each target must do

The target verifier checks that the concrete operations satisfy the imported guards and effects. The runtime still has to evaluate mutable preconditions at admission and again at commit.

| Target | Resolve and validate | Commit |
| --- | --- | --- |
| Echo | Obtain a bounded authorized set of rope facts at the requested basis. Validate the buffer, head, range and required support. | Derive a double-pushout (DPO) graph rewrite. Ensure the required rope facts and advance the guarded head in one settlement. |
| Ordered journal | Project the document at R7 within the declared work limit. Check the same range and UTF-8 boundaries. | Serialize the final guard and append of one witnessed edit. The journal position determines the new revision. |
| git-warp, prospective | Resolve a permitted causal view and derive a patch proposal. | Demonstrate a settlement rule that enforces the same single-winner guard, or decline this profile. |

_Table 4.1. A graph representation alone says nothing about whether concurrent writes can both succeed._

Two offline writers might each append a locally valid patch. A later merge policy that picks one does not satisfy a promise that only one caller receives a successful commit. A git-warp adapter would need a suitable admission protocol, or a separately declared operation that allows proposals to remain pending.

### 4.3. Universal Kitten Symmetry

Every observer is a **Kitten**. Humans, agents, native clients and browser clients use the same operations. A host can carry evidence and mediate IO. It may never lend its privileges, choose a new basis for a caller or use private storage to complete a reading.

**Reads** follow `Basis + Aperture + Law + Posture → Hologram`. The basis identifies the causal view. The aperture bounds the requested subject and work. The law defines disclosure. The posture supplies the observer's applicable evidence. The Hologram reports the resolved basis, visible result and coverage.

| Result | What the client may conclude |
| --- | --- |
| Established absence | Complete authorized coverage rules out a match in the requested scope. |
| Denied | The observer cannot receive the requested answer. Hidden counts, payloads and cursors remain hidden. |
| Incomplete | Budget, retention or missing support leaves part of the question unanswered. An empty page proves no absence. |
| Unsupported | The provider cannot execute the requested contract. |

_Table 4.2. These outcomes stay distinct through adapters and rendering, even when the screen has no rows to display._

Bind continuations to the original basis, scope, law and observer incarnation. Reauthorize each resume. A renderer that runs out of evidence can ask for another bounded reading.

**Writes** carry the Intent identity and version, invocation ID, principal, target scope, expected basis and references, binding incarnation, policy references and frozen external inputs. Freeze human edits, imported bytes, model completions and sampled values at admission. Record an external outcome separately when it arrives later. An exact retry must not duplicate an effect. Reusing an invocation ID with different inputs must fail.

The runtime owns admission, scheduling and commit. Check the active release, references, binding and current authority at both admission and commit. A revoked grant or retired binding defeats a late effect. It cannot erase a prior commitment. Cold replay applies historical law and retained evidence without contacting a model, sampling again, rereading a loose file or repeating an external effect. Current grants still govern disclosure.

## 5. Bind the footprint to the operation

An operation name alone does not say what an implementation may touch. Distinguish its **semantic footprint**, its **target footprint law** and the **resolved footprint** of one invocation.

| Level | Question | Example for the writer at R7 |
| --- | --- | --- |
| Semantic obligation | What domain resources may be affected? | Read the required text and revision for B. Change only B's text, revision and required edit evidence. |
| Target law | Which physical effects can realize that promise, and within what bounds? | Echo permits specific node, atom and edge operations. The journal permits a bounded fold and a conditional append to B's stream. |
| Resolved invocation | Which resources must the runtime consider for this particular decision? | Resolve the guarded head and affected rope facts, or B's stream and expected sequence. Retain evidence of the effects that actually committed. |

_Table 5.1. Scheduling may require a conservative set of possible touches. A receipt must distinguish that estimate from observed effects._

The Intent pins its abstract obligation. The selected adapter pins a compatible target law and cost model. The compiler and verifier must account for the target's implementation work, including support reads, duplicate detection and evidence production. A wider physical read cannot justify disclosing extra content or changing another document.

If a target cannot establish the mapping, reject the lowering. If a valid bounded projection runs out of work budget, return incomplete coverage. An edit that lacks required evidence must stop before any mutation. These are different failure points with different remedies.

## 6. Version the release

Give independently evolving contracts stable references. Use versions to communicate compatibility and canonical digests to select exact artifacts. An immutable release pins the complete executable dependency set. A reader should be able to answer both “Which behavior did I request?” and “Which program actually ran?”

### 6.1. Semantic and executable identity

This **illustrative release inventory** omits digests for readability. Every reference in an executable release must resolve to an exact artifact. Versions below illustrate independent changes and do not identify published packages.

```text
JimRelease L2
├── Portable contract
│   ├── jim.text.model@2
│   ├── jim.text.ReplaceRange@4
│   ├── jim.text.TextWindow@2
│   ├── jim.text.editFootprint@3
│   └── disclosure law, typed refusals and conformance cases
├── Build inputs
│   ├── Wesley source profile and canonical shape facts
│   └── Ambyte Core ABI, compiler, lawpacks and codecs
├── Selected realization
│   ├── runtime profile and target IR
│   ├── representation schema and adapter
│   ├── concrete footprint law and cost model
│   └── verifier policy and executable artifacts
└── Activation package, predecessor and compatibility evidence
```

_Listing 6.1. The portable contract can remain stable while a new target requires a different executable bundle._

Record the selected release and entry point with the invocation and its settlement evidence. Retain the manifest and every artifact needed for replay. A digest identifies missing bytes but cannot run them. Release artifacts are immutable build inputs. Application data remains in witnessed history.

The current lawpack manifest can include target adapter references. Adding an adapter can therefore change its digest. The proposal needs a separately identified set of portable exports and laws, plus a release lock covering the complete target selection. Never reinterpret an existing manifest digest as a digest of only part of that manifest.

### 6.2. What changes together?

Classify compatibility separately for source, encoded data, observable behavior, authority, target execution and replay. A structurally compatible schema can still make a previously private value visible.

| Change | Reassess | What may stay stable |
| --- | --- | --- |
| Add an optional descriptive field | Shape, codecs, old readers, defaults and disclosure | Existing object identities and unrelated Intents |
| Change byte offsets to scalar indices | Input meaning, validators, Intent version and callers | Stored bytes, if their meaning is unchanged |
| Permit edits to two buffers | Operation, semantic footprint, grants and cross-buffer atomicity | Single-buffer operation for callers pinned to it |
| Alter the concrete read ceiling | Target law, verifier and supported input envelope | Portable operation if the promised behavior still holds |
| Replace a rope with a piece table | Echo representation, addressing, adapter and migration | Portable text contract and journal realization |
| Change checkpoint meaning | Application law, affected Optics, Intents and every target | Physical layout, where compatible |
| Add a runtime | Adapter, target profile, compatibility evidence and executable lock | Portable contract and previously installed releases |

_Table 6.1. A change triggers analysis of dependents. Unaffected contracts keep their identities._

A versioned export may initially use its enclosing lawpack's version. Give it a separate version when callers need to select it independently. In either case bind its full meaning, including referenced footprint and disclosure laws, into the locked dependency set.

## 7. Change a model without changing the past

A model change starts at the declaration and travels down to every required target. Each target reports compatibility, conversion requirements or a concrete reason it cannot satisfy the new law. The application uses those results to decide whether the release can activate.

```mermaid
flowchart TD
    A["Compare L1 and L2 on each required target"] --> B{"Realizable?"}
    B -->|No| R["Keep L1 active"]
    B -->|Yes| C{"Convert data?"}
    C -->|Yes| D["Verify migration"]
    C -->|No| E["Verify compatibility"]
    D --> F["Retain both releases and drain L1 work"]
    E --> F
    F --> G{"Guards hold?"}
    G -->|No| R
    G -->|Yes| H["Commit migration and activation together"]
    H --> I["L2 for new work, L1 for earlier history"]
```

_Figure 7.1. L1 stays active until the runtime can commit a verified L2 activation against the expected basis. Earlier history retains L1._

The release procedure has six steps.

1. **Compare declarations.** Wesley reports changed types, fields, relationships and operation shapes. Application authors classify semantic changes that a structural diff cannot infer.
2. **Trace dependencies.** Ambyte identifies affected lawpack imports, Intents, Optics, guards, bounds, failure mappings and footprint obligations. Rebuild and verify every affected target.
3. **Plan conversion.** Distinguish semantic migration from representation migration. Supply a bounded, versioned migration or evidence that existing data already satisfies the new contract. Refuse ambiguous conversions.
4. **Prepare activation.** Retain both executable closures. Verify replay fixtures and target-specific postconditions. Drain queued work, observation requests, unfinished command attempts and prepared external effects pinned to L1.
5. **Admit the transition.** Submit `ActivateRelease(L1, L2, expectedBasis, migration)` as a witnessed Intent. Recheck guards at commit. Publish the migration result and new release identity atomically. Failed activation leaves L1 authoritative.
6. **Verify recovery.** Restart without derived indexes. Observe pre-activation history under L1 and new history under L2. A later rollback needs its own admitted transition. Never relabel old records.

This adopts Jim's existing [strict quiescence rule](https://github.com/flyingrobots/jim/blob/main/docs/jim-component-ownership.md#the-application-is-a-pinned-release-not-one-giant-jim-module). Include repeat recipes, undo references, cursors with persistent semantics and outstanding evidence in the compatibility review. A migration too large for one bounded activation needs a separately designed staging protocol before it can ship.

### 7.1. Worked upgrade

Suppose L1 defines `Checkpoint` as a named revision. L2 distinguishes a named revision from proof that an external file was written. Old records contain no external outcome.

Migrate each old checkpoint to a named revision with export status `unestablished`. Only an appropriate witnessed export outcome can establish success. A migration must never consult the current filesystem to decide what happened years ago. Both Echo and the journal need the new interpretation even if neither changes its physical representation.

An Echo-only change to rope balancing is different. The adapter can prove that revisions, bytes, refusal behavior and historical reads are preserved. If it does, the journal requires no conversion. This pair of cases tests whether the proposed boundaries hold in both directions.

## 8. Keep Jim independent of its host

The Jim SDK exposes domain operations and observations through injected ports. Each deployment chooses how to obtain a compatible session. Opening a terminal, creating a canvas and initializing Desk are host concerns.

| Deployment | Composition |
| --- | --- |
| Standalone native Jim | The executable initializes its native Echo provider and owns shutdown. |
| Standalone browser Jim | The browser entry point initializes its WASM provider and reports unavailable capabilities. |
| Library in a native application | The embedding application supplies a compatible session. The library requires no terminal or Desk process. |
| Library in a browser application | The embedding application supplies a compatible session. The headless API requires no DOM or implicit browser storage. |

_Table 8.1. All four deployments use the same application contract. Desk is one possible embedder._

Keep the domain pure. Adapters encode and decode, acquire external inputs and perform authorized IO. Keep focus, blink, drawer geometry and tentative typing local. Persist domain changes only as witnessed consequences. A missing provider cannot be replaced by synthetic receipts, a privileged workspace API or a JSON sidecar.

### 8.1. Jim SDK lawpacks

Move application decisions into Ambyte where the target can verify them. Keep runtime-specific rope planning behind the text capability. Start with the following public operations.

| Capability | Law to author | Host responsibility |
| --- | --- | --- |
| `CreateBuffer` | Validate frozen import bytes, identity and anchors | Obtain the selected input |
| `TextWindow` | Project bounded text, coordinates, basis and coverage | Render the disclosed window |
| `ReplaceRange` | Validate revision and byte boundaries, propose the edit and evidence | Capture input and submit the proposal |
| `DeclareCheckpoint` | Bind a named checkpoint to a witnessed revision | Display confirmation and any separate export outcome |
| History | Select authorized events and preserve gaps across pages | Present results and discard obsolete responses |
| Restoration and reversal | Determine eligibility and propose a new forward action | Preview, confirm or cancel |

_Table 8.2. The host supplies interaction and external effects. The lawpacks define what counts as a valid editor action._

The same split applies when a human and agent share a document. If Jim state and the buffer must change together, the target must support that combined settlement. Two independently successful calls cannot establish atomicity.

## 9. Test portability with a journal

Build a small standalone reference in the proposed `ambyte-lang/ambyte-text-journal` repository. Give it one serialized authority, one append-only sequence of witnessed records and a deterministic fold over bounded history. Use synthetic data. Keep Jim, Desk, Echo, WARP and Git graph libraries out of its runtime dependencies. The first trial needs only a bounded document, import, replacement, a text window and checkpointing. The journal's total order is a restricted causal history. It makes no claim about branching, distributed convergence or merging. A request outside its advertised limits must receive an explicit obstruction.

### 9.1. The smallest useful history

Here is an **illustrative trace** of the opening race. The fixture starts at R7 so it shares labels with the example. The right column shows the expected projection. The journal retains the frozen inputs, decisions and supporting evidence needed to derive it.

| Action in order | Witness or answer | Projected text |
| --- | --- | --- |
| Import `hello world` | Initial revision R7 | `hello world` |
| Writer replaces `[6, 11)` with `Jim` at R7 | Committed revision R8 | `hello Jim` |
| Agent submits `Desk` against R7 | Stale refusal, no new text revision | `hello Jim` |
| Read R7 with sufficient authority | Complete historical reading | `hello world` |
| Restart and read R8 with sufficient authority | Complete reading after cold replay | `hello Jim` |

_Table 9.1. A refusal can have evidence of its own while leaving the document revision unchanged._

The fold must respect its work budget. The reference can cap retained fixture length for the trial. A disposable index may accelerate a supported reading, but deleting it must leave the same authorized answer reconstructible within the promised envelope.

### 9.2. Conformance criteria

Compile the same portable operation for Echo and the journal. Feed both the same logical fixtures, grants, operation versions and scheduling decisions. Compare observable results after mapping opaque target identities to their roles in the trace. Preserve identity distinctions, causal ordering and links to the original evidence.

| Case | Required result |
| --- | --- |
| Valid edit and exact retry | Same bytes and one committed edit |
| Split UTF-8 character or invalid range | Equivalent typed refusal and unchanged text |
| Competing requests at one basis | The first valid commit wins under the agreed schedule. The other request cannot commit at the stale basis. |
| Revocation between admission and commit | No late effect |
| Retirement after commit | Earlier effects survive replay. New disclosure follows current law. |
| Hidden, empty and incomplete windows | Distinct answers with no unauthorized disclosure |
| Equal paths in different scopes | Independent identities. Deliberate sharing within one scope observes the same revision. |
| Wrong model, Intent or law digest | Reject before execution, with no fallback to the latest version |
| Broadened footprint | Reject the incompatible lowering or unauthorized effect |
| Cold replay and release activation | Reconstruct the expected readings on both sides of the upgrade without external inputs |

_Table 9.2. Compare application semantics across targets. Physical IDs, actual costs and receipt encodings can differ._

The [Ambyte two-lowerer trial][lawpack-spec] asks a separate question. Independent implementations of the same target lowering must agree on canonical output for its normative corpus. Cross-runtime tests compare the promised behavior of different target programs. Passing one trial cannot replace the other.

## 10. Decisions and evidence

The ADR adopts the proposed answers below. Evidence gates implementation claims. No identifier migration, runtime deployment or change to Jim's active architecture follows from this draft alone.

| Question | Proposed answer | Evidence required for the corresponding claim |
| --- | --- | --- |
| Where does the portable model live? | Jim owns versioned types and laws. Wesley is a supported frontend. Ambyte Core stays runtime-neutral. | Lower one edit without a graph primitive in its portable imports. |
| How should model identity survive a new target? | Separate the portable semantic contract from each executable release lock. | Add a journal adapter while preserving the original Echo release and semantic identity. |
| Which namespace should Jim publish? | Preserve published `jedit.text` identities until a reviewed mapping exists. | Demonstrate isolated and shared instances, a rename and cold replay. |
| When does a footprint need a separate version? | Pin every law by digest and version independently selectable obligations. | Change the physical ceiling alone, then change the permitted logical writes. Compare impact reports. |
| What can git-warp promise? | Treat it as a candidate until it demonstrates the required admission semantics. | Try the two-writer race under disconnection and reconciliation. |
| How much should the journal implement? | One bounded, serialized history plus the conformance cases above. | Run the same portable program on both targets and report every mismatch. |

_Table 10.1. These decisions can be reviewed before committing to a general migration framework or a production runtime._

Start with a worked `ReplaceRange` declaration, two verified lowerings and one checkpoint upgrade. If the journal needs a graph or Echo needs editor-specific primitives, revise the boundary before expanding the SDK.

## 11. Trial contract

MUST and DON’T are binding. SHOULD admits a documented reason to deviate. COULD is optional. Each numbered rule names an acceptance probe. Run the probes against locked artifacts with synthetic inputs. Keep the expected answers independent of both adapters.

### MUST

**M1 · Own the meaning.** Jim publishes the portable contract under existing `jedit.text` identities. Wesley is required for Jim’s GraphQL SDL path. Export checked shapes and fixed bounds into the lawpack. Ambyte checks behavior. Neither runtime needs Wesley at execution. Reject unresolved scalars, missing bounds, conflicting type owners and transitive target imports in portable code.

*Probe.* Build once with Echo unavailable to the portable stage. Inject an Echo dependency through an imported helper, then remove the replacement bound in a separate build. Both negative builds fail before lowering. Verify shared scope, isolated scope and a display rename against retained IDs.

**M2 · Freeze a common domain.** Publish a versioned fixture manifest before running either target. Include byte and history ceilings, output and work limits, evidence retention, authority changes, order of settlement and an explicit mapping to each target’s physical ceilings. Include refusal records and recovery work in sizing. A provider advertises support before seeing outcomes. Every positive case fits both declared envelopes with indexes deleted.

*Probe.* Run at each ceiling and one unit beyond. An unsupported profile fails selection. A partial observation reports incomplete coverage. Insufficient edit support blocks settlement. A target that exhausts physical work inside a guaranteed complete case fails that case.

**M3 · Define one answer for overlapping failures.** For a well-formed fresh request within the supported profile, check live authority and binding before exposing domain facts. Resolve the authorized scoped buffer and compare the expected revision before inspecting offsets against the head. With sufficient evidence, apply the first matching rule below. These are semantic tags. Pin wire mappings in the manifest.

| Condition | Decision |
| --- | --- |
| No current permission to invoke | Denied without a head or range hint |
| Authorized, unequal revision | StaleRevision without revealing the winner by default |
| Start exceeds end or end exceeds byte length, using unsigned offsets | InvalidRange |
| Either endpoint splits a UTF-8 scalar | SplitScalar |
| Replacement bytes fail strict UTF-8 validation | InvalidText |
| Removed bytes equal replacement bytes | Unchanged |
| Otherwise | Replace the half-open slice verbatim and advance once |

Malformed envelopes fail decoding before this table. Carry replacement as bounded opaque bytes until validation. Never normalize text. An empty slice permits insertion and empty replacement permits deletion. Availability failures cannot establish a domain fact. Pin the same refusal order at admission and settlement for checks applicable at that stage.

*Probe.* The opening loser gets StaleRevision even though 11 exceeds 9. Repeat with `Earth` winning and `Venus` losing. On `AéB` the bytes are `41 c3 a9 42`. Refuse [2,3), accept deletion of [1,3) yielding `AB`, refuse [1,3) → `é`, and accept [1,3) → `e` plus U+0301. Run each from the original basis. Also exercise reversed bounds, invalid bytes, empty insertion and denied plus stale.

**M4 · Serialize the decision.** At one indivisible settlement revalidate active release, binding, authority, causal references, head, support and effect limits. Commit the edit, head, required evidence and durable retry decision together. A refusal may advance the evidence stream. Only a committed text change advances an existing buffer’s text revision. Use the position of its last text commit when deriving a journal head. Retain historical revisions across later edits within the trial.

*Probe.* Admit both writers before releasing either. Run both settlement orders and revoke the scheduled winner in a third run. The remaining valid writer can win. Interpose a checkpoint and a refusal before a valid edit. Neither invalidates its basis. Change A to B and back to A. An edit pinned to the first A still loses.

**M5 · Resolve retries before treating them as fresh edits.** Within a stable application scope key decisions by principal and invocation ID. Bind operation, release, incarnation, object, basis, policy references and all frozen inputs to the canonical request. Authenticate and authorize access to prior decisions before disclosing them. Equal retries join pending work or refer to the original terminal decision, including a witnessed refusal. Different bindings under that key fail with an identity conflict for an authorized caller. Serialize duplicate detection with settlement. Keep decisions for the entire trial. Missing required deduplication evidence blocks execution.

*Probe.* Race two identical deliveries. Lose the winning acknowledgment, restart, then retry after another edit. Observe one original occurrence. Change one byte and expect conflict. Revoke disclosure and retry again. Reveal no receipt contents and perform no new effect. Repeat across activation with the old release pinned as a lookup only.

**M6 · Preserve the observer’s question.** Apply §4.3 to every port. Bind continuations additionally to the original aperture, operation version and progress position. Recheck current disclosure on every page. Historical interpretation and present permission are separate checks.

*Probe.* Compare complete empty, hidden, truncated and unsupported windows through the rendered client. Vary only hidden content and compare all public fields including lengths, IDs and continuation presence under a policy hiding those facts. Reuse a cursor after retirement and across scopes. Neither resumes. Advance the live head between pages and verify the original basis remains fixed.

**M7 · Account for the implementation.** Verify the semantic-to-physical mapping before execution. At settlement enforce observed accesses against the authorized resolved set and charged limits, including support, deduplication and evidence. Record estimates separately from actual effects. A rejected attempt can leave authorized decision evidence only.

*Probe.* Widen a target law to allow another buffer. Reject it. Separately attempt an undeclared touch under the original law and verify enforcement before the touch. Change only a physical ceiling and compare the impact report with one permitting a second logical write.

**M8 · Retain executable history.** Lock the canonical portable export closure separately from each executable closure in §6. Include transitive semantic laws, defaults, refusal order and codecs affecting meaning. Preserve exact historical artifacts. Rebuild from witnessed records with external IO disabled. Report missing support explicitly.

*Probe.* Add the journal without changing the Echo lock or portable digest. Mutate each selected digest independently and reject mismatches. Remove a necessary historical artifact and observe a replay obstruction. Restore it and compare the cold and live projections.

**M9 · Close admission before draining.** Fence the affected release scope against new L1 work, account for every in-flight class in §7, then recheck quiescence and predecessor inside activation. Publish conversion and L2 together. Recovery resolves the durable decision before reopening admission. A failed transition preserves L1. A successful one admits no later L1 mutation.

*Probe.* Hold a prepared effect open and attempt activation. Race a new L1 submission against the fence. Interrupt immediately before and after durable publication. Recover exactly one coherent release in each case. Read the old checkpoint under L1 and its L2 projection as `unestablished` even with a matching loose file present. Repeat with an Echo-only rebalance and unchanged journal semantics.

**M10 · Compare against a third answer.** For each scheduled step retain the fixture, both locks, raw evidence references, public projections and expected answer. Compare each target with the authored expectation and with its peer. Map opaque IDs bijectively within each identity kind using their originating occurrences. Preserve equality, distinctness, causal links, decision references, coverage, authorized bytes and logical effects. Check physical costs locally. Never discard unexpected output fields silently.

*Probe.* Deliberately collapse two revisions, leak a cursor, duplicate an effect and change both adapters’ expected-facing output to the same wrong refusal in separate controls. Each control must make the harness fail. Publish omissions and the shortest failing prefix. Any missing mandatory case leaves the claim open.

### DON’T

- **D1.** Don’t accept a privileged fallback. Disconnect the provider in all four §8 compositions and assert explicit unavailability with zero storage writes or invented readings.
- **D2.** Don’t grant single-winner status to eventual reconciliation. Disconnect two candidate writers. If both return final success, reject the profile even when their bytes later converge. Pending proposals need a different contract.
- **D3.** Don’t infer atomic composition. Request a combined Jim-state and text change from a provider offering only separate commits. Assert refusal before either change.
- **D4.** Don’t substitute fixture-derived permissions for declared law. Add an unrelated rope fact to the fixture and assert that the authorized law digest stays fixed.

### SHOULD

- Publish the first divergent step with a command that replays the smallest retained synthetic prefix.
- Have a second reviewer author expected answers from the portable rules before seeing target output.
- Keep target-specific cost reports alongside comparable semantic results so a correct but expensive implementation stays visible.

### COULD

- Enumerate all legal schedules of the two writers, one revocation and one retry within the fixture bound.
- Add a third storage representation only after Echo and the journal pass the same corpus.

### COOL IDEAS

**The losing edit as a debugger.** Let an authorized developer select a stale occurrence and replay the other legal schedule in an isolated synthetic history. Show the first differing decision and leave the real buffer alone.

**A receipt microscope.** Put the portable promise on the left and the concrete touches on the right. Selecting “advance B once” highlights the guarded Echo rewrite or conditional append. Keep hidden support hidden.

### SENSEI WISDOM

Ask the journal author to explain why the edit failed without saying “edge.” Ask the Echo author to explain how it committed without saying “the editor already checked.” If either gets stuck, you found the missing law.

## Appendix

The following evidence explains why the proposal is plausible and where implementation work remains. The examples in this RFC are design sketches.

### Existing contracts and gaps

Jim already has several of the required parts. Their boundaries matter when deciding what to reuse.

| Evidence | What it establishes |
| --- | --- |
| [Jim ownership and release composition](https://github.com/flyingrobots/jim/blob/main/docs/jim-component-ownership.md#the-application-is-a-pinned-release-not-one-giant-jim-module) and [current data model](https://github.com/flyingrobots/jim/blob/main/docs/data-model.md) | Jim already distinguishes reusable text law, release identity, retained evidence and explicit upgrades. |
| [Current GraphQL operations](https://github.com/flyingrobots/jim/blob/main/contracts/jedit/echo-text.graphql) and [generated observer](https://github.com/flyingrobots/jim/blob/main/native/jedit-echo-host/src/generated/contract.rs) | A compatibility interface exists. A query observer's schema identity alone does not define a portable application model. |
| [Native identity domains](https://github.com/flyingrobots/jim/blob/main/native/jedit-echo-host/src/records.rs) and [authored type identities](https://github.com/flyingrobots/jim/blob/main/edict/replace-range/rope/src/Identity.edict) | Existing identities need explicit compatibility treatment. |
| [Authored replacement](https://github.com/flyingrobots/jim/blob/main/edict/replace-range/rope/src/ReplaceRange.edict) and [lawpack builder](https://github.com/flyingrobots/jim/blob/main/edict/replace-range/tests/rope-lawpack.mjs) | The authored rope operation imports Echo directly. The builder derives the concrete graph schema and footprint law from fixture data. This is a starting point for an Echo adapter. |
| [Wesley schema lowering][wesley] and [Ambyte source profile proposal][bridge] | Wesley produces versioned shape IR. The full SDL-to-lawpack path proposed here still needs validation. |
| [Ambyte Core][core], [semantic effects][effects] and [lawpack ABI][abi] | Core can name imported effects and obligations. A full manifest can bind target adapters. [Current implementation limits][limits] remain relevant. |
| [Echo graph schema][schema] and [footprint law][footprint] | Echo has generic type, endpoint and access rules. Decoding them alone grants no authority. |
| [git-warp history and settlement][gitwarp] | Patch history and explicit conflict policies motivate a separate admission test. |

_Table A.1. Repository evidence supports the separation of concerns. The cross-runtime trial remains proposed._

Jim [#758](https://github.com/flyingrobots/jim/issues/758) tracks public History observations and [#759](https://github.com/flyingrobots/jim/issues/759) tracks witnessed edit admission. [#760](https://github.com/flyingrobots/jim/issues/760) owns the portability question. These issues do not establish runtime support.

### Colophon

2026-12-20. James Ross supplied the design constraints and proposed a standalone reference repository in the `ambyte-lang` organization. OpenAI Codex (GPT-6) drafted this RFC. This edition incorporates the editorial review and acceptance ADR. The original draft reported checks including `wide-md --check`, link checks, light and dark Mermaid renders and the UTF-8 example. The proposed SDL, Ambyte pseudocode, target adapters and migrations have not been executed as a cross-runtime application.

[wesley]: https://github.com/flyingrobots/wesley/blob/daefc38d061dc3e4852f945c265edf44e221a26b/README.md
[core]: https://github.com/ambyte-lang/ambyte/blob/d31a68263079f5492c8a511dce78db3b86e01c02/docs/SPEC_edict-language-v1.md#i-001-runtime-neutral-core
[effects]: https://github.com/ambyte-lang/ambyte/blob/d31a68263079f5492c8a511dce78db3b86e01c02/docs/SPEC_edict-language-v1.md#lawpack-semantic-effects
[bridge]: https://github.com/ambyte-lang/ambyte/blob/d31a68263079f5492c8a511dce78db3b86e01c02/docs/SPEC_edict-language-v1.md#graphqlwesley-source-profile-pipeline
[abi]: https://github.com/ambyte-lang/ambyte/blob/d31a68263079f5492c8a511dce78db3b86e01c02/docs/abi/edict-lawpack.cddl
[limits]: https://github.com/ambyte-lang/ambyte/blob/d31a68263079f5492c8a511dce78db3b86e01c02/docs/topics/lawpacks/README.md#deferred
[lawpack-spec]: https://github.com/ambyte-lang/ambyte/blob/d31a68263079f5492c8a511dce78db3b86e01c02/docs/SPEC_edict-lawpack-abi-v1.md#conformance
[schema]: https://github.com/flyingrobots/echo/blob/845b53191fa487233b6e99f51af0c02551cdb06b/crates/warp-core/src/edict_effects/schema.rs
[footprint]: https://github.com/flyingrobots/echo/blob/845b53191fa487233b6e99f51af0c02551cdb06b/crates/warp-core/src/edict_effects/law.rs
[gitwarp]: https://github.com/git-stunts/git-warp/blob/8bcaaf1dc35741533e8842b553e7026a43103061/README.md
