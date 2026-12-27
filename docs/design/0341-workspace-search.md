# Workspace file and symbol search feasibility

[Jim #341](https://github.com/flyingrobots/jim/issues/341) · Research plan · 2026-12-26

## Question

Can Jim find a path outside the expanded tree and a declaration outside the
visible text while preserving the basis of every result? Keep the explorer
filter local. This study proposes no runtime or API change.

## Evaluation plan

1. Trace directory enumeration and structural readings. Identify what each
   source can prove and where coverage ends.
2. Try a late reply after cancellation and an edit followed by undo. Start
   with a path and query match alone, then check which identities must survive.
3. Give each source a finite budget and describe incomplete and historical
   answers. Include semantic retrieval and the cost of storing an index.

Accept the proposal only if a reader can trace which rows appear, disappear
and can be opened for each of these cases.
