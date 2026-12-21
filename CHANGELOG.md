# Changelog

## Unreleased

- A Vim operator edit (`dw`, `cw`, `d$` and the like) now sends the byte range
  the operator selected in its Echo edit intent (#591). The planner used to
  recover the range from a common-prefix/suffix diff of the before and after
  text, which picked a different occurrence when the surrounding text repeats
  (`ab ab ab` with the cursor on the second `ab`). The editor state now records
  the operator's text range, and the planner converts it to UTF-8 byte offsets
  and uses the diff only when no matching operator range is recorded.

- An admitted edit whose read-back fails no longer wedges the editor (#679). The
  obstructed edit result now carries the basis from Echo's commit receipt. The
  workspace records it as the head still owed a reading and re-reads at exactly
  that head (never a guessed one); a keystroke that arrives while the re-read is
  still owed re-reads instead of editing at the old head, so the editor cannot be
  left refusing every edit with `stale-basis`. Only a reading at the receipt's
  head settles it.

- The in-app help for `:receipts`, `:try-stale` and `:try-unknown` no longer
  says every refusal is Echo's (#669): the host adapter's own basis and window
  checks refuse reads, so the help names the host, and each refused row in
  `:receipts` says whether Echo or the host issued it (`issuer` on the receipt
  log entry; each adapter sets it where it refuses, and the native host
  process's own request, protocol and import-anchor checks count as the host's). `:receipts` is one compact row per receipt (`tick 5  3862407…fd4502
  applied`); `:receipts full` lists the whole receipt ids. The welcome
  comment says "a refused read", not "Echo refusing".

- An edit now carries the head the caller observed (#578). The edit-host port's
  `replaceRange` request has a required `basisHeadId`, taken from the reading the
  editor shows and passed through the workspace edit commands and the production
  text session. The native, preview and warp-wasm hosts each compare it with the
  head they hold and refuse a different one with the `stale-basis` obstruction
  before producing any durable edit (no receipt, no tick, no text change); the
  native host also puts the caller's head in the generated ReplaceRange intent,
  so Echo's admission compares it again. An edit at the current head behaves as
  before. A workspace edit with no observed reading is not queued.

- Browser embeddings now require a logged Echo host (#756). Replace storage,
  change callbacks and direct file access with explicit import seeds and an
  export sink. Existing browser storage stays untouched.

- Run the editor with `npm run jim` instead of `npm run dev`. The repository
  moved from `flyingrobots/jim-editor` to `flyingrobots/jim`.

- A Vim change (`cw`, `cc`) enters Insert mode only after Echo admits the edit (#592). A refused change leaves the editor in Normal mode with the admitted text; the target mode is held with the pending edit and applied on admission.
- The Pages site edits through Echo's real `warp-wasm` host (#618): the demo
  passes it to Jim as `echoAuthority`, so the footer shows `Echo` and
  `echo · tick N`, `:about` shows the tagline, `:receipts` lists the receipts
  Echo returned (its refusal rows also include refusals the host adapter makes itself), and `:try-stale` and `:try-unknown` show the host refusing a
  read at a head other than Echo's current one. The page keeps no text. The
  vendored module is pinned to Echo `dac5712e` (a reproducible CI build, run 47984868832) with its digests and a path-leak scan checked. If it
  cannot load, editing is unavailable. The WAL is in memory.
  Echo's edit read issues only text and a `{digest, tick}` basis, so the host
  now labels the worldline, reading, observer and policy identities it reports
  as `host-local:` (distinct per buffer), marks the observation
  `provenance: host-local` (every producer now states `echo-issued` or
  `host-local`; a missing value is treated as not Echo-issued), and the
  workspace session records the materialization with `identitySource:
  host-local`. The labels also ride in-band on the reading, observer, policy and
  coordinate values, so no consumer sees them unlabelled. A committed edit
  keeps its committed byte length if the read-back fails.

- The Echo no-text-intrinsic scan reads Rust block comments as nesting and
  treats a `mod` inside macro tokens (parentheses, brackets, or a `name!` or
  `macro_rules!` brace body) as no declaration, so neither can exempt a file
  the build still compiles (#614). Both Echo pins still scan with 0 hits.

- The `echo / no text intrinsic` scan no longer counts Echo's test-only module
  chains and example targets as production (#633). A `#[cfg(test)] #[path]`
  module is proven test-only even when its crate holds a `macro_rules!` that
  cannot declare a module or a string that mentions `mod` or `include!`, and a
  `use` path that only traverses a crate (`use serde::{Deserialize, Serialize};`)
  no longer counts as binding the crate's name beside its helper attributes
  (`#[serde(..)]`). Names that are bound (`use serde;`, `use x as serde;`,
  `use serde::{self, ..};`, `use x::serde;`), an unresolved glob, a glob from a
  proc-macro crate (or a crate that depends on or re-exports one), a glob whose root a manifest renames or the file rebinds, and anything unparseable still keep the file scanned.
  Regression fixtures and controls are in
  `spec/echo-no-text-intrinsic-633.spec.mjs`.


- The browser highlights Rust (#636). A web `SourceHighlighter` parses with
  `web-tree-sitter` and the Rust grammar from `tree-sitter-wasms`, loaded on
  the first Rust highlight so the page paints plain text first; if the parser
  cannot load, the file stays plain text with a notice. Native and web read one
  class-to-role table (`src/adapters/syntax-class-roles.ts`). The two
  WebAssembly files ship in the Pages site under `wasm/`, pinned by SHA-256 in
  `web-demo/highlight-wasm.json`, and `npm run build:site` refuses a file that
  does not match.

- A Pages workflow builds the demo site and deploys it to
  `flyingrobots.github.io/jim-editor` (#617). Only its deploy job gets
  `pages: write` and `id-token: write`; a new spec holds every workflow to the
  pin, credential and permission rules.

- The Pages site is Jim itself (#616, #637): a bare full-viewport canvas on an
  editable `welcome.rs` whose comments are the tutorial. Every bar, badge and
  link is a Jim feature, the same in the terminal and the browser: a footer
  status line (`jim.`, the authority badge, `Ln/Col`, `UTF-8`, the language,
  `local` or `echo · tick N`) and the ex commands `:about`, `:docs`, `:github`,
  `:receipts`, `:try-stale` and `:try-unknown`. A receipt log around the Echo
  host records each applied receipt and refusal code. `npm run build:site`
  assembles it. The help text no longer lists undo and redo, which the editor
  does not provide.

- `npm run build:web` builds the browser bundle from source with a pinned
  esbuild and no `cargo` step (#615, refs #442). `docs/browser-bundle.md`
  records the command.

- The browser file system reports a real SHA-256 fingerprint (the shared
  `editorFileFingerprintFromText`) with the content byte count instead of an
  eight-character FNV hash labelled SHA-256 (#503); a path that names a
  populated virtual directory loads as a directory, not a missing file (#509);
  and `resolve` lets the right-most absolute path win while `join` keeps its
  semantics (#522). The POSIX path helpers moved to `src/ports/posix-path.ts`
  and the browser composition to `src/web/web-workspace-deps.ts`, so `app`,
  `ui`, `domain` and `ports` no longer import the web adapter; a dependency
  check in `tests/web-adapters.spec.mjs` rejects any such import (#502).

- The browser Echo host follows the canonical window and basis contract
  (#500, #519, #520, #501). Window lines are zero-based buffer-relative indices
  with absolute byte offsets, not display-derived one-based rows, with native's
  trailing empty line and carriage-return stripping; an edit that splits a
  multibyte character, an over-long window and a nonempty window starting
  inside a character are refused (`invalid-request`, as native), while an
  empty window is valid at any offset; decoded text keeps a U+FEFF so it
  always matches its byte range (#602); a size limit trims the
  window end to a character boundary and reports matching coordinates; a checkpoint or observation against a head that is not current
  is refused (`stale-basis`). `docs/echo-application-hosting-guide.md` now
  names the authority and the temporary behavior of the browser stand-in.

- The `echo / no text intrinsic` scan resolves a `#[path]` attribute the way
  Rust does (#527). Outside inline modules the path is relative to the
  declaring file's directory; inside them it adds the module names, under the
  file stem for a file that is not `mod.rs` or a crate root. An attribute in a
  function or macro body, or under an inline module with its own `path`,
  proves nothing, and a `mod` with a `path` attribute no longer counts as
  declaring the default file. Before, a gated `#[path = "t.rs"]` in `ops.rs`
  also exempted an undeclared `ops/t.rs`. The same scan no longer trusts a
  workspace package name a file rebinds with a same-name `mod`, an `as`
  binding, or a `use` that imports that name from elsewhere (#498).
  A rebound name also no longer matches a catalogue entry for another crate
  of the same name. Path evidence ignores attributes inside comments, string
  literals and macro token bodies, attributes on inline `mod x {}`, and module
  heads it cannot read whole. `src/lib.rs` and `src/main.rs` count as crate
  roots only at their package's root, and another attribute containing the
  word `path` (`#[doc = "path"]`) no longer blocks a test-only declaration.
  A commented-out `path` attribute no longer blocks one either. A
  `cfg_attr(..., path = ...)` attribute, or a module whose body opens with
  `#![path = ...]`, gives no path evidence, and a bare macro call under a
  glob import of a rebound workspace name keeps the crate scanned.
  Inner attributes are read with bracket nesting, so `#![doc = concat!["a"]]`
  cannot hide a later `#![path]` (closes #613). A `mod name;` declaration's
  attributes are read back from `mod` over its visibility with delimiters
  balanced and comments and literals skipped, so a `path` attribute overrides
  the default declaration in any spacing or order (`]pub(crate)mod t;`,
  `#[path = ..]#[doc = concat!["x"]]mod t;`), and attributes the scan cannot
  read keep the file scanned.

- The title floor fade is applied once (#514). Floor hits now carry the
  unfaded floor colour with their visibility, and `titleEnvironmentLitColor`
  applies the fade after lighting for both the primary renderer and floor
  reflections. The primary renderer used to fade twice (visibility squared),
  so the floor now stays visible farther out; the title visual witness
  fixture was regenerated for this. Floor reflections keep their single fade,
  and caustics in them now fade with it.
- Title allocation facts refuse postures their measurements do not support
  (#511): `bounded-after-warmup` and `zero-hot-loop` need the allocation
  measurements that establish them, `allocating` needs a positive
  measurement, and `unmeasured` cannot carry allocation counts or a positive
  retained delta. Posture values stay the documented JSON strings.

- CI hardening (#533): the workflow token is `contents: read`, every action
  is pinned to a commit SHA with its release in a comment, and every checkout
  drops its credentials. `spec/ci-workflow-hardening.spec.mjs` enforces it.
- The shard runner refuses to launch any phase unless the shards partition
  the discovered specs: no empty or unknown shard, duplicated assignment or
  orphaned spec (#517). Before, the verifier compared only the summed count.
- `node scripts/gen-i18n.mjs --check` fails when
  `src/generated/i18n.ts` differs from what `translations.json` generates, and
  the `quality` job runs it (#541).
- The issue templates carry `lane:inbox` and `type:<Taskalisk type>`, so a
  decision, investigation, research or spike card is labelled as such instead
  of a shared `type:spike`; the bug template is named "Bug report" (#528).

- Title-scene sphere hits solve the full ray quadratic, so a scaled ray
  direction reaches the same world point as the unit ray and a scaled ray
  beside a sphere misses it (#540). Previously a doubled ray returned
  `1.2822` instead of `2` and could report a false hit.
- A title-scene file whose `camera` sets `position` together with `angle` or
  `radius` is rejected with a `SceneDecodeError` naming the conflict, instead
  of silently ignoring the orbit fields (#530). Each placement form still
  loads on its own.
- Integer scene seeds now select checker floor palettes: the integer part
  steps through the palettes and the fractional part picks one as before
  (#515). Seeds in [0, 1), including the default 0.5, keep their palette;
  other seeds may change palette, and every integer seed used to get the
  first palette.
- Title-mesh winding validation throws `MeshVertexIndexOutOfRangeError` for a
  triangle that names a missing vertex, open or closed mesh, as the mesh
  ray-hit path does, instead of counting it as zero volume (#513).
- The startup file drawer spring documents its normalised units and declares
  `STARTUP_FILE_DRAWER_DAMPING_RATIO = 1` (critical damping); a spec steps the
  spring at 60 frames per second and checks it opens without overshoot and
  settles within 1.2 s (#512).
- The Jim logo ink cache names its 24-bit key layout
  (`JIM_LOGO_INK_KEY_LAYOUT`, `jimLogoInkCacheKey`) instead of raw shifts
  (#510).
- `spec/title-scene-profile-cli.spec.mjs` runs each profile child with a
  120 s deadline through `spec/bounded-child.mjs`; a stalled child is killed
  and the test fails naming the deadline (#531).

- The rope runtime consumer runs again on Echo `d1701c13` (#497). Its link
  fixture is Echo's current retained package, and the basis-read witness is
  rebuilt with Ambyte `1f46a521` against Echo's provider, after
  `rope/probe/BasisRead.edict` moved its `jedit.text@2` import to the current
  lawpack digest. Echo now admits and runs both. The `edict / replace-range`
  CI job runs `cargo test --locked --test consumer`, so a stale fixture fails
  there; the toolchain and build locks carry the new `ci.yml` digest.

- `scripts/deps/echo-edict-relock.mjs` refuses an Echo revision whose provider
  components are not promoted (#472, echo#1336). Before it moves any pin, it
  runs Echo's `scripts/component-promotion-status.sh` on that revision
  (echo#1338). It refuses `pending`, a status error, and an Echo that has no
  such script. Echo `8668820c` (pending) is refused; its promotion merge
  `41112565` is accepted.

- `scripts/deps/echo-edict-relock.mjs` now regenerates the schema-2 fixture
  artifact and its sidecar, and moves the retained-oracle pin
  `RETAINED_ORACLE_SHA256` to the regenerated oracle (#409). A relock no longer
  leaves the two schema-2 fixture specs red until someone runs
  `generate.mts --write` by hand. The 40 retained cases stay frozen: if their
  digest moves, the relock stops and restores every managed file.

- The ReplaceRange contract now states its supported-input envelope and the
  64-chunk equality limit (#440). A genuine no-op whose range touches more
  than 64 stored leaves is refused as `ClosureInsufficient`; one across 64
  leaves is `NoOp`, and an edit that differs only past the 64th leaf still
  commits through its witness. A `fragmented-16` deep-vector shape and
  `tests/replace_range_envelope.rs` pin all three through Echo's Tick. The
  deep vectors grow from 72 to 75 cases.

- Browser mount fixes from the #429 review. `mountJimBrowser` opens
  `options.initialFile` at startup through the workspace's normal file-open
  path, and keeps the default view when the option is omitted or names no file
  (#490, #504). When a buffer key is reopened, the browser Echo host keeps the
  existing buffer's text, head and version if its import is unchanged. If the
  file changed, it refuses the open the way the native host does (#505). If a
  persisted-storage read throws, the mount starts from the seed content (#524).

- The browser presenter (`src/web/canvas-presenter.ts`, split out of
  `mountJimBrowser`) draws packed `fgRGB`/`bgRGB` cell colors ahead of the
  `ColorRef`, which stays the fallback (#506). Underlined cells get an
  underline bar, space cells included, while a space still draws no glyph
  (#507). A runtime update that returns the same model no longer repaints;
  `paint()` and changed models still draw (#508). The grid is sized from the
  container's layout box, so a transformed container no longer shrinks it, and
  a `ResizeObserver` sends a resize on layout change until `stop()` disconnects
  it (#525).

- The Graft drawer never returns more lines than its row budget, in loaded,
  loading and empty views (#532).
- The bounded-read package-chain spec builds its two provider-copy fixtures
  from `git archive` of the pinned Echo commit, so an object-only source (a
  bare clone) is enough, and every chain run gets a clean Git environment (no
  ambient replace-object, directory or config variables). The replacement-ref
  test now asserts the replacement is live for plain Git, so it exercises the
  chain's own object admission with the production guard left on (#529).

- Translation placeholders expand every occurrence with literal value text
  (#542): a repeated `{name}` is replaced each time, and values such as `$&`
  or `{other}` are never re-expanded. Key bindings that differ only by letter
  case (`Ctrl+t`, `Ctrl+T`) now collide as the same chord (#538); Shift, Alt
  and Ctrl still distinguish bindings. Closing one drawer keeps focus on an
  already focused pane that stays visible (#534).
- Maintained docs name the current repositories (`flyingrobots/jim-editor`,
  `ambyte-lang/ambyte`, `flyingrobots/jim-warpspace`) and call the language and
  compiler Ambyte (#481), including the compiler commits that maintained
  READMEs cite for probes and measurements. Format identifiers, contracts,
  dated design records, the probe records under `edict/replace-range-probes/`,
  receipts, literal paths and earlier changelog entries keep their old names.

- The edit-schedule builders refuse a plan past capacity instead of sending a
  truncated schedule (#446). `rope::edit_schedule` and the reference TS
  builder check capacity before admitting each expansion and return
  `TooManyOccurrences` (more than 128) or `TooManyEdges` (more than 256), with
  the total the plan would need. New capacity vectors hold both builders to an
  exact-cap success and a one-over refusal over distinct and repeated
  subtrees. The fixture case `cyclic-right-endpoint` is now refused by the
  builder; its vector keeps the truncated input, so the operation's own
  `ContentIdentityMismatch` refusal stays tested. No other vector byte
  changes.

- The schema-2 row harness (`edict/replace-range/rope/runtime/`) derives its
  read grants from the installed package's `key_declaration`, as Echo's Tick
  does, instead of granting every rope edge type from the case list (#445).
  Each case checks its grants against the declaration, and a negative case
  withholds one range edge type the package reads and expects
  `Read(FootprintLawViolation)`. The harness now admits profiled packages:
  it takes the coordinate, authority and ceiling the package declares, sends
  the tariff and static bound as the semantic budget, and uses the Tick host
  policy's frame limits and range-edge cap (256).

- The schedule version-1 design record in DL-0159 now says first-reference
  row order is a new acceptance constraint (#484): a row permutation version 1
  accepted before #473 must be canonicalized before resubmission. The static
  bound and U increase recorded for #473 is attributed to the combined
  row-order and `bufferKey`-limit patch, not to either fix alone; the receipt
  charges stay fixture-specific and the static byte bound is not peak RSS.

- DL-0159 states the oversize-replacement refusal as two layers (#482): the
  published fixtures keep the model outcome `ResourceLimitExceeded` at
  `envelope`, while the pinned executable returns
  `BoundedRead(Evaluation(InvalidInput))` with no authored payload, which is
  what callers observe. It replaces the claim that the decode refusal is not
  a separate failure class. Fixture bytes and the Tick assertion are
  unchanged.

- The repository moves to `flyingrobots/jim-editor` and the compiler to
  `ambyte-lang/ambyte` (flyingrobots/jim#31). Issue templates, the pinned
  compiler checkout in CI, the README and the roadmap planning guide name the
  new locations; the toolchain and build locks are regenerated for the CI
  change. Dated design records and drafts keep their original links, which
  redirect. Format identifiers such as `jedit.text@2` and package names do not
  change.

- The `echo / no text intrinsic` scan no longer skips a gated test module
  (`#[cfg(test)] mod x;` or a gated `#[path]`) in a crate whose production
  text invokes a macro that could declare it, such as `y::decl!(x);` from
  another crate (#480). A macro is ruled out only as a standard macro, by its
  in-tree `macro_rules!` body, or by an entry in
  `scripts/ci/echo-macro-catalogue.json` (anyhow, serde_json, proptest,
  wit-bindgen, thiserror, serde, clap, bytemuck, wasm-bindgen, quote)
  checked against the exact version the invoking package locks. Attribute
  and derive macros count. A built-in derive name imported or glob-imported
  from another crate, an external glob beside a same-name Echo macro, a call
  whose arguments carry `mod`, macro-definition text inside a string, and
  Unicode macro names all keep the crate scanned (#489 review), as does a
  local path (named or glob) to a name some `pub use` takes from another crate. Echo
  `d1701c13` still reports 0 text names (413 files scanned).

- The `echo / no text intrinsic` scan now proves a Rust file test-only when
  only a `#[path]` attribute declares it and no production text names it
  (#477). Echo `d1701c13` loads `shared_bound_tests.rs` with
  `#[cfg(test)] #[path = "shared_bound_tests.rs"] mod shared_bound_tests;` in
  its lowerer and verifier, and the scan reported that test code as 14 text
  names. An ungated `#[path]` still pins the file it names, and a file no
  declaration names is still scanned.

- Jedit is relocked to Echo main `d1701c13` (#475): the batched promotion
  `d0a6e1cd` (echo#1327 arm-payload schema check, echo#1331/#1332 shared byte
  bound), the echo#1325 runtime allocation check `0e86d844` and the echo#1355
  cross-check refresh. Ambyte stays at `1f46a521`, the commit Echo pins.
  `scripts/deps/echo-edict-relock.mjs` moves every pin: the promoted provider
  package (`35bed8f5` to `ba3937dc`) moves the `jedit.text@1` lawpack digest
  (`2dd5a0ab` to `90913770`), the v1 oracle (`393dfdf8` to `319f22f4`) and the
  flat-cut package (executable subject `4633b590` to `fc696d1a`). The
  effect-bound ReplaceRange package rebuilt from the committed application is
  byte-identical (sha256 `5d1bacbd`, U 51,739,957,024). Its static bound falls
  to 62,448,675 steps and 140,027,481 bytes (was 62,456,867 and 140,247,641)
  because the lowerer and verifier promoted in `d0a6e1cd` (echo#1331/#1332,
  after the echo#1326 ruling that a branch arm's statement result costs no
  cell) price the same program lower; the figure equals the one Echo's
  cross-check records for these sources (echo#1355).
  The tick charges are unchanged: the runtime meters the same package.

- ReplaceRange refuses two malformed inputs it accepted (#473). A schedule
  row that no edge row names (an unreferenced Leaf row, for example) was never
  validated; every row must now be named, row 0 by occurrence 0 (the Head's)
  and each later row first by an edge row in arena order, or the schedule is
  refused as `ClosureInsufficient` at `closure-validation`. Both schedule
  builders already emit that order. `decodeBuffer` now refuses a schema-2
  `bufferKey` over 4,096 bytes with `FactMalformed` at `buffer-decode`. The
  package is rebuilt at Echo `6c02bc5e` (echo#1342) and Ambyte `1f46a521`
  (amblicit#455), where the #460 sources rebuild byte-identical, and the
  relock moves every pin there (`jedit.text@1` lawpack digest `b7ddcb85` to
  `2dd5a0ab`, v1 oracle `951f478a` to `393dfdf8`, with no change to v1's
  schema). Static bound 62,456,867 steps and 140,247,641 bytes (was
  62,392,239 and 139,943,636 at these pins); U is 51,739,957,024 (was
  50,529,665,367); committed edits cost 23,716 to 673,128 more units.

- Every authored ReplaceRange refusal now names its deciding check (#460). Each
  `jedit.text@2` obstruction carries `jedit.text@2.Decided =
  Record<check: Bytes<max=24>>`, replacing the `Detail` string no refusal
  ever carried; for example `text.ArithmeticOverflow({ check: b"counters" })`.
  `Plan.edict` returns the check with its code, and every `else` target and
  read arm in `ReplaceRange.edict` passes it. The package is rebuilt from the
  committed rope application with its committed budget, at Ambyte `64ddf531`
  (amblicit#449) and Echo `0c25cd73` (echo#1312, arm-payload lowering); the
  relock moves the toolchain and Cargo pins there (Ambyte `4805882c`); the rope
  profile pins stay at Echo `2801f9d9`'s, which `0c25cd73` publishes unchanged. The relock
  also moves the `jedit.text@1` lawpack digest (`682dafac` to `b7ddcb85`), the
  v1 oracle digest it carries and the schema-2 fixtures that record it, with
  no change to v1's schema. U is now
  50,529,665,367 and each committed edit costs 52 more units.
  `every_obstructed_row_names_its_deciding_check` passes on all 47 obstructed
  rows that reach the program; the other three of the 50 are refused at input
  decode (#462) and carry no payload.

- The three over-envelope additions (`equal-content-new-leaves`,
  `constructor-8193-bytes`, `constructor-8194-bytes`) now discharge through
  Echo's Tick and leave the gap register (#462). Ruling: the `Replacement`
  input type's `Bytes<max=4201>` is the v1 envelope's replacement limit, so
  Echo refusing the input at decode (`BoundedRead(Evaluation(InvalidInput))`,
  nothing written) is that envelope's executable boundary. The fixtures keep
  their specified `ResourceLimitExceeded` at `envelope`; the row runner
  expects the decode refusal only for a `ResourceLimitExceeded`/`envelope`
  row whose replacement exceeds the type's bound, and checks that bound
  against `Build.edict`. No lawpack, package or pin changes. DL-0159 records
  the ruling.

- CI runs the `native/jedit-echo-host` Rust tests on every pull request in a
  new `echo / jedit-echo-host tests` job, required through the `check`
  aggregate (#469). The ReplaceRange charge pins, schema-2 rows and negative
  cases no longer run only locally. The bounded-read wiring check and the
  proof harness pin the new job; the toolchain lock, build lock and Edict
  source-closure digest move with `ci.yml`.

- The rope ReplaceRange lawpack (`jedit.text@2`) now declares Echo's
  authored-effect ceilings as its budget, 2^29 steps and 256 MiB, where it
  declared 16 MiB (below its own 139,937,694-byte static bound) and
  2^53 - 1 steps (above Echo's step ceiling) (#465). The rope lawpack and
  application are re-pinned to Echo `2801f9d9`'s `echo.dpo@2` profile and
  `/v3` intrinsic catalog under `edict.core-cost/v2`, so the shipped lawpack
  builds as committed, with no harness rewrite. `tests/rope-static-bound.mjs`
  builds it with the pinned compiler and requires static bound ≤ declared
  budget ≤ Echo ceilings; CI runs it with the vendor rebuild, and
  `rope-static-bound.spec.mjs` covers the comparison. The vendor outputs and
  pinned sources are regenerated; the toolchain lock, build lock and source
  closure move with `ci.yml` and `package.json`.

- ReplaceRange charges are asserted (#458): `replace_range_tick.rs` now fails
  unless every cold, warm, reference and recovery receipt records its exact
  pinned charge (one-leaf 4,258,795, boundary 54,844,303, warm small
  4,264,102, warm large 24,583,429) and stays at most the package's declared
  bound U = 50,516,401,070. The bounded-read README names the current Echo
  pin `2801f9d9` for the low-U mutation lock.

- The five structural-edge additions now expect `ContentIdentityMismatch` at
  `closure-validation` (#461). Under schedule v1 the program authenticates
  each row over the edge set the schedule states, so a lawfully addressed
  node with a non-rope edge set fails identity before structure; the
  specification model now does the same. The row runner also runs all 27
  additions through Echo's Tick; three over-envelope rows are registered
  gaps until #462.

- The proof harness's `repeated_public_builds_preserve_core_and_package_bytes`
  runs two full public builds, about 70 s each on the CI runner, so its
  timeout is now 300 s instead of 120 s (#466). Its assertions are unchanged.
  The build lock and Edict source-closure digest move with the spec.

- The schema-2 row runner runs all 40 retained oracle rows through Echo's
  Tick at Echo main `2801f9d9`, Ambyte `bdf320bb` and package `b8315f0c`
  (#296, #450): `native/jedit-echo-host/tests/replace_range_rows.rs`. Each
  row is judged on its physical consequence in Echo's store (Head, Buffer
  version, created nodes and edges, exact write set, reachability and
  sharing, WAL restart), not on text alone. All 40 match the current checks.
  The host types an absent node as the Buffer, which fixes `missing-buffer`
  (#451); `malformed-buffer` gives `FactMalformed` since echo#1286 (#452).
  `head-line-count-overflow` is now a DL-0159 counterpart: the shape check
  decides its fixture as `MalformedRope`, and direct tests of the checked
  new head's line count at `u64::MAX` require `ArithmeticOverflow` at
  `counters` in the authored source and the specification model
  (`replace-range-model.mts`); the rope reader itself rejects the retained
  fixture as `MalformedRope` (#453). Obstructed rows are
  checked against their rejecting boundary's stage through a frame read set;
  naming every check is #460 (#454). New negative gates
  (`tests/replace_range_negative.rs`) refuse handwritten and re-encoded
  packages, caller patches and effects, and a fallback without the package.

- ReplaceRange through Echo's Tick (#436):
  `native/jedit-echo-host/tests/replace_range_tick.rs` seeds a schema-2 rope
  in Echo's graph store, builds the schedule with `rope::edit_schedule`,
  admits the compiler-produced ReplaceRange package under the echo#1123
  ceilings and submits a one-leaf and a boundary edit as effect Actions
  through `tick_once`. Pinned to Echo main `2801f9d9` and Ambyte `bdf320bb`,
  both commit. The receipt/history check and the result check are separate:
  the result check reads the text back from the committed rope and compares
  it with a byte-splice reference model. A warm second edit on the new basis
  commits too. The `recovery_*` tests kill a child writer on a filesystem WAL
  after acceptance and after the Tick; a fresh host recovers the receipt,
  state root and text of an uninterrupted run, and its next Tick applies
  nothing.

- The `echo / no text intrinsic` gate now scans every Echo Rust file outside
  a crate root's own `tests/`, `benches/` and `examples/` directories, so
  `build.rs`, nested crates, `xtask/` and test-named files or folders under
  `src` are covered (#455). A module is skipped only when every `mod` loading
  it is `#[cfg(test)]` or sits in a test-only parent. Harness crates under
  Echo's top-level `tests/` stay excluded as test tooling, unless production
  code pulls a file in with `#[path]` or `include!` (an unresolvable argument
  makes the whole crate scanned).
  Its step is renamed to "Check the listed text names are absent from pinned
  Echo production sources", and the toolchain lock, build lock and Edict
  source-closure digest move with `ci.yml`. The pin `1aac89b8` stays clean
  (379 files scanned).

- CI now checks that the listed text names are absent from Echo's scanned
  production sources (#296). The new required job
  `echo / no text intrinsic` scans Echo's production sources at every Echo
  commit jedit pins and fails on any ReplaceRange, rope, split/join/balance,
  `Buffer`, TextWindow or `jedit.text` name, in code or in a string literal.
  Today all three revisions checked (the pin `1aac89b8`, Echo main `baefb1c4`
  and the candidate `301390f3`) are clean. The validation-environment lock
  and build lock move with `ci.yml`. The check is lexical and path-filtered:
  it shows the names are absent from the scanned files, nothing broader.

- Relocked the compiler from Ambyte `fe87531d` to `bdf320bb` (design/ambyte-language with amblicit#440, #441 and the 4 MiB application-artifact limit); the host's Echo pin is unchanged. The `jedit.text@1` lawpack, the build and subject locks and the oracle source-set digest move with it. The relock now also moves the schema-2 row runner's Echo pin (`edict/replace-range/rope/runtime`, from `0d1f74a0`) and its lockfile.

- ReplaceRange's lawpack now carries its C019 key templates (amblicit#439),
  and its `outgoing` read names the edge types it reads, canonicalHead and
  anchor (#443). Without them Echo refused both #438 edits in the Tick with
  `Read(FootprintLawViolation)`: the footprint law allowed canonicalHead,
  but a Tick grants a range read only from a key naming its edge type
  (ruling C023). Writes are unchanged. With the rebuilt package both #438
  edits commit through `tick_once` on the candidate stack.

- ReplaceRange fits real-size documents in the 65,536-byte invocation input
  (#440, comparison (a)). Both schedule builders now expand only the branch
  occurrences the authored plan opens, instead of both outer spines of every
  sibling. The schema, content addresses, intent and static bound
  (62,392,118 steps) are unchanged. The largest complete invocation observed
  across the envelope script `measure/replace-range/envelope.mts` is 57,496
  bytes, down from over 200,000, with at most 176 nodes, 187 edges and 94
  occurrences. New deep-rope vectors hold the Rust builder to the TS one, and
  three fixture rows (`deep-avl-spanning-rebalance`,
  `deep-avl-interior-witness`, `repeated-subtrees-spanning-delete`) commit
  through the real intent.

- ReplaceRange's edit schedule leaves out the edited range when the witness
  lies in a boundary leaf (#432 item 2, first cut). Both builders now find
  the witness locally, seeking to start and stopping at the first
  difference, instead of rebuilding the document: a one-byte edit on a
  4 MiB rope visits at most 22 nodes, down from 2,047. A witness in an
  interior leaf keeps the range. New fixture rows
  `equal-length-differs-in-interior-leaf` and
  `equal-length-no-op-spans-interior-branches`, and three negative
  schedules pin the sparse-schedule evidence. Runtime steps on
  `equal-length-spans-interior-branches` fall 1,673,217 -> 1,537,309. The
  static bound (62,392,118 steps) and the large-document input sizes are
  unchanged. Measurement script: `measure/replace-range/large-documents.mts`.

- Jim builds the ReplaceRange edit schedule itself (#432, R5):
  `rope::edit_schedule` in the native host walks the schema-2 rope rows in
  Echo's graph store and writes the canonical invocation input. On all 62
  fixture cases it writes exactly the reference TS builder's bytes, checked
  against the new committed vectors `edit-schedule-v1.vectors.json`. The
  host's own edits still run on its schema-1 rope; nothing calls the builder
  in production yet. The witness text walk in both builders is bounded to
  65,536 node visits and 64 MiB; past either it names no witness.

- ReplaceRange checks every schedule occurrence's row (#432 F-3): an
  expanded occurrence naming a row other than its edge row's refuses with
  ClosureInsufficient, and occurrence 0 must name the basis Head's own row
  (ContentIdentityMismatch). New fixture row
  `equal-length-spans-interior-branches` and four negative schedules,
  including the range leaves dropped with and without the witness (F-2):
  both commit with the full schedule's effects. Static bound 62,334,416 ->
  62,392,118 steps; the 62 harness cases are otherwise unchanged.

- ReplaceRange checks an edit schedule that Jim sends in the input instead
  of reading a closure (#432, schedule version 1). Every named branch row is
  authenticated over its stated child ids, every leaf over its whole atom,
  and every expanded occurrence's children against those ids. A broken or
  stale schedule refuses. An equal-length edit may carry a witness byte that
  skips the no-op comparison; a missing or wrong witness falls back to the
  comparison, which alone reports NoOp. Static bound 83,964,734 ->
  62,334,416 steps (-25.8%) and 173,660,515 -> 139,888,542 bytes (-19.4%).
  Over the 61 echo#1124 harness cases on Echo main `fe06a8ef`, runtime
  steps total 21,010,967 -> 19,221,085, the largest case 1,395,558 ->
  1,111,227, and read bytes 154,545 -> 30,223. Effects and derivations are
  unchanged. `cyclic-right-endpoint` now refuses as ContentIdentityMismatch,
  the outcome its fixture row expects. Before, the closure read's bound
  refused it first as ResourceLimitExceeded.

- Fix ReplaceRange refusing an equal-length replacement that differs before
  the range's last leaf as ClosureInsufficient (#430). The no-op comparison
  stops at the first difference; it is now a closure fault only when it stayed
  equal and fell short of the end. New fixture row
  `equal-length-differs-in-first-leaf`.
- Build only the alternative an `if` selects in seven rope helpers
  (Plan.construct, Proposal.leafBytes and atomOf, Flat joinDown/joinUp,
  Build compareStepLive and fb2). Static bound 250,899,853 -> 249,823,396
  steps and 174,230,163 -> 173,660,515 bytes; a one-leaf edit's runtime
  charge 537,218 -> 453,583 steps.

- Cut the authored ReplaceRange's static bound from 318,495,046 to
  250,899,782 steps and from 192,599,123 to 174,230,099 allocated bytes.
  The closure selector decoded both the Branch and the Leaf fact of every
  candidate; it now decodes only the fact of the candidate's own kind. All
  60 echo#1124 harness cases keep their outcome, effects and derivation.

- CI now runs the rope specs and rebuilds the rope lawpacks' vendor outputs
  with the pinned compiler, failing on any byte difference. The rope lawpacks
  declare and read HostBasis, acceptedHostBasis and Import, so Echo derives a
  patch for every committed edit (#427).

- Cut the authored ReplaceRange's static bound from 422,569,326 to
  316,539,102 steps and from 266,680,880 to 190,891,987 allocated bytes
  (echo#1123, measured with the echo#1124 harness). Emission removes
  repeated ids with a per-kind, segmented scan instead of the 144-by-144
  one; a fresh branch's id and write use its own atom bound; the node writes
  loop over leaves and branches separately; and the fresh-node walk runs
  257 rounds instead of 512. Two schema-2 additions put equal content inside
  the envelope, so a proposal that ensured a node twice would fail them.

- Started the authored schema-2 persistent-rope `ReplaceRange` (#296).
  `edict/replace-range/rope/src/` adds generated octet tables and a
  canonical-CBOR atom codec with exact decoding, the schema-2 identity
  module, and the arena join law (branch, rotations, joinRight/joinLeft
  folds), prefix/suffix cut, reachable fresh nodes, fromBytes, the leaf
  rewrite and the no-op comparison, all as digest-pinned source modules, plus
  a generated `jedit.text@2` lawpack whose envelope constants a spec ties to
  every fold and list bound. A spec
  checks the generated source and the module pins. The modules compile to
  Core and Target IR at Ambyte `bdf320bb`.

- Jim changes one atom through Echo's `tick_once`. `native/jedit-echo-host`
  gains `atom_write` and the `jim-atom-write` binary: Echo's fixed
  compare-and-set operation is submitted as a WAL-acknowledged Action,
  committed by one tick, read back, and its receipt's commit, state roots and
  tick are checked against Echo's history. `tests/atom_write_recovery.rs`
  kills the writer after the acceptance record and after the tick record; a
  fresh process recovers each, commits exactly once, and reproduces the
  uninterrupted receipt bytes. `npm run echo:atom-write:prove` runs it. This is
  not an authored effect (flyingrobots/echo#1226, flyingrobots/echo#1227).

- Added the W9 low-`U` mutation run (flyingrobots/echo#1085 option 3) to Jim's
  CI as its own labelled step, and its calibration. It applies a vendored copy
  of Echo's `low-u-guard-unpriced.patch` (source path, Echo commit and SHA-256 in
  `edict/bounded-read/low-u/mutation.lock.json`, checked against Echo's object)
  to a scratch copy of the pinned Echo, so `U' = M + 7`; builds Jim's host and
  a package rewriter against it in a scratch target directory; produces the
  consistent low-bound package from Jim's own source; and drives the read
  through the host and the TypeScript adapter. It requires
  `ChargeExceedsBound { charge: M + 8, bound: M + 7 }`, equal to the oracle's,
  with no observation and no commit. The host now publishes that violation as
  `charge-exceeds-bound` with `charge` and `bound` (it was `other-violation`
  without a bound); `bound` is absent for other violations. A patch that leaves
  the price intact must fail the run, and only on an explicit `M + 8`: a missing
  or malformed calculation marker is a hard failure. The adapter now rejects a
  `charge-exceeds-bound` without a bound or with `charge <= bound`, and any
  other violation carrying a bound; a session-level check shows the violation
  retained nothing and a lookup returns it again (an ignored test the ordinary
  chain skips). The relock now moves the mutation lock's Echo commit, re-vendors
  the patch from it and checks its SHA-256 against Echo's, and runs both steps.

- Jim's bounded read now runs through Jim's product host and Echo's public
  `tick_once`, as the Jim part of Ambyte witness W9. `native/jedit-echo-host`
  gains `bounded-read-open`, `bounded-read-submit`, `bounded-read-tick`,
  `bounded-read-outcome` and `bounded-read-close` on its JSON-lines protocol, with a TypeScript port and adapter. The package
  Jim compiles from its own source carries the compiler's `semantic_bound`
  (`ambyte-tariff/2`, `U = 1,048,584`) and equals Echo's retained eleven-field
  package byte for byte (SHA-256 `a38f1b66...`). Driven through the adapter and
  asserted against the Ambyte specification's vectors: five bytes (T1, charge 13,
  and the same commit and observation after a restart over the WAL), empty (T2,
  8), missing slot (T3, 5), wrong type and non-atom (T4, 5), too large (T5, 5),
  `B = U` and `B = U - 1` (`SemanticBudgetExceeded`), no `ReadAtoms`
  (`CapabilityNotGranted`, charge 0), a stale read beside a committing peer
  (`RefusedStale`) and a read outside the aperture (`ReadOutsideAperture`). The
  low-`U` mutation run is the first entry of this section. A batch is validated whole before any
  write, bounded to Echo's 64-read admission window, and a request line, a
  session key, package, facts and open sessions have stated host ceilings
  (`limits.rs`); pending work is queryable, recovered after a reopen, and a tick advances it;
  `requestId` must be the first field of every request. The compiler pin moved to `fe87531d`
  (flyingrobots/amblicit#401) and the Echo pin to `1aac89b8`; the relock also
  moved the ReplaceRange pins (package identity `sha256:fb2aaaf1...`). This
  supersedes the frontier test of jedit#416.

- Restored Jim's authored bounded read (`edict/bounded-read/`, the
  `jedit.text.replace_range@1` atom read) and added it to the required package
  chain. The pinned compiler and Echo provider build it to Echo's retained
  bounded-read package byte for byte (SHA-256 `afd93170…`, since superseded by the eleven-field package `a38f1b66…`). The chain fails
  on any change to the source bytes, on a lawpack configuration change that
  alters the published lawpack closure, and on an application manifest that
  differs from Echo's fixture manifest (so the source, lawpack files and
  provider it selects cannot be redirected). The `quality` job checks that the
  chain step is wired into the required `check` aggregate. The ReplaceRange
  locks were regenerated only for the changed CI workflow bytes.

- Relocked Jedit to Echo main `d527f47176d506deae30d3ee4bbf36b924e7bb30` and
  Amblicit main `7dbcbc23d72705c5e224fc994a6c767881958912`, which carry the
  public rope prerequisites (ContentAddressV1 identity, typed-edge and guided
  closure reads, structured bounded effect execution). The relock regenerated
  the Echo host bindings, the vendored `jedit.text@1` lawpack, the proof locks
  and the ReplaceRange oracle source-set digest; the 40 oracle expectations are
  unchanged. The schema-2 fixture artifact now pins the regenerated oracle bytes.

- Published executable schema-2 ReplaceRange fixtures
  (`contracts/jedit/acceptance/replace-range-schema-2/`) for all 40 retained
  oracle ids plus schema-2 additions: exact facts, edges, ContentAddressV1 ids,
  footprints, effects and counters for committed rows; typed outcome, deciding
  check and precedence for obstructed rows. DL-0159 records the 12 counterpart
  decisions. A test validates the artifact without executing any row; the
  passing count stays 0/40 and the schema-1 oracle is unchanged.

- Defined the schema-1 to schema-2 ReplaceRange acceptance obligations in
  DL-0159 for all 40 retained oracle cases. Representation-specific fault
  counterparts remain explicit gaps; text agreement or resource refusals do
  not satisfy physical graph acceptance. The frozen oracle is unchanged.

- Recovered the authored rope character-boundary helper and digest-pinned draft
  module closures. The test-only helper witness now preserves the inventory's
  observed Echo checkout identity across current and historical field names,
  rejecting missing or conflicting provenance. Full rope acceptance remains open.

- Revised DL-0159 (Edict-authored rope) after review. Schema 2's direction
  stands; identity now follows Echo's `ContentAddressV1`; a new accepted host
  basis keeps "what Jim works against" apart from import provenance and
  `lastExport`; filesystem claims are limited to what their evidence supports
  (a best-effort export profile, recovery that classifies instead of inferring
  writes, one fenced export per file binding); the v1 resource envelope and its
  three failure classes are explicit; and acceptance splits into a
  representation gate and a file-crossing gate. The draft Edict sources and
  README follow, and every capability the rope needs has an owner issue.

- `scripts/deps/echo-edict-relock.mjs` moves Jedit to new Echo and Edict commits in
  one command: Echo pins, regenerated host bindings, the ReplaceRange oracle, the
  republished `jedit.text` lawpack and import digest, and every proof lock,
  followed by the package-chain proof. Run against the current pins it
  reproduces them byte for byte.

- Jim now runs on current Echo and Edict. The native host had been pinned to
  Echo `90f63ae` (2026-07-17), 1054 commits behind main, so Jim never exercised
  the Echo being built. It now builds against Echo main `0faaf58`, with contract
  bindings regenerated by that Echo's `echo-wesley-gen`. Executors read the
  graph through Echo's recording `ExecutionGraphView`, so every fact a plan
  reads is part of the execution's observed footprint, and receipts carry
  `InstalledInvocationEvidence`, of which the host accepts only the generated
  contract variant. The ReplaceRange schema, codec vectors, and oracle cases are
  byte-identical; only the oracle's source-set digest and its sidecar changed.
  That digest covers every path the oracle's `sourceSet` declares, including the
  host's `Cargo.toml` and `Cargo.lock`. The Edict package chain moves from
  Edict `2b4832e` and Echo `b314f7f` to Edict main `2ddc069` and Echo main: the
  `jedit.text` lawpack is republished for the new oracle digests, and the
  toolchain, build, and executable-subject locks are regenerated from a real
  build. The conformance runtime and every proof-harness regression pass on
  the new pins.

- Folded `VISION.md` and `docs/BEARING.md` into `README.md`. *Current posture*
  now holds current truth, the authority and artifact boundaries, the roadmap
  toward `Jim.edict`, and the hard gates; *Where Jim is going* holds the product
  promise, boundary doctrine, product goalposts, and non-goals. The README's
  Vim-parody introduction is unchanged. Every reference now points at the
  README sections.

- Removed obsolete documentation: completed or abandoned design cycles whose
  rules now live in code, specs, or canonical owners; documents for retired
  interfaces (the TypeScript text runtime, optic session, WASM transport, and
  structural-history generation); dated audit snapshots; the invalidated
  `v0.1.0` release material; the method backlog, retrospective, and graveyard
  directories; and five closed Edict probes. Still-binding rules moved into
  their owners, live ideas became GitHub issues, and links were repaired.
  `docs/method/documentation-lifecycle.md` now owns the rule that Git history
  is the archive, `docs/method/ci.md` documents CI planning, and `AGENTS.md`,
  `ARCHITECTURE.md`, `README.md`, `VISION.md`, `CODE_STANDARDS.md`, BEARING,
  the ownership map, and the Echo guides were corrected where they had drifted.
  Tests no longer read documentation at all: the specs that asserted Markdown
  wording (`audit-docs`, `design-cycle-policy`, `guide-path-references`,
  `echo-application-hosting-guide`, `rope-fact-inspector-design`, the Vim
  command-line teardown check, and the design-doc ledger half of
  `replace-range-law-cycle`) and the quality gate's `identity-doctrine-links`
  rule were removed, along with the now-empty `docs-release` CI shard, so a
  docs-only change runs build and quality but no test shard. Behavioural checks
  were kept, including the lawpack digest sidecars and the cutover guard.

- CI now runs ShellCheck (`scripts/ci/shellcheck.sh`, in the `quality` job) over
  every tracked shell script and over the pre-commit and pre-push launchers that
  `scripts/install-hooks.sh` generates, installed into a throwaway repository.
  The ReplaceRange proof locks were refreshed for the changed workflow bytes.

- Removed the unused direct `@modelcontextprotocol/sdk` dependency declaration.
  No Jedit code imports it; the SDK remains installed as a dependency of
  `@flyingrobots/graft`, at the version (1.32.1) the security update selected.
  The ReplaceRange proof locks were refreshed for the changed package bytes.

- Fixed reopening a file silently reusing a stale rope (#350). Opening a file
  now sends the SHA-256 digest and length of its raw bytes (or its absence) to
  the native Echo host, which records a `jedit.text.ImportAnchor.v1` fact in the
  same admitted Tick that creates the buffer: the file path, that basis, and
  the head built from those bytes. A later open reuses the buffer only when the
  anchor names the file's current basis; otherwise it is refused with a typed
  obstruction (`file-changed-since-import`,
  `file-and-buffer-changed-since-import`, or `import-anchor-missing`) and
  nothing is written, so unsaved edits survive and the disk never replaces the
  rope. File durability is clean only against the anchored head, so a reused
  buffer with edits stays dirty, and a buffer without an anchor is never
  assumed to match its file. The `createBufferWorldline` contract gains the
  import basis fields and was regenerated with `echo-wesley-gen`. Echo WALs
  written before this change still recover, but their buffers have no anchor, so
  reopening one is refused with `import-anchor-missing` (verified against a WAL
  written by the previous host). The anchor lives beside the
  rope facts, so their bytes and the ReplaceRange oracle corpus are unchanged.
  Rust tests cover unchanged reopen, external modification, unsaved edits, both
  sides changing, file appearance and disappearance across restart, and a
  missing anchor; a real-binary spec covers reopen across a host restart.

- Replaced the leftover Husky hook path with plain shell hooks in
  `scripts/hooks/`: pre-commit runs the quality gate and a TypeScript
  typecheck, and pre-push runs the full test suite. Both share
  `scripts/hooks/lib/enter-repository.sh`, which clears git's
  repository-local variables before running tools, with specs covering a
  normal clone and a linked worktree. Both hooks run in a temporary detached
  worktree of exactly the commit being recorded: pre-commit checks out the
  tree `git write-tree` builds (so intent-to-add files are absent,
  skip-worktree files present, and attributes staged), and pre-push tests the
  commit each pushed ref will point to, whatever the checkout contains; it
  does not test intermediate commits, so it says nothing about bisectability.
  The temporary worktree ignores the caller's sparse checkout and local
  replacement objects, and installs its own dependencies with `npm ci`,
  which refuses a manifest its lockfile disagrees with. Specs run the real
  hook entrypoints with `npm` and `npx` stubbed, isolated from global Git
  configuration. Enable them with `scripts/install-hooks.sh`, which writes
  launchers into the repository's own hooks directory (so they move with the
  clone), refuses any `core.hooksPath` override in any scope or linked
  worktree before changing anything, refuses when a registered worktree is
  unavailable to check or a hook slot holds a symbolic link (even a dangling
  one) or a hook it did not install, writes the launchers before removing a
  legacy `core.hooksPath`, and restores that setting if any later step fails
  or the result would not take effect. Each launcher decides from the commit
  being recorded or the commits being pushed, not from the worktree's files
  (pre-commit reads the tree `git write-tree` builds, so an intent-to-add
  hook does not count as recorded):
  a hook the recorded tree or a pushed tip contains must run and must be
  recorded with executable mode `100755`, and deleting or unstaging a hook,
  dropping its executable mode, or merging it away is refused because the
  full history had it. A shallow clone cannot show that its history never
  had a hook, so a launcher there refuses rather than skipping.
- Corrected the canonical ownership document to describe the executable pure
  flat-text reference separately from the unfinished stateful rope and installed
  release. The historical basis-identity probe now supplies its own matching
  frozen lawpack closure instead of copying the current application's closure.
  Build-time and runtime checksum checks refuse historical input drift.

- Added DL-0159, a draft representation for the Edict-authored rope: schema 2
  with typed Echo edges for every structural relation, canonical CBOR facts,
  content-addressed immutable nodes, and an import anchor tying every head to
  its file. The graph holds only the current rope; Echo's ticks and receipts
  own history, and retention of superseded nodes is Echo's policy.
- Added complete, not-yet-compiling drafts of `ReplaceRange` in Edict source
  under `edict/replace-range/draft/`: a flat-text semantic reference and the
  persistent AVL rope. Their README classifies every blocker by owner and
  states the evidence plan. They are not part of the application gate.
- Repinned the ReplaceRange Edict application to Edict main `e60411fc` and
  Echo main `9b3b9396` (provider and pure evaluator), with Rust 1.96.0 as Edict
  now requires. The verified executable subject is byte-identical to the
  earlier candidate pins; only the build closure changed. The leaf-slice and
  range-assembly probe sources now build against Edict main; the Buffer decoder
  still refuses at lexing.
- Fixed the Edict package-chain harness to use Cargo's reported executable path
  when CI redirects build output with `CARGO_TARGET_DIR`. The regression compiles
  and executes the real pinned package without a default-path compiler binary;
  compiler, provider, evaluator, and application artifact identities are unchanged.
- Added a separate Docker-only state-read ordering probe for ReplaceRange. It
  reproduces Edict's refusal of an effect-dependent basis guard and confirms
  that removing the guard reaches an unsupported-provider refusal. This is
  development evidence, not stateful execution; existing producer pins remain
  unchanged. Ordered Target IR is tracked in flyingrobots/edict#218.
- Added the Jedit-owned `ReplaceRange.edict` application root and canonical
  `jedit.text@1` lawpack publication. With Edict #201, its executable integration
  gate now proves that real source lowers into generic pure Target IR and reaches
  Echo's checked lowerer through the exact generic pure target configuration.
  Echo's generic pure-program lowerer now emits the exact compiler-produced
  package, and its structurally separate verifier independently accepts the
  package relation. The integration gate pins clean Edict and Echo revisions,
  verifies the committed lawpack closure without repairing it, and rejects
  authoritative-input mutation outside its disposable build root. Runtime
  evaluation and rope mutation remain unimplemented.
- Made `ReplaceRange` corroborate the selected Head/root byte extent and exact
  requested-range materialization before no-op classification, so truncated or
  absent retained roots fail with a typed malformed-rope obstruction.
- Extended split-boundary corroboration through every enclosing retained branch,
  so zero and internal insertions cannot preserve false aggregate metrics.
- Made every zero-width `ReplaceRange` split boundary perform cycle-safe Blob,
  leaf-extent, and UTF-8 validation before preserving adjacent rope structure.
- Made exact-end `ReplaceRange` validation corroborate every retained branch
  byte, UTF-16, line-break, and height aggregate on its endpoint path.
- Made exact-end `ReplaceRange` validation reject cyclic retained rope links
  with a typed malformed-fact obstruction instead of looping indefinitely.
- Scoped the ReplaceRange historical planner checkpoint to provenance only.
- Cross-checked every committable `ReplaceRange` corpus result against its
  authenticated basis and patched Buffer, Head, Rewrite, and Diff fact chain.
- Made strict `ReplaceRange` corpus validation preserve Echo's canonical patch
  phase ordering and ascending node identity order within each phase.
- Made strict `ReplaceRange` corpus validation decode every committable patch
  attachment through its declared native fact type, require canonical bytes,
  and authenticate the keyed or content-addressed node identity.
- Hardened the strict ReplaceRange corpus mutation harness so a negative witness
  cannot pass solely because its test re-encoding changed canonical member order.
- Made `ReplaceRange` refuse to produce a `MutationPlan` from a selected basis
  Head unless its retained bytes reproduce its content address, are canonical,
  and name the target Buffer. The structurally separate retained-consequence
  gate now proves the same laws.
- Made the DL-0158 final-audit ledger exhaustive. The release test now parses a
  closed claim grammar, binds every named claim to its retrospective section
  and complete ordered source-citation set, and rejects hidden, malformed,
  missing, extra, or displaced evidence links.
- Made every retained-rope coordinate and metric calculation used by
  `ReplaceRange` fail with a typed arithmetic obstruction instead of panicking
  in debug builds or wrapping in optimized builds. Adversarial leaf, branch,
  and resulting-Head witnesses prove legacy parity and zero parent mutation;
  exact-end insertion now authenticates its retained Leaf/Blob extent.
- Added an independent byte-splice oracle for successful `ReplaceRange` cases.
  Internally consistent retained graph evidence is refused unless its
  materialized text equals the declared basis prefix, replacement, and suffix.
- Tightened retrospective source citations from commit-level presence to exact
  claim-bearing paths and lines, including distinct stale- and foreign-basis
  anchors and the serialized update command itself.
- Bound every exact digest in the `ReplaceRange` retrospective to independently
  hashed schema, codec-vector, and oracle bytes plus their committed sidecars.
  The evidence ledger can no longer drift for only one artifact class.
- Bound the published fact type-ID domain to the pinned Echo `warp-core`
  implementation for every declared Jedit fact. The schema keeps a named
  publication constant without claiming ownership of Echo's identity law.
- Extended the canonical fact-string golden vector through the maximum Unicode
  scalar U+10FFFF. Conformance now proves supplementary scalars remain literal
  four-byte UTF-8 and cannot be emitted as surrogate escapes.
- Made retained `ReplaceRange` consequence validation recompute the keyed
  Buffer identity in both the basis and result graphs. Mutually consistent
  Buffer facts retained under the wrong node address now fail closed.
- Made the production `ReplaceRange` planner emit a closed typed obstruction
  reason at each decision site while retaining its exact legacy `HostError`.
  Oracle evidence consumes that reason; non-structural host failures cannot
  mint semantic categories, and order/bounds diagnostics remain distinct.
- Strengthened the `ReplaceRange` stale- and foreign-basis witnesses to prove
  the retained causal relationships they claim. A stale basis must be the
  direct ancestor of the target Buffer's canonical Head, while a foreign basis
  must be the canonical Head of its own retained Buffer.
- Made the `ReplaceRange` lawpack updater run only its exact serial writer tests
  before the complete locked reader/conformance pass, eliminating an
  update-time race against stale committed resources.
- Replaced the member-name-only `ReplaceRange` oracle check with a typed
  raw-byte contract. Envelope identities, source provenance, canonical
  identifier and UTF-8 lexemes, invocation bytes, footprints, patches, result
  metrics, no-partial-mutation obstruction evidence, member order, whitespace,
  and final-newline framing now fail closed.
- Enforced the published `ReplaceRange` oracle-invocation lexical law. Strict
  conformance now rejects uppercase, malformed, or wrong-width identifiers and
  odd, malformed, or non-UTF-8 replacement-byte encodings.
- Added a retained-consequence consistency gate to the `ReplaceRange` oracle.
  Buffer, Head, Rewrite, and Diff identities, cross-links, ranges, metrics, and
  planner summaries must agree before result evidence can be published.
- Qualified every flattened `ReplaceRange` oracle footprint and patch
  identifier by the corpus WARP. Generation and local fixture application now
  reject foreign-WARP node, edge, and attachment keys before projection.
- Replaced free-form `ReplaceRange` oracle obstruction strings with an
  exhaustive semantic enum and published strict corpus, terminal, footprint,
  patch, and result shapes. Conformance now rejects unknown fields and semantic
  obstruction codes.
- Bound the native Cargo manifest and lockfile into the published
  `ReplaceRange` oracle source-set digest, so generator provenance now includes
  exact feature and dependency selection.
- Replaced the fabricated `ReplaceRange` noncanonical-basis fixture with
  distinct retained stale-head and real foreign-head obstruction witnesses.
  Both causal postures now prove that planning yields no patch and leaves the
  parent graph unchanged.
- Hard-cut production text authority to the real Echo WASM boundary. Jim now
  requires and initializes a configured Echo kernel before constructing the
  workspace; when the generated Jim Edict package is unavailable, every text
  operation returns a typed obstruction instead of falling back to TypeScript.
  The full-snapshot fixture, local graph-rope executor, installed-contract
  transport, handwritten EINT/Wesley codecs, local admission and scheduling
  loop, WSC authority, submission ledger, receipt correlation, and direct save
  fallback are deleted from product source.
- Removed the handwritten `TextBufferSessionPort` and `TextBufferOptic`
  mutation corridor. Product code retains only app-owned request and returned
  evidence shapes for the replaceable installed-operation seam; Echo-issued
  identities remain opaque. Test doubles live under `spec/` and require
  explicit injection.
- Removed process-local undo/redo snapshots, operation sequencing, worldline
  mutation commands, and the locally manufactured Echo History drawer. Vim
  undo/redo keys cannot mutate text until retained Echo receipts and installed
  Edict inverse operations exist. Causal gutter comparisons now use only
  materialized save or import evidence.
- Extended the production cutover guard to reject fake, fixture, or in-memory
  implementations in `src/`, deleted authority modules, handwritten text
  mutation ports, and process-local undo/redo stacks.
- Replaced per-insert range-why index cloning and full sorting with deterministic
  binary insertion. Checkpoint and anchor association buckets remain ordered and
  duplicate-free without repeated O(N log N) sorts as retained evidence grows.
- Corrected malformed range-why observation limits to fail with the stable
  range-limit obstruction instead of misreporting an invalid UTF-8 byte range.
  Byte-range validation remains a separate failure boundary.
- Made cursor-anchored range evidence panel state atomic. A dedicated factory
  derives the basis head from the report, range panels require an active buffer,
  ordinary panels cannot carry a stray causal basis, and runtime validation
  rejects forged report/basis pairs from untyped callers.
- Made the full-snapshot test transport fail closed with a dedicated typed
  range-why obstruction. Snapshot fixture metadata cannot be promoted into
  causal provenance; tests that need `:why` must inject graph-backed rope
  authority with retained evidence.
- Made the range-why fact budget constrain actual graph work. Narrow windows now
  traverse only the overlapping root-to-leaf region plus the UTF-8 boundary
  byte, branch and blob reads count toward `inspectedFactCount`, and checkpoint
  and anchor indexes return deterministic bounded slices instead of cloning and
  sorting their complete contents during an observation.
- Hardened the range-why observation boundary against faulty injected runtimes.
  Returned query coordinates must equal the requested UTF-8 range, complete
  coverage must match it exactly, and partial coverage must remain inside it
  before Jim accepts or renders the evidence.
- Aligned range-why historical-text bounds across the codec and domain. A zero
  byte budget is now valid while CR-06 traverses provenance facts without
  materializing historical text; future deleted-text readers must debit that
  budget before returning historical bytes.
- Preserved typed graph-rope observation obstructions across the installed
  transport boundary, so range evidence limits and other text-authority
  refusals reach clients as their original stable codes instead of collapsing
  into a generic query-runtime error.
- Connected causal gutter and footer explanations to the same structured,
  basis-pinned range report used by `:why`. Applied gutter readings expose
  report-backed rewrite/diff/tick evidence only when every identity is also
  supported by the causal marker; stale or mismatched reports contribute no
  explanation. While the panel is active, the lower-right posture cites exact
  head, tick, optional anchor, and coverage evidence, omits unsupported claims,
  and localizes its labels across every installed locale.
- Added range-origin witnesses for untouched imports, retained rewrites,
  checkpointed heads, and unsupported generated-text attribution. Rewrite
  reports now expose a typed producer-evidence obstruction instead of treating
  the transitional `author` field as causal proof. Ordinary Jim checkpoint
  declarations no longer request Echo anchors implicitly; explicit anchoring
  remains a separate operation that fails closed without an injected Echo
  admission capability.
- Replaced prose-only range explanations with a persistent, cursor-anchored
  causal evidence panel. The panel derives bounded detail rows from the same
  machine-readable range report, preserves opaque head/leaf/blob/rewrite/diff/
  receipt/checkpoint identities, wraps long identifiers, renders below the
  source line or above when space is exhausted, and closes when the cursor,
  active buffer, admitted head, focus owner, or `Esc` invalidates its basis.
- Added the bounded, basis-pinned `whyRange` query to the generated hot-text
  contract and installed Echo transport. Graph-rope observations now return
  ordered head/leaf/blob fragments with actual imported or rewrite origins,
  distinct rewrite/diff/text-tick receipt identities, checkpoint declarations,
  and optional anchor associations. Product `explainRange` no longer reverse
  walks local `TickMetadata` or aliases one identifier as another; unsupported
  authorities, invalid bases, and exceeded evidence bounds fail closed.
- Designed the CR-06 runtime-backed range-why contract and rope fact inspector.
  One bounded, basis-pinned observation will supply the human panel, developer
  inspector, gutter/footer explainers, and machine output with fragmented
  head/leaf/blob/rewrite/diff/text-tick/checkpoint evidence. Checkpoint
  declarations remain separate from optional Echo anchor associations, stale
  evidence fails closed, and standalone token-driven mockups cover wide,
  narrow, and extra-small terminal profiles.
- Added receipt-backed gutter execution posture. Applied `+`, `~`, and `-`
  markers now require retained graph-rope tick-receipt support; `?` identifies
  an app proposal that has not become causal history, and `!` identifies an
  obstructed proposal without fabricating Echo identity. The bounded causal
  line-diff reading is now version 4 and exposes opaque tick-receipt fact IDs at
  reading, line-marker, and deletion-marker scope. Optimistic projections hide
  stale admitted line coordinates until a basis-matched reading is available.
- Added dedicated normal and dimmed causal-gutter theme tokens for background,
  ordinary/current line numbers, rule, inserted, modified, deleted, pending,
  and obstructed roles.
  Every token now carries the named `surface` background, built-in light and
  dark themes witness at least 3:1 contrast with a named `ink` fallback, and
  source rendering no longer borrows syntax tokens or exposes terminal-default
  backgrounds. A `Dim gutter` setting selects the dimmed token set and reports
  the old and new value through the standard settings toast.
- Added a causal gutter comparison-basis setting with `Last save`, `Import`,
  `Selected checkpoint`, and `Selected tick` choices. Selected history evidence
  keeps Echo-returned head, tick, checkpoint, and receipt identities opaque;
  missing evidence fails closed. Changing the setting refreshes only a bounded,
  disposable causal-line reading, and stale results cannot apply after the
  active buffer, admitted head, or selected comparison head changes.
- Added an explicit workspace buffer durability model that keeps pending Jim
  intents, Echo-admitted rope heads, saved-file projection bases, local Git
  commits, and remote Git durability independent. Queuing an edit no longer
  advances the durability model's causal head, admitted edits do not silently
  move its saved-file basis, and a checkpoint declaration is associated with a
  saved projection only when both name the same opaque rope head. Git posture
  remains explicitly unknown until supplied by an external Git observer.
- Derived authoritative file dirtiness from the current Echo-admitted rope head
  and the last successful host projection basis. Pending or obstructed intents
  no longer counterfeit an admitted change, checkpoint declarations no longer
  clear unsaved edits, and only a successful export of the current head moves
  the file basis back to clean. Missing-file opens now require an explicit
  host-absence basis instead of inferring causal evidence from a legacy boolean.
- Reworked the lower-right footer posture around the five durability layers:
  pending intent, admitted causal head, saved/exported file basis, local Git,
  and remote Git. Cursor `line:col` remains separate UI state, Git readings stay
  unknown until externally observed, and oversized status claims are omitted
  whole instead of being clipped into misleading fragments on narrow terminals.
- Added versioned text-window materialization provenance and a bounded,
  disposable cache. Cache coordinates now name the requested rope head, exact
  branded UTF-8 coverage, request namespace, observer plan, materializer
  version, and policy. Stale or unsupported entries fail closed, materialized
  projection bytes are metered separately from retained authoritative bytes,
  and cache eviction cannot mutate rope history. Local cache digests and
  request-frontier labels are explicitly acceleration metadata, not Echo
  identities or admitted frontier evidence.
- Separated authoritative rope line-count summaries from disposable line-offset
  indexes. Text-window observers now rebuild versioned indexes from complete,
  basis-pinned UTF-8 head coverage, isolate equal head labels across
  worldlines, preserve Unicode and CRLF byte boundaries, reuse indexes for
  bounded reads, and evict mismatched projections without changing history or
  `:why` evidence.
- Required every product text-window materialization to name an opaque rope
  head and branded UTF-8 byte range. Historical windows now resolve retained
  head authority rather than current session state, and generated readings use
  a minimal immutable text-basis record instead of fabricating complete
  `RopeHead` metadata from bounded bytes.
- Added explicit UTF-8 byte, UTF-16 code-unit, and zero-based line-column
  coordinate adapters for graph-backed text. Coordinate conversion now rejects
  split surrogate pairs, split UTF-8 sequences, CRLF-interior positions, and
  out-of-bounds coordinates; workspace edit plans preserve branded byte
  offsets until the transitional text-session serialization boundary.
- Quarantined retained full-root text authority behind an allowlisted guard
  witness: the only permitted `HotTextBufferState.roots` readers are the type
  definition, the production-unsafe full-snapshot fixture, root-fact evidence
  emission, and the transport schema. The witness flags `state.roots` access
  directly and any roots binding in files that name the retained-root types,
  independent of binding shape; it is a source-pattern tripwire, not a type
  checker.
- Added a dist/source parity witness so stale compiled artifacts for deleted
  sources cannot mask missing imports in dist-driven specs, cycle proofs, or
  release gates; the RED run caught and removed two real orphaned artifacts.
- Named undo and redo in command provenance and settlement evidence: `u` and
  `ctrl+r` now produce `history`-family command events (so `:why` and the
  footer explain reversals), edit settlements carry additive
  `provenanceKind` and `reversedReceiptId` fields referencing the reversed
  edit's settlement receipt, and the WSC history listing exposes them to
  agent-facing JSON surfaces. History events keep their `history:` event
  identity and refresh their receipt summary at settlement, and Shift+U is
  never classified as the undo key. Reversal correlation follows request
  identity through the undo/redo stacks and resolves to admitted receipts in
  the serialized operation sequencer, including edits still unsettled when a
  history command is queued.
  The sequencer's receipt index is an acceleration structure, not retained
  evidence: after resolving a queued reversal, it prunes request receipts that
  are no longer reachable from the editor's undo or redo history.

- Added WF-0154, the E-Brake goalpost (issue #267), locking in four audit
  remediations: undo/redo settlements named as reversals in provenance (the
  mechanism already submits Echo replacement edits), a title-scene freeze
  guard, chain-threaded root-id allocation replacing the process-global
  counter, and an executable doc-path witness with an `ADVANCED_GUIDE.md`
  rewrite. Corrected the stale BEARING claim that production undo/redo is
  unsupported.
- Added a generic projection review payload viewer so jedit can display bounded
  provider-owned review payloads for Edict Core and Echo Target IR projection
  lanes without interpreting, validating, lowering, executing, canonicalizing,
  or assigning semantic meaning to those payloads.
- Added a generic Graft projection-lane panel so jedit can render
  provider-neutral projection state, digest, metadata, and bounded summaries
  while preserving the current Edict Core and Echo Target IR display and
  avoiding runtime, debugger, REPL, execution, or admission claims.
- Updated the Graft dependency to 0.11.1 and added a display-only Edict
  projection lens for dirty `.edict` buffers. The Graft drawer can now show
  upstream Edict Core and Echo Target IR projection state, domains, targets,
  and digests without jedit compiling Edict, executing Echo, or admitting Jim
  artifacts.
- Added a display-only obstruction receipt lane to the Graft drawer so upstream
  Edict/Echo projection receipt facts can show outcome kind, Target IR digest,
  reason kind, and reason payload without jedit executing Echo, admitting Jim
  artifacts, rendering a receipt digest, or interpreting obstruction semantics.
- Added WF-0121 for Strand/Braid Worldline UX, locking in copy-on-write
  strands, braid preview/admission, TTD observer commands, and agent-isolated
  proposal strands as the product lane after the current trust/provenance work.
- Updated the Graft dependency to 0.10.1 so the default Colorful prose
  projection path accepts real `colorful 0.2.1` numeric IR identifiers.
- Updated the Graft source-highlighter adapter to consume Graft 0.10.0, warm the
  real parser runtime before default projections, and map Colorful prose spans
  for `.txt` buffers when `colorful >= 0.2.1` is available on `PATH`.
- Pinned the Jim causal product roadmap around the
  `explain -> preview -> admit -> recover` loop; added WF-0108 for Jim Command
  Provenance And `:why` and moved release planning off the active roadmap.
- Stabilized Vim repeat-search match identity so `n` and `N` preserve the same
  `matchId` for the same physical match while exposing traversal direction as a
  separate fact.
- Added `VimSearchDirections` as the runtime truth for Vim repeat-search
  direction values used by editor state and search motion resolution.
- Added runtime paragraph-motion tokens and rejection for invalid paragraph
  motion names instead of silently treating them as backward paragraph motions.
- Routed Vim motion resolution through runtime strategy tags so structural,
  search, paragraph, section, primitive, target-shape, and range-policy behavior
  are normalized once at the resolver boundary.
- Added the next Jim/Vim power-move runtime batch: transformed dot-repeat
  metadata, `gu`/`gU`/`g~` case operators, `J`/`gJ` line joins, local marks
  with exact and line jumps, and `:q!`/`:quit!` forced quit commands.
- Fixed the idle title-scene performance governor so slow ray-traced frames
  stay in low-rate cached rendering until the refresh window expires instead
  of bouncing between slow traced frames and fast cached frames.
- Added FPS-style title-screen camera controls: `w` and `s` move along the
  camera view vector, `a` and `d` strafe, mouse movement rotates the look
  vector, Space jumps, and Shift crouches with slower movement.
- Restored and populated the default bunny title scene's surrounding authored
  geometry with varied spheres and boxes, a raised camera, mixed materials, and
  wall-clock day/night lighting.
- Stopped the startup file selector from auto-opening or reopening from the
  title screen so it cannot steal Vim command-completion Tab or Enter keys.
- Added live invalid-command footer feedback while typing unknown Vim command
  fragments such as `:exi`.
- Retired the retained startup file drawer's duplicate type-to-search input so
  command mode is the only type-to-open surface.
- Added localized command-mode footer hints and catalog-backed Vim command
  completion copy.
- Documented the completed Vim command-line completion surface in the technical
  teardown, design retrospective, and docs-release closeout witness.
- Added an unavailable-preview lower mode for Graft-backed editor completions
  so adapter failures can render honestly through the shared popup.
- Added render witnesses for editor completion documentation, source-definition,
  and causal-history preview kinds.
- Added a Graft outline-backed editor symbol completion provider witness that
  renders through the shared inline completion popup.
- Added an editor-context completion registry seam that can return the same
  provider-neutral inline completion items used by Vim command completions.
- Highlighted invalid Vim command-line input in the footer and added a
  localized help message for unrecognized commands.
- Added a title ray allocation facts contract for the zero-allocation title
  rendering roadmap.
- Added honest title-scene profile allocation witness facts for deterministic
  Braille bunny workloads, including retained-heap lower-mode evidence.
- Rendered the startup file selector rows through Bijou's browsable list
  surface, added themed scrollbar affordance for overflowing directories, and
  made Escape dismissal recoverable from the title screen with Enter or `o`.
- Fixed the title intro timeline so `FLYINGROBOTS PRESENTS` fades before the
  `jedit` logo, the `jedit` logo fades before the startup file browser appears,
  and the modal still opens at the 7 second boundary.
- Split the CI contract shard into `contract-api` and `cycle-proofs`, and added
  a Bijou-only package dependency fast path that runs `contract-api`,
  `echo-authority`, `title-rendering`, `workspace-ui`, and the Echo release gate
  instead of the full shard set.
- Restored generated structural-history descriptor sources into CI shard jobs
  so `cycle-proofs` can typecheck source contracts from the shared build
  artifact.
- Fixed Echo-hosted normal-mode undo and redo so `u` and `Ctrl-R` submit
  production text replacement edits through Echo instead of emitting an
  unsupported runtime-error toast.
- Fixed Echo-hosted production text save so `Ctrl-S` requests a full-buffer
  export aperture before writing a file, preventing bounded viewport readings
  from truncating long files on disk.
- Preserved jedit contract root history in the Echo-facing runtime state so
  tick and checkpoint facts do not reference roots without corresponding root
  facts.
- Updated architecture and user-facing documentation to describe the
  structural-history GraphQL authority slice, build-generated Wesley metadata,
  and the current fake-versus-real Echo witness posture.
- Routed the current replace/tick in-memory adapter boundary through generated
  structural-history `replaceTextRange` Wesley operation metadata while leaving
  the transitional TypeScript runtime executor unchanged. The metadata is now
  generated during build/test from `wesley-cli` 0.0.4 instead of being checked
  in as source.
- Added the canonical structural-history GraphQL schema for text revisions,
  admitted replace events, edit groups, checkpoints, provenance, command
  status, and evidence-bearing readings, plus readiness coverage and an
  authority note that keeps the in-memory TypeScript model transitional.
- Fixed docs file-size witness line counting so a trailing LF or CRLF does not
  add a phantom line.
- Documented and named the quality-gate catch-depth convention: catch bodies
  continue the surrounding `try` nesting level rather than adding a new level.
- Fixed `max-statements-25` accounting so nested executable statements count
  toward the function statement limit instead of only top-level body entries.
- Split quality-gate ratchet fixtures into a dedicated spec file so the legacy
  gate spec stays within the 500-line file-size doctrine.
- Split quality-gate syntax counting into a dedicated module so the executable
  gate stays within the 500-line file-size doctrine.
- Fixed nesting-depth accounting so `catch` clauses share the surrounding
  `try` control level instead of adding a false extra nesting level.
- Ratcheted the quality gate to reject non-structural inline comparison and
  switch-case literals in `src/app` and `src/domain`, with boundary-scope regression
  coverage and settings key actions moved to symbol-backed runtime tokens.
- Ratcheted the quality gate to reject runtime function bodies with more than
  25 top-level statements, with isolated regression coverage that does not
  overlap the function-length ratchet.
- Ratcheted the quality gate to reject runtime function nesting deeper than
  four levels, with deterministic regression coverage for over-nested control
  flow.
- Ratcheted the quality gate to reject hand-authored source lines above 160
  characters, with generated source exempted and current overlong readability
  debt split into human-scale declarations and helpers.
- Ratcheted the quality gate to reject runtime functions above 35 body lines
  and cyclomatic complexity above 8, with deterministic regression fixtures and
  targeted source splits to keep the current tree clean.
- Ratcheted the quality gate to reject raw `throw new Error`, non-`as const`
  type assertions, and runtime functions with more than five parameters, with
  regression fixtures for each rule.
- Ratcheted the quality gate to reject direct boolean parameters, anonymous
  public option bags, and runtime import fan-in above twelve imports per file.
- Split workspace key dispatch into focused reducers with structural regression
  coverage for import fan-in, parameter count, function length, nesting, and
  cyclomatic complexity, and serialized the test runner to prevent concurrent
  `dist` rebuild races.
- Preserved the backtick perf toggle while workspace overlays such as settings
  and the scene picker are open.
- Addressed the latest PR #8 CodeRabbit follow-up by adding typed codec and
  runtime-id errors, centralizing notification/profiler/workspace animation
  tokens, hardening scene-load failure conversion, and localizing footer
  context labels.
- Addressed the current PR #8 CodeRabbit follow-up by centralizing workspace
  runtime message and footer i18n tokens, making graft lifecycle timestamps
  deterministic through the runtime clock, preserving scene-load failure detail,
  and tightening the remaining review-standard docs and magic-number nits.
- Addressed the follow-up PR #8 review pass by splitting the oversized
  workspace keybinding spec, tightening runtime token objects, hardening
  read-only/editor lifecycle behavior, and adding deterministic regression
  coverage for profiler, graft, scene-loader, and mesh-footprint fixes.
- Addressed PR #8 review feedback for built-in scene resolution, editor mode
  transitions, contract runtime IDs, scene math, markdown detection, and
  reviewer-requested runtime constants.
- Fixed raytracer column math intersection which caused caps to be hollow when viewed from above or below.
- Added a new `.jedit-scene` file format for defining scenes and created a scene loader adapter.
- Added an interactive Scene Picker overlay to the title screen (toggleable via `F5`) for loading `.jedit-scene` debug scenes.
- Fixed naive RTL string reversal in footer that corrupted UI labels; now correctly utilizes Bijou surface blitting.
- Fortified the Bijou i18n adapter object traversal logic to enforce safe property access.
- Added the app-facing text buffer optic GraphQL contract so Wesley can compile
  product-safe `createBuffer`, `replaceRange`, and `textWindow` surfaces while
  tests reject runtime coordinate root nouns and id-shaped variants from the
  app SDL.
- Introduced the first `TextBufferOptic` capability wrapper: app-facing code can
  create a buffer, apply a `replaceRange` intent, and read a bounded text window
  through the optic while raw runtime coordinates remain below the optic/session
  boundary.
- Defined the first `ReadBasisHandle` boundary for optic/session bootstrap:
  transport-backed `textWindow` calls now accept an opaque read-basis handle
  while the adapter resolves the handle into existing runtime coordinates, and
  handle IDs are deterministic diagnostic tokens rather than buffer keys or
  substrate coordinates. The registry now rejects cloned/forged handles by
  object identity instead of trusting `id` replay.
- Hardened the real Echo WASM Stack Witness basis regression so it asserts the
  encoded request coordinate comes from the resolved read basis instead of
  inspecting request-construction source text.
- Moved the real Echo WASM Stack Witness fixture basis behind a witness-only
  optic session resolver so request construction no longer directly references
  Echo's raw fixture worldline id.
- Updated the real Echo WASM Stack Witness runner to delegate package
  construction to Echo's `scripts/build-warp-wasm-package.sh` instead of
  duplicating Echo's `wasm-pack` invocation in jedit.
- Added an opt-in real Echo WASM Stack Witness 0001 transport witness that
  proves `ReadingEnvelope + QueryBytes("hello")` can be consumed through the
  existing jedit transport boundary when `JEDIT_ECHO_WASM_MODULE` is set.
- Hardened the witness tooling so Wesley emission does not depend on a global
  CLI, the Echo WASM runner resolves sibling paths explicitly, and the real
  transport witness asserts Echo artifact identity before mapping test bytes.
- Added a Stack Witness 0001 jedit consumer spec that walks create, edit, and
  bounded text-window observation through the Echo-shaped transport port.
- Added a hot-text contract readiness spec that verifies the authored SDL and
  generated Wesley operation metadata stay aligned before the deferred Echo Rust
  binding cutover.
- Established a GitHub Actions CI workflow to automatically run build, tests, and quality checks on every push and pull request.
- Fixed settings navigation on the title screen by routing settings keys before
  title camera controls.
- Improved settings interaction by accepting both the literal space character
  and the canonical 'space' key string for activating rows.
- Documented the `JEDIT_WESLEY_ROOT` checkout requirement for contract codegen
  and added a regression test that keeps the README example executable.
- Added explicit runtime decoders for Graft MCP outline and structural diff
  payloads so malformed tool results fail at the adapter boundary.
- Copied the title bunny OBJ asset during `npm run build` and made startup mesh
  loading return structured failures instead of silently swallowing asset errors.
- Bounded title-logo spring evaluation to a short settling window so repeated
  frame renders no longer replay full animation cycles per letter.
- Replaced title-screen camera/seed positional arguments with explicit render
  options so regression tests pin deterministic scene seeds independently of
  camera angle.
- Stabilized title-screen checkerboard floor contrast across built-in dark and
  light themes by deriving explicit floor dark/light material roles before
  lighting and reflections.
- Added geometry-based title-screen floor shadows and subtle caustic-style
  highlights inside the shader material path.
- Rendered the title logo as a smaller lower-screen solid/hatch glyph overlay
  instead of mixing it into the Braille raytrace shader.
- Added Bijou spring-driven title-screen camera controls so arrow-key orbit and
  zoom changes ease smoothly instead of stepping instantly.
- Added Monokai-, Solarized-, Dracula-, Nord-, and Catppuccin-inspired built-in
  jedit themes through the shared theme builder pipeline.
- Added light/dark theme companion metadata, generated opposite-mode fallback
  themes, authored Solarized companion overrides, and a settings row for
  toggling the current theme mode.
- Added deterministic seeded title-scene generation with randomized initial
  camera placement, mixed sphere/column geometry, varied materials, and
  non-overlapping object footprints.
- Fixed a settings-screen crash caused by starting the Bijou runtime before
  settings handlers were initialized, corrected the Markdown preview footer to
  use `f3` as a source/preview toggle, and added duplicate keybinding checks.
- Bounded title-camera spring updates with a fixed timestep so slow terminal
  frames cannot make arrow-key camera motion explode.
