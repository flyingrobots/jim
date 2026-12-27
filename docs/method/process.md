# Process

This document defines how jedit cycles start, move, prove, and land.

## Cycle Doctrine

A design doc defines intent. It does not prove implementation.

Every implementation cycle must name at least one executable witness that
exercises the real software surface: package API, runtime behavior, rendered
output, scripted app flow, command behavior, schema validation, lower-mode
output, or CI/tooling behavior.

Tests never read documentation: no spec, test, or quality gate reads a
document's content or asserts its wording. See
[documentation-lifecycle.md](documentation-lifecycle.md).

A good jedit design doc is specific enough that another engineer or agent can
write the RED test from it without asking what behavior is supposed to exist. A
bad design doc mostly says that a document exists, a feature would be nice, or a
user will be happier, without naming the contract, failure mode, lower mode, or
proof.

## Taskalisk read scope

Jim tracks prerequisites in Ambyte and work items in Taskalisk. The
[repository allowlist](../../.taskalisk/scope.toml) grants read access to
those two repositories for planning. It grants no write or dispatch authority.
Clients that support published scope read the file from the default branch.

Before the file lands, or with an older client, run the full plan from
the repository root with the same two grants.

```sh
taskalisk plan --repo . --trust-repo ambyte-lang/ambyte --trust-repo taskalisk/taskalisk --capture-bundle
```

For a diagnosis under the same scope, pass the captured run's
`bundle.json` to `taskalisk doctor --bundle`. A separate live doctor run
on older clients can omit the two grants.

After publication, run `taskalisk plan --repo . --capture-bundle` without
trust flags. In the new bundle, check `parameters.published_scope` for the
default branch commit, `present: true` and a digest. Confirm that
`sources.published_repositories` lists only the two repositories above,
`sources.published_owners` is empty and both flag lists are empty.
The home owner (`flyingrobots`) remains in the effective read scope.
Keep the run ID and receipt with the integration record.

## Design Classes

Use the smallest design class that still produces executable proof.

| Class | Required for | Required artifact |
| --- | --- | --- |
| Full cycle design | New features, architecture changes, user-visible flows, CI/tooling architecture, runtime contracts, data/state changes, or work spanning more than one slice. | `docs/design/<id>-<slug>.md` using `docs/design/TEMPLATE.md`. |
| Mini design | Narrow bug fixes where current truth, problem, contract, test, and acceptance criteria fit in the issue or PR body. | Issue or PR text with those fields. |
| No design doc | Mechanical cleanup, typo fixes, dependency metadata, or changes with no behavioral/API/process consequence. | Commit and PR summary are enough. |

If an agent cannot name the RED test from the issue or design, the design is not
specific enough.

## Roadmap And Release-Gate Work

Use `docs/method/roadmap-planning.md` when work spans multiple cycles, defines
a release-gate batch, claims versioned-release readiness, or coordinates a set
of user stories and slices.

The roadmap policy does not replace this process. It explains how the README's *Current posture*,
release-gate docs, full-cycle design docs, GitHub issues, slices, PRs, and
witnesses relate. The same proof rule still applies: roadmap and design docs
define intent, while tests, release gates, generated artifacts, model facts, and
runtime witnesses prove implementation.

## Starting A Full Cycle

1. Fetch refs from the merge target remote.
2. Create a new branch from the merge target, almost always `origin/main`.
3. Create or link a GitHub issue for the cycle.
4. Write the cycle design doc from `docs/design/TEMPLATE.md`.
5. Stage, commit, and push the design doc and any process-only setup.
6. Open an early PR for visibility.
7. Apply `work-in-progress` to the GitHub issue and PR while the cycle is not
   ready.
8. Do the cycle work in small RED/GREEN slices.

Draft PRs are allowed only for cycle kickoff and active cycle work. A draft PR
must become ready for review before merge. If a hosting repo, branch protection,
or automation does not support draft PRs, use a normal PR with the
`work-in-progress` label instead.

Never rebase a cycle branch. If an existing cycle branch must take newer target
branch changes, fetch and merge the target branch normally.

## During A Cycle

For a stacked PR targeting `feature/**`, [dispatch CI on the head branch](ci.md#run-ci-for-a-stacked-pull-request)
after each push and update the PR body with the run link and full head SHA.

- Keep the design checklist current as slices close.
- Check off a slice immediately before committing that slice.
- Each implementation slice should have one primary executable witness.
- Prefer RED first when a meaningful failing witness can be created.
- Do not expand a slice because nearby cleanup is tempting.
- If a slice exposes follow-on work, create a GitHub issue instead of hiding it
  in prose.
- Keep the README's *Current posture* current when execution gravity changes.

## Ready For Review

A cycle PR is ready only when:

- The design doc names the implementation result in `Retrospective`.
- The retrospective says what changed from the design.
- The retrospective says what the tests proved.
- The retrospective says what remains open.
- Deferred work has linked GitHub issues.
- Required local validation has passed.
- CI is green or every remaining failure is external and explicitly named.
- `work-in-progress` has been removed from the PR and issue.

## Landing A Cycle

After a cycle lands:

- Move any rule the design doc still binds into its canonical owner, then keep
  or delete the design doc as
  [documentation-lifecycle.md](documentation-lifecycle.md) requires. Git
  history is the archive; there is no retrospective or graveyard directory.
- Close linked follow-on issues only when their executable witness exists.
- Do not treat a landed design doc as runtime truth. Tests, code, generated
  artifacts, command output, and user-visible behavior are the proof.
