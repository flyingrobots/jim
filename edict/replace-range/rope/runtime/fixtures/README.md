# Runtime consumer smoke fixture

`link-executable-operation-package.hex` is Echo `d1701c13`'s retained public
package `crates/warp-core/tests/fixtures/edict-effect-graph-read/link-executable-operation-package.hex`,
copied byte for byte. Its `echo:operation-package:v1` identity is
`a99b94b381afe32a8efc869346413f4c2949c318893659759d83885f359ae786`. The consumer's smoke test
runs it to prove the admission, invocation, frame and derivation path before
a ReplaceRange package is admitted.

`basis-read-executable-operation-package.hex` is the public build of
`rope/probe/BasisRead.edict` (Ambyte `1f46a521`, Echo `d1701c13`'s
provider package), identity
`160e7e8e38849fc251f504f1e581942e01863a62dac255e66a198af550046d08`.
Nothing regenerates them automatically: rebuild both by hand when the
toolchain lock moves Echo or Ambyte. CI runs `cargo test --locked --test
consumer`, which fails when Echo refuses a package, but does not check that
the basis-read package is still the rebuild of its source (#497).
`middle-ascii-insert.case.json` is that row's runtime case, written by
`tests/runtime-cases.mjs` from the #404 fixtures.
