# Runtime consumer smoke fixture

`link-executable-operation-package.hex` is Echo `240b2017`'s retained public
package `crates/warp-core/tests/fixtures/edict-effect-graph-read/link-executable-operation-package.hex`,
copied byte for byte. Its `echo:operation-package:v1` identity is
`a99b94b381afe32a8efc869346413f4c2949c318893659759d83885f359ae786`. The consumer's smoke test
runs it to prove the admission, invocation, frame and derivation path before
a ReplaceRange package is admitted.

`basis-read-executable-operation-package.hex` is the public build of
`rope/probe/BasisRead.edict` (Ambyte `2bca3f16`, Echo `240b2017`'s
provider package), identity
`160e7e8e38849fc251f504f1e581942e01863a62dac255e66a198af550046d08`.
Regenerate both fixtures by hand when the toolchain lock moves Echo or
Ambyte. The rope job runs `tests/rope-static-bound.mjs` to rebuild
`rope/probe.application.json` in a private tree with the pinned compiler
and Echo provider. It compares the complete package hex with the basis-read
fixture before the Rust consumer tests check admission and execution.

`middle-ascii-insert.case.json` is that row's runtime case, written by
`tests/runtime-cases.mjs` from the #404 fixtures.
