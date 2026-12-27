---
title: "HT-0208 - Rope maintenance evidence"
legend: HT
lane: design
issue: "https://github.com/flyingrobots/jim/issues/208"
status: draft
owners:
  - "@flyingrobots"
created: "2026-12-26"
updated: "2026-12-26"
---

# HT-0208 - Rope maintenance evidence

## Linked Issue

[Design graph-backed rope rebalancing evidence](https://github.com/flyingrobots/jim/issues/208)

## Decision Summary

Keep the semantic cause of a replacement distinct from its structural
maintenance. Make the latter inspectable on demand through the text capability.

## Current Truth

[HT-0149 §11](https://github.com/flyingrobots/jim/blob/daf07936b4a4ee1047fac0224e20a5bd2d4c0e5e/docs/design/0149-graph-backed-rope-runtime-discovery.md#L768)
in [PR #205](https://github.com/flyingrobots/jim/pull/205) proposed an
8192-byte ceiling. [The current rope law](0159-edict-rope-representation.md#rope-law-and-text-invariants)
caps leaves at 4096 bytes. Neither threshold alone tells an inspector
whether moving an unchanged suffix makes the replacement its author.

## Implementation Slices

- [x] Identify the historical and current constraints.
- [ ] Specify maintenance triggers, fact validation and range explanations.
