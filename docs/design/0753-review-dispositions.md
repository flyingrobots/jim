# Review evidence for [#753](https://github.com/flyingrobots/jim/issues/753)

Maintainers need to decide which findings still require repairs. The issue
identifies 18 comments across four closed pull requests. Only three already
have explicit repair links in the issue.

## Investigation plan

Use each original discussion ID once. Join the comment to its parent review
for submission time and reviewed commit. Compare submission with merge time
separately from checking the technical claim against a pinned main snapshot.
Keep the comparison independent of GitHub's thread status.

Start with the three linked repairs and identify the missing records.
Reconcile all 18 by hand against source, existing tasks or a specific request
for missing evidence. Group duplicate reports under one repair. File uncovered
confirmed defects separately. Leave code and old review threads untouched.

## Results for maintainers

At [main 4e7cc53220c981d38f34ea9a484cf2e02ecd7b70](https://github.com/flyingrobots/jim/tree/4e7cc53220c981d38f34ea9a484cf2e02ecd7b70),
six findings have fixes and twelve concern superseded implementations.
Each section gives the parent review's submission and the PR merge in UTC.
The discussion links identify the original reports.

### PR 415 · After merge

[Review 6125322552](https://github.com/flyingrobots/jim/pull/415#pullrequestreview-6125322552)
on `6aa72236423dce79c5bf5a80614306d5576df6f6` arrived
2026-12-01T04:50:54Z. Merge was 2026-12-01T04:44:33Z.

- [4749433676](https://github.com/flyingrobots/jim/pull/415#discussion_r4749433676) — Fixed.
  [extractProviderPackage](https://github.com/flyingrobots/jim/blob/4e7cc53220c981d38f34ea9a484cf2e02ecd7b70/edict/bounded-read/tests/package-chain.spec.mjs#L64-L71)
  archives the schema from the pinned Git object. Both fixtures (lines 183 and 248)
  call it, so they need no checked-out schema.
- [4749433691](https://github.com/flyingrobots/jim/pull/415#discussion_r4749433691) — Fixed.
  [The child environment](https://github.com/flyingrobots/jim/blob/4e7cc53220c981d38f34ea9a484cf2e02ecd7b70/edict/bounded-read/tests/package-chain.spec.mjs#L50-L78)
  drops inherited GIT_NO_REPLACE_OBJECTS.
  [The control](https://github.com/flyingrobots/jim/blob/4e7cc53220c981d38f34ea9a484cf2e02ecd7b70/edict/bounded-read/tests/package-chain.spec.mjs#L385-L397)
  shows plain Git sees different bytes before checking the staged digest.

### PR 421 · Before merge

[Review 6164772297](https://github.com/flyingrobots/jim/pull/421#pullrequestreview-6164772297)
on `b701341c5b69ecd4572cf8b8781536108f5aa4d6` arrived
2026-12-03T06:33:22Z. Merge was 2026-12-03T07:42:35Z.

- [4780813456](https://github.com/flyingrobots/jim/pull/421#discussion_r4780813456) — Fixed.
  [Bug report](https://github.com/flyingrobots/jim/blob/4e7cc53220c981d38f34ea9a484cf2e02ecd7b70/.github/ISSUE_TEMPLATE/bug.md#L2)
  exceeds the reported three-character boundary.
- [4780813470](https://github.com/flyingrobots/jim/pull/421#discussion_r4780813470) — Fixed.
  Line 4 of the [investigation](https://github.com/flyingrobots/jim/blob/4e7cc53220c981d38f34ea9a484cf2e02ecd7b70/.github/ISSUE_TEMPLATE/investigation.md#L4),
  [research](https://github.com/flyingrobots/jim/blob/4e7cc53220c981d38f34ea9a484cf2e02ecd7b70/.github/ISSUE_TEMPLATE/research.md#L4)
  and [decision](https://github.com/flyingrobots/jim/blob/4e7cc53220c981d38f34ea9a484cf2e02ecd7b70/.github/ISSUE_TEMPLATE/decision.md#L4)
  templates assigns each its own matching type label.

### PR 429 · Both reviews before the 2026-12-03T08:13:34Z merge

**Superseded** applies to each entry below.
[The removal diff](https://github.com/flyingrobots/jim/commit/b6d230fac5df4faea39327ec7bdc01263610ee1d)
deletes the listed components. None remains at the pinned tree.
The [workspace dependencies](https://github.com/flyingrobots/jim/commit/6520058dc78cdfe70e1258f3d3e20bdabbe0a187)
had moved to src/web and the [Echo host](https://github.com/flyingrobots/jim/commit/ae7ed0b3422f544803512e4d35a27e591a93e597)
to tests/support before deletion. Prior issue links preserve repair history.

[Review 6165522150](https://github.com/flyingrobots/jim/pull/429#pullrequestreview-6165522150)
on `025c9a502395c793796e339cb355ae87622ddd81` arrived 2026-12-03T07:42:09Z.

- [4781410936](https://github.com/flyingrobots/jim/pull/429#discussion_r4781410936) — Command capabilities in mount-jim-browser.ts.
- [4781410949](https://github.com/flyingrobots/jim/pull/429#discussion_r4781410949) — Save export in web-workspace-deps.ts ([#518](https://github.com/flyingrobots/jim/issues/518)).
- [4781410955](https://github.com/flyingrobots/jim/pull/429#discussion_r4781410955) — UTF-8 observation bounds in web-echo-host.ts.
- [4781410972](https://github.com/flyingrobots/jim/pull/429#discussion_r4781410972) — Shifted letters in mount-jim-browser.ts ([#521](https://github.com/flyingrobots/jim/issues/521)).
- [4781410978](https://github.com/flyingrobots/jim/pull/429#discussion_r4781410978) — Absolute path resolution in web-filesystem.ts.
- [4781410985](https://github.com/flyingrobots/jim/pull/429#discussion_r4781410985) — Embedded file refresh in mount-jim-browser.ts ([#523](https://github.com/flyingrobots/jim/issues/523)).
- [4781410996](https://github.com/flyingrobots/jim/pull/429#discussion_r4781410996) — Initial file selection in mount-jim-browser.ts.
- [4781411006](https://github.com/flyingrobots/jim/pull/429#discussion_r4781411006) — Head selection for observation and checkpoint in web-echo-host.ts.

[Review 6165642220](https://github.com/flyingrobots/jim/pull/429#pullrequestreview-6165642220)
on `09e5b99671b3ff356206fd9c17f85668b6b02078` arrived 2026-12-03T07:52:43Z.

- [4781507281](https://github.com/flyingrobots/jim/pull/429#discussion_r4781507281) — RGB precedence in the browser canvas renderer.
- [4781507292](https://github.com/flyingrobots/jim/pull/429#discussion_r4781507292) — Underlined spaces in the same renderer.
- [4781507307](https://github.com/flyingrobots/jim/pull/429#discussion_r4781507307) — Unchanged-model repaint in mount-jim-browser.ts.
- [4781507316](https://github.com/flyingrobots/jim/pull/429#discussion_r4781507316) — Directory detection in web-filesystem.ts.

### PR 478 · After merge

[Review 6199305504](https://github.com/flyingrobots/jim/pull/478#pullrequestreview-6199305504)
on `d069c255ffdf023f9c03b0cbd5b8ef5b885e7486` arrived
2026-12-05T01:15:16Z. Merge was 2026-12-05T01:09:41Z.

- [4808075948](https://github.com/flyingrobots/jim/pull/478#discussion_r4808075948) — Fixed.
  [The literal case](https://github.com/flyingrobots/jim/blob/4e7cc53220c981d38f34ea9a484cf2e02ecd7b70/spec/echo-no-text-intrinsic-path-context.spec.mjs#L54-L71)
  rejects attribute-shaped text inside a string as a module declaration.
- [4808075955](https://github.com/flyingrobots/jim/pull/478#discussion_r4808075955) — Fixed.
  [The module context cases](https://github.com/flyingrobots/jim/blob/4e7cc53220c981d38f34ea9a484cf2e02ecd7b70/spec/echo-no-text-intrinsic-path-context.spec.mjs#L12-L53)
  limit the exemption to the file selected by the enclosing module.

## Retrospective

The three existing repair references left 15 records missing. Matching the 18
discussion IDs to five reviews accounted for all of them. The ten path-context
tests passed locally. Package fixtures and template changes were checked by
source inspection only. No uncovered current defect required a new task.
