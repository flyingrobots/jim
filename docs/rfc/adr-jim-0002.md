# ADR — Jim owns portable application semantics

**Accepted · 2026-12-20 · flyingrobots/jim · [#760](https://github.com/flyingrobots/jim/issues/760)**

This decision adopts [RFC 0002, Editor’s Edition](jim-rfc-0002.md), including §11. The digest below identifies the accepted file bytes.

SHA-256 `a077b86de695525b3d204a44d1ff9073bbf48ef71f1d7bdc55b1fc54f3a22948`

## Context

Jim needs identical edit, refusal and disclosure semantics across native, browser and embedded deployments. The current authored rope path described in the draft imports Echo directly. A second implementation can expose which parts of that dependency belong to the editor.

## Decision

1. Jim owns the types, operations and laws. Wesley compiles Jim’s SDL to checked shapes. Ambyte carries the operational obligations through a runtime-neutral Core. Each adapter demonstrates how its target enforces them.
2. Identify the portable semantic closure independently of immutable per-target executable locks. Retain both with historical evidence.
3. Preserve published `jedit.text` identities. Require a separately reviewed mapping and historical verification before any namespace migration.
4. Pin every footprint law by digest. Version independently selectable obligations separately. A physical cost change triggers target review. A change to permitted logical effects triggers semantic review.
5. Keep git-warp a candidate. Require a demonstrated single-winner protocol for this profile. A proposal-only API requires its own decision.
6. Authorize a bounded synthetic trial using Echo and a standalone serialized journal. Limit the first surface to import, ReplaceRange, TextWindow and checkpoints, including the L1 to L2 upgrade.

Adopt the refusal order, durable retry handling, separate text and evidence positions, observer rules and activation fence in §11 as trial semantics. A change to these observable rules requires a reviewed contract revision.

## Alternatives considered

Making WARP the application vocabulary would force the reference journal to model graph structure for a byte splice. Independent host implementations would put stale checks and disclosure policy in several places. A common storage interface alone would leave the critical question of when a success becomes final unanswered.

## Consequences

Adapter authors now owe a physical mapping, verifier evidence and bounded recovery behavior. Jim owes canonical fixtures and a record of compatibility decisions. Strict quiescence can delay upgrades. Retaining executable closures costs storage. The payoff is a specific way to reject an adapter even when it produces the right final text.

## Evidence required before claiming support

| Gate | Required evidence | Status at decision |
| --- | --- | --- |
| Portable build | Locked declarations, negative builds, namespace and footprint impact reports, two verified lowerings | Open |
| Settlement | Both race orders, overlapping failures, identity conflicts, lost replies, revocation and atomic effect evidence | Open |
| Observation | Authorized parity, hidden-field controls, cursor invalidation and host isolation | Open |
| Recovery | Cold reconstruction, artifact loss, activation interruptions, checkpoint migration and representation-only control | Open |
| Comparison | All applicable §11 probes, independent expectations, harness negative controls and raw evidence links | Open |

Report each claim separately. D2 gates git-warp eligibility independently. Host composition claims require D1 for each claimed deployment. The Ambyte same-target two-lowerer trial retains its own acceptance criteria.

This ADR changes no running release, repository, published identifier or deployment. If either lowering requires graph concepts in portable Jim or editor primitives in generic Echo, stop expanding the SDK and revisit this decision. If activation fails, retain L1. After successful activation, recovery to earlier behavior requires a new witnessed transition.
