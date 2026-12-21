---
title: "Commit Jim’s changelog fragments with the changes they describe"
status: accepted
date: 2026-12-20
repository: flyingrobots/jim
related: ["#770", "#665", "#645", "#624"]
---

# Commit Jim’s changelog fragments with the changes they describe

**Decision.** Each change entering Jim’s main branch carries its own reviewed release record in the same Git tree. Retire the privileged post-merge recorder. Skip trigger diagnosis. Keep the release gate closed on missing or invalid evidence.

This supersedes D1 A → B in the December 20 decision request and selects a committed-tree implementation of D1 B. D2 B remains in force for historical gaps. Acceptance authorizes the design. Implementation, individual recovery approvals and publication are separate steps.

## Why

[#645](https://github.com/flyingrobots/jim/pull/645) and [#624](https://github.com/flyingrobots/jim/pull/624) reached main. Both recorder runs failed before a job started. The cause remains unknown. Fixing the trigger would still leave two independently fallible operations for every merge. A successful merge could still lack its release record.

The relevant question is which release text shipped with the code. Git already records the exact tree that landed. Put the answer there. A later PR description edit then has no bearing on release generation. Git establishes the bytes at integration. Review evidence remains a separate concern.

## Authoring contract

For this first version, use one PR per first-parent integration commit, via squash or a normal merge commit. Each adds exactly one regular, non-executable UTF-8 file at `.changelog/fragments/<pr>.md`. Use the positive decimal PR number without leading zeros. Open a draft PR to obtain the number. The PR number is repository-local attribution. The integrating commit and blob identify the historical occurrence.

For example, a hypothetical PR #812 adds `.changelog/fragments/812.md` containing the following Markdown.

```markdown
Restoring a checkpoint now keeps the cursor on the restored line.
```

For a change with no public release note, the entire file can instead contain the following.

```markdown
none: Adds regression fixtures for checkpoint restoration.
```

Keep the existing section-content rules, including a nonempty reason and no mixed entries after `none:`. Omit the heading. Reject blank or comment-only content, malformed input, duplicate paths, aliases, symlinks and unrelated additions under the fragment directory. Treat text as data. PR descriptions may explain the change without duplicating release text.

Keep fragments permanently. No consumption commit, shared pending list or reset after a release. Never edit, rename or remove an integrated fragment. Reverts and corrections get their own fragment naming the affected change. A revert that deletes the earlier fragment fails validation. The author restores that file before merging.

## Validation and integration

1. A required read-only check compares the proposed integration tree with its base. Match the filename to the platform-supplied PR number. Use trusted validation code and inspect candidate blobs as data, including for forks. The check needs no secrets, write token or execution of contributor code.
2. Bind success to the candidate under review. Require a fresh check on changes to the candidate or relevant base. Require review of changed release text under the same rules as code. Check the actual integration candidate when using a queue. Never infer approval from a green check alone.
3. Preserve the existing restriction on ordinary edits to `CHANGELOG.md`. The designated release PR can update it and supplies its own fragment, normally a reasoned omission. Tag the release against an explicitly recorded range so the bookkeeping PR does not contribute a second public entry.
4. Multi-commit rebases onto main, direct pushes and queue batches combining several PRs into one first-parent commit fall outside v1. Verify the repository’s merge configuration before cutover. If these modes are required, amend the mapping and prove coverage before enabling them. An unexpected integration blocks release.

A PR number parsed from a commit title is never proof of coverage. CI checks attribution using the PR event. Offline release generation establishes what landed from the tree. A bypassed check can leave attribution unverified. Preserve the distinction in audit output.

## Release algorithm

Adapt [changelog_sections.py](https://github.com/flyingrobots/jim/blob/9a5a2b0e52453318087b9709703b9a7538c06842/scripts/changelog_sections.py). Share the fragment parser between validation and rendering. Preserve the release command, chronological first-parent order, Markdown formatting, explicit date option and idempotent insertion.

- Resolve FROM and TO to immutable commits. Require FROM on TO’s first-parent chain and complete history through the applicable cutover. Reject missing objects, ambiguous boundaries and shallow gaps.
- Visit every first-parent commit in (FROM, TO], oldest first. For each fragment-era commit C, compare its tree with its first parent, with rename detection disabled. Require exactly one addition under the fragment directory and no other changes there. Read that blob from C itself. Never enumerate only the surviving files at TO or consult the working tree.
- Record the commit, path, blob ID, PR number and disposition in the coverage report. Render each public entry once. Retain reasoned omissions in the report. Reject duplicate PR identities, including collisions with legacy records in the range. Compare by occurrence, never by prose.
- Validate the entire range before writing anything. A failed run leaves `CHANGELOG.md` untouched. Remove `--allow-missing` from publication paths. If retained for diagnostics, it cannot write or produce publishable output.
- Given the same pinned range, historical evidence, tool version, release version and explicit date, require byte-identical output offline. No PR API, close event, live ledger branch or network access is needed.

## Cutover without a third gap

**Prepare.** Preserve the temporary evidence for both failures in durable, access-controlled storage immediately. Inventory every first-parent integration since the last covered release, including later merges. Keep the existing release block. Prepare the parser, mixed-range reader, fixtures and checks before retiring anything. Update queued PRs and contributor templates.

**Switch.** Serialize the transition with other merges. Use the single reviewed commit that first adds `.changelog/format-v1` containing `1` followed by LF as the inclusive boundary. It must carry its own valid fragment. Require the marker absent in its first parent and unchanged thereafter. Record the actual boundary SHA in the implementation report and pin it in release configuration after landing. Validate the marker against that pin before publication. For a wholly historical range, prove TO precedes the pin on its first-parent chain and expect no marker at TO. This avoids embedding a commit’s own SHA in its tree.

The transition PR satisfies any still-required legacy body check and runs the new check before merge. Make the new check required before reopening integration. Remove the [recorder workflow](https://github.com/flyingrobots/jim/blob/9a5a2b0e52453318087b9709703b9a7538c06842/.github/workflows/changelog-ledger.yml), its record command and dedicated write permissions. Retire the [#665 exception](https://github.com/flyingrobots/jim/issues/665) for this writer. Remove obsolete required checks in coordination with the switch. No new privileged workflow, account policy change or test merge is needed.

**Bridge.** Before the boundary, use only validated legacy records from a pinned archive or explicitly approved recoveries. At and after the boundary, require committed fragments exclusively. Never fall back across that boundary. Missing evidence on either side blocks the affected range. Preserve any old ledger history read-only. Do not create a ledger branch to bootstrap recovery.

## Historical recovery

| PR | Integration commit | Failed recording run |
| --- | --- | --- |
| #645 | `9a5a2b0e52453318087b9709703b9a7538c06842` | [50704939931](https://github.com/flyingrobots/jim/actions/runs/50704939931) |
| #624 | `145de35eb0461b97c1a9b8084fc9484a1045435d` | [50705111894](https://github.com/flyingrobots/jim/actions/runs/50705111894) |

Prefer verifiable original deliveries. Otherwise present each exact proposed entry, before/after snapshots and digests, timestamps, edit-history gaps, merge identity and failed run for individual human review. Matching snapshots cannot exclude an intervening edit and reversal.

Store approved historical records separately under `.changelog/legacy/<full-commit>.json` in a reviewed PR. Bind approval to the exact text digest, provenance, source references and merge identity. Keep sensitive raw evidence private. Pin the reviewed archive revision as an explicit release input, even when it postdates TO. Require a matching approval reference and reject conflicting records. A recovery PR supplies its own ordinary fragment and cannot count the recovered change twice.

Use `original_event` for authenticated original evidence, `corroborated_recovery` for an approved reconstruction and `unestablished` for a blocking gap. Preserve recovery labels in the coverage report and identify reconstructed public entries in release output. Later evidence appends corroboration or opens a discrepancy for review. This ADR approves neither missing entry.

## Acceptance evidence for [#770](https://github.com/flyingrobots/jim/issues/770)

| Probe | Required observation |
| --- | --- |
| Two unrelated PRs land in either order | No shared fragment edits. Both render once in integration order. |
| Missing file, wrong number, empty reason, mixed omission, symlink or second file | Required check fails for each fixture. |
| Amend a fragment after validation, then edit only the PR description after merge | Candidate needs fresh validation. Description edit cannot change output. |
| Squash, merge commit with several topic commits, then reasoned omission | One disposition per integration. No double counting of topic commits. |
| Delete, rename or modify an old fragment, then restore it later | Range validation catches the offending intermediate commit even when TO looks clean. |
| Revert a feature while preserving its fragment | Original and reversal remain independently attributable. |
| Introduce a commit without a recognizable PR title and without a fragment | Release fails before writing. No silent skip. |
| Run before, across and after the boundary, including FROM equal to the boundary | Exactly one evidence rule per commit. Missing or changed marker, wrong pin or missing historical approval fails closed. |
| Recover #645 only, then supply a mismatched #624 approval | A range containing both remains blocked in both runs. |
| Use a fork fixture and inspect effective workflow permissions | No dedicated ledger writer, write grant or secret required. |
| Disable network and render twice with fixed inputs | Identical bytes and coverage. Repeated insertion leaves one release section. |

## Tradeoffs and fallback

Authors need a PR number and the repository accumulates small files. In exchange, merge and record share one commit, forks need no privileged handoff, and an offline reader can explain every included or omitted change.

Diagnosing the trigger would preserve the split operation. A replacement writer would add another delivery and retry protocol. Reading live PR bodies would make past releases mutable. Reject all three.

If the new reader fails, pause publication, retain all fragments and repair it forward. Preserve the boundary. Reintroducing a writer or changing the integration unit requires a new decision.
