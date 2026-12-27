import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { cleanGitEnv, git } from './git-fixture-helpers.mjs';
import { GENERIC, fixture } from './echo-scan-fixture.mjs';
import { forbiddenNames, isProductionSource, pinnedEchoRevisions, scanEchoRevision } from '../scripts/ci/echo-no-text-intrinsic.mjs';

const GATE = fileURLToPath(new URL('../scripts/ci/echo-no-text-intrinsic.mjs', import.meta.url));

function gate({ echo, jedit }) {
  return spawnSync(process.execPath, [GATE, echo, jedit], { encoding: 'utf8', env: cleanGitEnv() });
}


test('the gate passes an Echo whose production code has no text concepts', () => {
  const result = gate(fixture({ 'crates/warp-core/src/lib.rs': GENERIC }));
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /1 production source files scanned, 0 text names/);
});

test('the gate fails on a ReplaceRange branch in Echo production code', () => {
  const result = gate(fixture({
    'crates/warp-core/src/lib.rs': `${GENERIC}pub fn dispatch(op: &str) { if op == "edit" { replace_range(); } }\n`,
  }));
  assert.equal(result.status, 1);
  assert.match(result.stdout, /crates\/warp-core\/src\/lib\.rs:2 ReplaceRange/);
});

test('the gate fails on a text intrinsic named only in a string literal', () => {
  const result = gate(fixture({ 'crates/echo-edict-pure/src/intrinsics.rs': 'const NAMES: &[&str] = &["jedit.text.splitLeaf"];\n' }));
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Jim text namespace/);
});

test('the gate fails when no production source is found to scan', () => {
  const result = gate(fixture({ 'README.md': 'rope\n' }));
  assert.equal(result.status, 1);
  assert.match(result.stdout, /0 production source files scanned/);
});

test('every forbidden concept is recognised in code', () => {
  const names = (line) => forbiddenNames(`${line}\n`).map((hit) => hit.name);
  assert.deepEqual(names('struct RopeNode;'), ['rope']);
  assert.deepEqual(names('fn to_text_window() {}'), ['TextWindow']);
  assert.deepEqual(names('enum Kind { Buffer }'), ['Buffer']);
  assert.deepEqual(names('fn rebalance() {}'), ['balance']);
  assert.deepEqual(names('fn split_leaf() {}'), ['split/join of rope structure']);
  assert.deepEqual(names('fn join_nodes() {}'), ['split/join of rope structure']);
});

test('generic byte buffers, property names and string splitting are not text concepts', () => {
  assert.deepEqual(forbiddenNames('let mut buffer = ContentBuffer::new(); let p = property; s.split(","); path.join("a");\n'), []);
});

test('comments and cfg(test) items are not production code', () => {
  const source = [
    '// ReplaceRange is Jim\'s operation, not Echo\'s.',
    '/* a rope */',
    'pub fn apply() {}',
    '#[cfg(test)]',
    'mod tests {',
    '    const NAME: &str = "replaceRange}";',
    '    #[test] fn rope() { let _ = \'{\'; }',
    '}',
    '#[cfg(test)]',
    'use crate::Rope;',
    'pub fn after() { split_leaf(); }',
  ].join('\n');
  assert.deepEqual(forbiddenNames(source).map((hit) => [hit.line, hit.name]), [[11, 'split/join of rope structure']]);
});

test('test, bench and example paths are not production sources', () => {
  assert.equal(isProductionSource('crates/warp-core/src/engine.rs'), true);
  assert.equal(isProductionSource('packages/echo-renderer-three/src/core/scene.ts'), true);
  for (const file of ['crates/warp-core/tests/rope.rs', 'crates/warp-core/benches/x.rs',
    'crates/warp-core/examples/x.rs', 'xtask/tests/x.rs', 'tests/harness/src/main.rs',
    'packages/echo-renderer-three/src/__tests__/x.ts', 'packages/p/src/x.spec.ts', 'docs/rope.md']) {
    assert.equal(isProductionSource(file), false, file);
  }
});

// #455: production is not decided by a test-like file name or by the crate layout.
test('test-named files under src, build scripts, nested crates and xtask are production sources', () => {
  for (const file of ['crates/warp-core/src/engine/tests.rs', 'crates/warp-core/src/engine_tests.rs',
    'crates/warp-core/build.rs', 'crates/a/b/src/lib.rs', 'crates/a/b/build.rs', 'build.rs',
    'xtask/src/main.rs', 'xtask/build.rs']) {
    assert.equal(isProductionSource(file), true, file);
  }
});

test('an ungated production item in a test-named src file is reported', () => {
  const { echo, revision } = fixture({
    'crates/x/src/lib.rs': `${GENERIC}mod foo_tests;\n`,
    'crates/x/src/foo_tests.rs': 'pub fn replace_range() {}\n#[cfg(test)]\nmod t { fn rope() {} }\n',
  });
  const { hits } = scanEchoRevision(echo, revision);
  assert.deepEqual(hits.map((hit) => [hit.file, hit.line, hit.name]), [['crates/x/src/foo_tests.rs', 1, 'ReplaceRange']]);
});

test('a test-named file is skipped only when every mod loading it is cfg(test)', () => {
  const rope = 'pub fn rope() {}\n';
  const { echo, revision } = fixture({
    'crates/x/src/lib.rs': `${GENERIC}#[cfg(test)]\nmod gated_tests;\nmod a;\n#[path = "b/inner_tests.rs"]\nmod renamed;\n`,
    'crates/x/src/gated_tests.rs': rope,
    'crates/x/src/undeclared_tests.rs': rope,
    'crates/x/src/a.rs': '#[cfg(test)]\npub(crate) mod tests;\n',
    'crates/x/src/a/tests.rs': rope,
    'crates/x/src/b/mod.rs': '#[cfg(test)]\nmod inner_tests;\n',
    'crates/x/src/b/inner_tests.rs': rope,
  });
  const { files, hits } = scanEchoRevision(echo, revision);
  assert.equal(files, 5);
  assert.deepEqual(hits.map((hit) => hit.file).sort(), ['crates/x/src/b/inner_tests.rs', 'crates/x/src/undeclared_tests.rs']);
});

// #477: Echo loads a test module from a sibling file with a gated `#[path]`
// (`#[cfg(test)] #[path = "shared_bound_tests.rs"] mod shared_bound_tests;`).
test('a file loaded only by a gated path attribute is skipped; an ungated or undeclared one is scanned', () => {
  const rope = 'pub fn rope() {}\n';
  const { echo, revision } = fixture({
    'crates/x/src/lib.rs': `${GENERIC}mod ops;\n`,
    'crates/x/src/ops.rs': `${GENERIC}#[cfg(test)]\n#[path = "gated_tests.rs"]\nmod gated_tests;\n`
      + '#[path = "open_tests.rs"]\nmod open_tests;\n',
    'crates/x/src/gated_tests.rs': rope,
    'crates/x/src/open_tests.rs': rope,
    'crates/x/src/nested/gated_tests.rs': rope,
  });
  const { hits } = scanEchoRevision(echo, revision);
  assert.deepEqual(hits.map((hit) => hit.file).sort(), ['crates/x/src/nested/gated_tests.rs', 'crates/x/src/open_tests.rs']);
});

// #478 review: a commented or gated path attribute never hides a file that an
// inline production module loads.
test('a path attribute does not hide a file an inline production module loads', () => {
  const rope = 'pub fn rope() {}\n';
  const cases = [
    ['crates/x/src/lib.rs', `${GENERIC}pub mod inner { pub mod x; }\n#[cfg(test)]\n#[path = "inner/x.rs"]\nmod x_test;\n`,
      'crates/x/src/inner/x.rs'],
    ['crates/x/src/lib.rs', `${GENERIC}// see #[path = "inner/x.rs"]\npub mod inner { pub mod x; }\n`, 'crates/x/src/inner/x.rs'],
    ['crates/x/src/a.rs', `${GENERIC}pub mod deep { pub mod x; }\n#[cfg(test)]\n#[path = "deep/x.rs"]\nmod t;\n`,
      'crates/x/src/a/deep/x.rs'],
    ['crates/x/src/lib.rs', `${GENERIC}pub mod r#x;\n#[cfg(test)]\n#[path = "x.rs"]\nmod t;\n`, 'crates/x/src/x.rs'],
    ['crates/x/src/lib.rs', `${GENERIC}macro_rules! m { ($n:ident) => { pub mod $n; } }\nm!(x);\n#[cfg(test)]\n#[path = "x.rs"]\nmod t;\n`,
      'crates/x/src/x.rs'],
    ['crates/x/src/lib.rs', `${GENERIC}macro_rules! m { ($k:tt) => { pub $k x; } }\nm!(mod);\n#[cfg(test)]\n#[path = "x.rs"]\nmod t;\n`,
      'crates/x/src/x.rs'],
  ];
  for (const [declarer, source, loaded] of cases) {
    const files = { 'crates/x/Cargo.toml': '', [declarer]: source, [loaded]: rope };
    if (declarer !== 'crates/x/src/lib.rs') files['crates/x/src/lib.rs'] = `${GENERIC}mod a;\n`;
    const { echo, revision } = fixture(files);
    assert.deepEqual(scanEchoRevision(echo, revision).hits.map((hit) => hit.file), [loaded], declarer);
  }
});

test("a path attribute does not hide a file another crate's included text declares", () => {
  const { echo, revision } = fixture({
    'crates/x/Cargo.toml': '',
    'crates/y/Cargo.toml': '',
    'crates/y/decl.rs': 'pub mod x;\n',
    'crates/x/src/lib.rs': `${GENERIC}include!("../../y/decl.rs");\n#[cfg(test)]\n#[path = "x.rs"]\nmod t;\n`,
    'crates/x/src/x.rs': 'pub fn rope() {}\n',
  });
  assert.ok(scanEchoRevision(echo, revision).hits.some((hit) => hit.file === 'crates/x/src/x.rs'));
});

// #455 review round 1: only a crate root's own tests/, benches/ and examples/
// are test targets; a module folder of that name under src is not.
test('a test-like folder under src is production', () => {
  for (const file of ['crates/x/src/tests/mod.rs', 'crates/x/src/fixtures/load.rs', 'crates/x/src/examples/a.rs',
    'crates/x/src/benches/b.rs', 'crates/x/fixtures/f.rs']) {
    assert.equal(isProductionSource(file), true, file);
  }
});

test('folder modules are skipped only when gated, transitively', () => {
  const rope = 'pub fn rope() {}\n';
  const { echo, revision } = fixture({
    'crates/x/Cargo.toml': '',
    'crates/x/src/lib.rs': `${GENERIC}mod tests;\n#[cfg(test)]\nmod gated;\nmod helper;\n`,
    'crates/x/src/tests/mod.rs': rope,
    'crates/x/src/gated/mod.rs': 'mod inner;\n',
    'crates/x/src/gated/inner.rs': rope,
    'crates/x/src/helper.rs': 'fn f() { include!("loose_tests.rs"); }\n#[cfg(test)]\nmod loose_tests;\n',
    'crates/x/src/helper/loose_tests.rs': rope,
  });
  const { files, hits } = scanEchoRevision(echo, revision);
  assert.equal(files, 4);
  assert.deepEqual(hits.map((hit) => hit.file).sort(), ['crates/x/src/helper/loose_tests.rs', 'crates/x/src/tests/mod.rs']);
});

// #455 review round 2: a target-directory file pulled into production by
// `#[path]` or `include!` is production.
test('a tests/ file named by a production path attribute or include is scanned', () => {
  const { echo, revision } = fixture({
    'crates/x/Cargo.toml': '',
    'crates/x/src/lib.rs': `${GENERIC}#[path = "../tests/fixtures/corpus.rs"]\nmod corpus;\nfn f() { include!("../examples/inc.rs"); }\n`,
    'crates/x/tests/fixtures/corpus.rs': 'pub fn rope() {}\n',
    'crates/x/examples/inc.rs': 'let _ = "rope";\n',
    'crates/x/tests/other.rs': 'pub fn rope() {}\n',
  });
  const { files, hits } = scanEchoRevision(echo, revision);
  assert.equal(files, 3);
  assert.deepEqual(hits.map((hit) => hit.file).sort(), ['crates/x/examples/inc.rs', 'crates/x/tests/fixtures/corpus.rs']);
});

// #455 review round 3 (Codex on 640acd9).
test('include with a space before the bang still names the included file', () => {
  const { echo, revision } = fixture({
    'crates/x/src/lib.rs': `${GENERIC}mod host;\n#[cfg(test)]\nmod engine;\n`,
    'crates/x/src/host.rs': 'include !("engine.rs");\n',
    'crates/x/src/engine.rs': 'pub fn rope() {}\n',
  });
  assert.deepEqual(scanEchoRevision(echo, revision).hits.map((hit) => hit.file), ['crates/x/src/engine.rs']);
});

test('a Cargo target root is production even if a cfg(test) mod also loads it', () => {
  const { echo, revision } = fixture({
    'crates/x/Cargo.toml': '[[bin]]\nname = "worker"\npath = "src/worker.rs"\n',
    'crates/x/src/lib.rs': `${GENERIC}#[cfg(test)]\nmod worker;\n`,
    'crates/x/src/worker.rs': 'pub fn rope() {}\nfn main() {}\n',
  });
  assert.deepEqual(scanEchoRevision(echo, revision).hits.map((hit) => hit.file), ['crates/x/src/worker.rs']);
});

test('a package source with regex characters in its name is scanned', () => {
  const { echo, revision } = fixture({ 'packages/ui/src/+page.ts': 'export const a = 1;\n' });
  assert.deepEqual(scanEchoRevision(echo, revision), { files: 1, hits: [] });
});

// #455 review round 4 (Codex and CodeRabbit on 5f29af7).
const ropeHits = (files) => {
  const { echo, revision } = fixture(files);
  return scanEchoRevision(echo, revision).hits.map((hit) => hit.file).sort();
};
const ROPE = 'pub fn rope() {}\n';

test('a [[test]] target path is not promoted to production', () => {
  assert.deepEqual(ropeHits({
    'crates/x/Cargo.toml': '[[test]]\nname = "suite"\npath = "tests/suite.rs"\n',
    'crates/x/src/lib.rs': GENERIC, 'crates/x/tests/suite.rs': ROPE,
  }), []);
});

test('an include! the scan cannot resolve keeps the whole crate scanned', () => {
  assert.deepEqual(ropeHits({
    'crates/x/Cargo.toml': '',
    'crates/x/src/lib.rs': `${GENERIC}mod host;\n#[cfg(test)]\nmod engine;\n`,
    'crates/x/src/host.rs': 'include!(concat!("engine", ".rs"));\n',
    'crates/x/src/engine.rs': ROPE, 'crates/x/tests/t.rs': ROPE,
  }), ['crates/x/src/engine.rs', 'crates/x/tests/t.rs']);
});

test('an inline production module keeps its file children production', () => {
  assert.deepEqual(ropeHits({
    'crates/x/src/lib.rs': `${GENERIC}#[cfg(test)]\nmod a;\n#[cfg(not(test))]\nmod a { pub mod b; }\n`,
    'crates/x/src/a.rs': 'pub mod b;\n', 'crates/x/src/a/b.rs': ROPE,
  }), ['crates/x/src/a/b.rs']);
});

test('a path inside an inline module with a directory override is followed', () => {
  assert.deepEqual(ropeHits({
    'crates/x/Cargo.toml': '',
    'crates/x/src/lib.rs': `${GENERIC}#[path = "../tests"]\nmod shared {\n    #[path = "engine.rs"]\n    pub mod engine;\n}\n`,
    'crates/x/tests/engine.rs': ROPE,
  }), ['crates/x/tests/engine.rs']);
});

test('children of a pulled-in target-directory module are production', () => {
  assert.deepEqual(ropeHits({
    'crates/x/Cargo.toml': '',
    'crates/x/src/lib.rs': `${GENERIC}#[path = "../tests/helper/mod.rs"]\nmod helper;\n`,
    'crates/x/tests/helper/mod.rs': 'pub mod child;\n', 'crates/x/tests/helper/child.rs': ROPE,
  }), ['crates/x/tests/helper/child.rs']);
});

test('an auto-discovered binary is production even if a cfg(test) mod loads it', () => {
  assert.deepEqual(ropeHits({
    'crates/x/src/bin/main.rs': '#[cfg(test)]\nmod worker;\nfn main() {}\n',
    'crates/x/src/bin/worker.rs': `${ROPE}fn main() {}\n`,
  }), ['crates/x/src/bin/worker.rs']);
});

test('a Rust file whose name is not an identifier does not crash the scan', () => {
  assert.deepEqual(ropeHits({ 'crates/x/src/lib.rs': GENERIC, 'crates/x/src/[.rs': ROPE }), ['crates/x/src/[.rs']);
});

// #455 review round 5 (Codex on a8f57c3).
test('a module a custom binary root loads is production', () => {
  assert.deepEqual(ropeHits({
    'crates/x/Cargo.toml': '[[bin]]\nname = "worker"\npath = "src/worker.rs"\n',
    'crates/x/src/lib.rs': `${GENERIC}#[cfg(test)]\nmod engine;\n`,
    'crates/x/src/worker.rs': 'mod engine;\nfn main() {}\n', 'crates/x/src/engine.rs': ROPE,
  }), ['crates/x/src/engine.rs']);
  assert.deepEqual(ropeHits({
    'crates/x/src/lib.rs': `${GENERIC}#[cfg(test)]\nmod engine;\n`,
    'crates/x/src/bin/w.rs': '#[path = "../engine.rs"]\nmod engine;\nfn main() {}\n', 'crates/x/src/engine.rs': ROPE,
  }), ['crates/x/src/engine.rs']);
});

test('build scripts and xtask are scanned', () => {
  const { echo, revision } = fixture({
    'crates/x/build.rs': 'fn main() { let _ = "rope"; }\n',
    'xtask/src/main.rs': 'fn split_leaf() {}\n',
  });
  const { files, hits } = scanEchoRevision(echo, revision);
  assert.equal(files, 2);
  assert.deepEqual(hits.map((hit) => [hit.file, hit.name]), [['crates/x/build.rs', 'rope'], ['xtask/src/main.rs', 'split/join of rope structure']]);
});

test('the scan reports the files it read', () => {
  const { echo, revision } = fixture({ 'crates/a/Cargo.toml': '', 'crates/a/src/lib.rs': GENERIC, 'crates/a/tests/t.rs': 'fn rope() {}\n' });
  assert.deepEqual(scanEchoRevision(echo, revision), { files: 1, hits: [] });
});

// Review round 1 (CodeRabbit on #447): three ways the stripping failed open.
test('characters outside the BMP in a comment do not hide the next line', () => {
  assert.deepEqual(forbiddenNames('// 😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀\nrope();\n').map((hit) => hit.line), [2]);
});

test('a comment opener inside a single-quoted JavaScript string does not hide code', () => {
  assert.deepEqual(forbiddenNames("const value = '/*';\nreplaceRange();\n", 'x.ts').map((hit) => hit.line), [2]);
  assert.deepEqual(forbiddenNames("export const name = '// ReplaceRange';\n", 'x.ts').map((hit) => hit.name), ['ReplaceRange']);
});

test('a cfg(test) item ends at its own semicolon, not one inside brackets', () => {
  assert.deepEqual(forbiddenNames('#[cfg(test)]\nconst NAMES: [&str; 1] = ["rope"];\npub fn ok() {}\n'), []);
});

test('JavaScript block comments do not nest', () => {
  assert.deepEqual(forbiddenNames('/* a /* b */\nreplaceRange();\n', 'x.ts').map((hit) => hit.line), [2]);
});

test('a comment opener inside a JavaScript regex literal does not hide code', () => {
  assert.deepEqual(forbiddenNames('const punctuation = /[/*]/;\nreplaceRange();\n', 'x.ts').map((hit) => hit.line), [2]);
  assert.deepEqual(forbiddenNames('const p = /\\/\\*/g;\nreplaceRange();\n', 'x.ts').map((hit) => hit.line), [2]);
  // Division is not a regex: `a / b / rope` still reports rope.
  assert.deepEqual(forbiddenNames('const q = a / b / rope;\n', 'x.ts').map((hit) => hit.name), ['rope']);
});

// Review round 3 (CodeRabbit and Codex on #447, head 20144fb).
test('a test-only constant runs through its initializer blocks to its semicolon', () => {
  assert.deepEqual(forbiddenNames('#[cfg(test)]\nconst NAME: &str = if true { "ok" } else { "rope" };\npub fn ok() {}\n'), []);
});

test('a cfg(test) enum variant or field ends at its comma or the closing brace', () => {
  const lines = (source) => forbiddenNames(source).map((hit) => hit.line);
  assert.deepEqual(lines('pub enum Kind {\n#[cfg(test)] TestOnly,\nReplaceRange }\npub fn replace_range() {}\n'), [3, 4]);
  assert.deepEqual(lines('pub enum Kind {\nA,\n#[cfg(test)] Rope }\npub fn replace_range() {}\n'), [4]);
});

test('nested template literals do not hide code', () => {
  assert.deepEqual(forbiddenNames('const value = `${`/*`}`;\nreplaceRange();\n', 'x.ts').map((hit) => hit.line), [2]);
  assert.deepEqual(forbiddenNames('const s = `outer ${`inner /*`} end`;\nreplaceRange();\n', 'x.ts').map((hit) => hit.line), [2]);
  assert.deepEqual(forbiddenNames('const s = `a ${ { k: "}" }.k } b`;\nreplaceRange();\n', 'x.ts').map((hit) => hit.line), [2]);
});

test('a Cargo source without a query still names its Echo revision', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'pins-'));
  t.after(() => rmSync(root, { recursive: true }));
  git(root, 'init', '-q');
  const sha = 'a'.repeat(40);
  const lock = 'b'.repeat(40);
  writeFileSync(path.join(root, 'Cargo.lock'), `source = "git+https://github.com/flyingrobots/echo#${sha}"\n`);
  mkdirSync(path.join(root, 'edict/replace-range'), { recursive: true });
  writeFileSync(path.join(root, 'edict/replace-range/edict.toolchain-lock.json'), JSON.stringify({ echo: { commit: lock } }));
  git(root, 'add', '.');
  assert.deepEqual(pinnedEchoRevisions(root), [sha, lock]);
});

test('a comma in a test-only item header does not end the item', () => {
  assert.deepEqual(forbiddenNames('#[cfg(test)]\nimpl<A, B> Pair<A, B> { fn rope() {} }\npub fn ok() {}\n'), []);
  assert.deepEqual(forbiddenNames('#[cfg(test)]\nfn f<T>() where T: Clone, T: Copy { rope() }\npub fn ok() {}\n'), []);
});

test('a raw C string literal does not hide code', () => {
  const source = 'const A: &CStr = cr"\\";\nconst B: &str = "/*";\npub fn replace_range() {}\n// */\n';
  assert.deepEqual(forbiddenNames(source).map((hit) => hit.line), [3]);
});

// Review round 4 (Codex on #447, head e6625c4).
test('a test-only const fn ends at its own brace', () => {
  assert.deepEqual(forbiddenNames('#[cfg(test)]\nconst fn helper() -> usize { 1 }\npub fn replace_range() {}\n').map((hit) => hit.line), [3]);
  assert.deepEqual(forbiddenNames('#[cfg(test)]\npub const unsafe fn h() {}\npub fn replace_range() {}\n').map((hit) => hit.line), [3]);
});

test('a regex statement after a control-flow condition does not hide code', () => {
  assert.deepEqual(forbiddenNames('if (true) /[/*]/.test("x");\nreplaceRange();\n', 'x.ts').map((hit) => hit.line), [2]);
  assert.deepEqual(forbiddenNames('while (a) /[/*]/.exec(b);\nreplaceRange();\n', 'x.ts').map((hit) => hit.line), [2]);
  // A call's closing parenthesis is still followed by division.
  assert.deepEqual(forbiddenNames('const q = f(a) / rope;\n', 'x.ts').map((hit) => hit.name), ['rope']);
});

// Superseded by the round-5 ruling below: package comments are scanned, so a
// name in one fails closed rather than being stripped.
test('template substitutions cannot hide code', () => {
  assert.deepEqual(forbiddenNames('const s = `${1 /* rope */}`;\n', 'x.ts').map((hit) => hit.name), ['rope']);
  assert.deepEqual(forbiddenNames('const s = `a ${x // rope\n} b`;\nreplaceRange();\n', 'x.ts').map((hit) => hit.line), [1, 3]);
  assert.deepEqual(forbiddenNames('const s = `rope ${x}`;\n', 'x.ts').map((hit) => hit.name), ['rope']);
});

// Review round 5 (Codex on #447, head ffd6288). Ruling: JavaScript and
// TypeScript sources are scanned raw, without comment stripping, so no
// lexing gap (regex context, JSX text, templates) can hide code. A name in a
// package comment fails closed.
test('JavaScript sources are scanned raw, so a lexing gap cannot hide code', () => {
  assert.deepEqual(forbiddenNames('const p = /* punctuation */ /[/*]/;\nreplaceRange();\n', 'x.ts').map((hit) => hit.line), [2]);
  assert.deepEqual(forbiddenNames('const label = <span>/*</span>;\nreplaceRange();\n', 'label.tsx').map((hit) => hit.line), [2]);
  assert.deepEqual(forbiddenNames('// rope\n', 'x.ts').map((hit) => hit.name), ['rope']);
});

test('a cfg(test) field with a generic type ends at its own comma', () => {
  assert.deepEqual(forbiddenNames('pub struct S {\n#[cfg(test)] field: Result<u8, Rope>,\npub value: u8 }\n'), []);
  assert.deepEqual(forbiddenNames('pub struct S {\n#[cfg(test)] f: fn(u8) -> Option<u8>,\npub rope: u8 }\n').map((hit) => hit.line), [3]);
});

// Review round 6 (CodeRabbit and Codex on #447, head 592a6e4).
test('a shifted discriminant does not open generic arguments', () => {
  assert.deepEqual(forbiddenNames('enum K {\n#[cfg(test)]\nTest = 1 << 2,\nReplaceRange,\n}\n').map((hit) => hit.line), [4]);
  // Even an unbalanced `<` cannot carry removal past the enclosing brace.
  assert.deepEqual(forbiddenNames('enum K {\n#[cfg(test)]\nTest = A<B,\nReplaceRange,\n}\n').map((hit) => hit.line), [4]);
});

test('a const-generic brace does not end a test-only field', () => {
  assert.deepEqual(forbiddenNames('pub struct S {\n#[cfg(test)] field: G<{1}, Rope>,\npub value: u8 }\n'), []);
});

test('a field named union or default is a field, not an item', () => {
  assert.deepEqual(forbiddenNames('pub struct S {\n#[cfg(test)]\nunion: u8,\npub rope: u8,\n}\n').map((hit) => hit.line), [4]);
  assert.deepEqual(forbiddenNames('pub struct S {\n#[cfg(test)]\ndefault: u8,\npub rope: u8,\n}\n').map((hit) => hit.line), [4]);
  assert.deepEqual(forbiddenNames('#[cfg(test)]\nunion U { a: u8, b: u16 }\npub fn replace_range() {}\n').map((hit) => hit.line), [3]);
});

// Review round 7 (Codex on #447, head 123b0a9).
test('a const-generic brace in a test-only signature does not end the item', () => {
  assert.deepEqual(forbiddenNames('#[cfg(test)]\nfn helper() -> G<{ 1 }> { let rope = (); G }\npub fn replace_range() {}\n').map((hit) => hit.line), [3]);
  // A comparison inside the body does not open generic arguments.
  assert.deepEqual(forbiddenNames('#[cfg(test)]\nfn t(a: u8, b: u8) -> bool { a<b }\npub fn replace_range() {}\n').map((hit) => hit.line), [3]);
});

// #806. Keep the same number of literal payloads in both
// samples. Grouping them into one file exposed quadratic work in cfg(test)
// removal on large Echo crates. Use process CPU, never runner wall time.
test('scanning a large cfg(test) module costs at most eight times its partitioned equivalent', (t) => {
  const count = 2048;
  const partitions = 32;
  const moduleWith = (size) => [
    '#[cfg(test)] mod tests {',
    'const _: &str = r#"} 🦀 " ReplaceRange { "#;\n'.repeat(size) + '}',
    'pub struct Buffer;',
  ].join('\n');
  const whole = moduleWith(count);
  const piece = moduleWith(count / partitions);
  const pieces = Array(partitions).fill(piece);
  // Only the Buffer after the module is production code.
  const expected = (size) => [{ line: size + 3, name: 'Buffer', text: 'pub struct Buffer;' }];
  assert.deepEqual(forbiddenNames(whole), expected(count));
  assert.deepEqual(forbiddenNames(piece), expected(count / partitions));

  function measure(sources) {
    const start = process.cpuUsage();
    sources.forEach(source => forbiddenNames(source));
    const { user, system } = process.cpuUsage(start);
    return user + system;
  }
  // Interleave samples so neither layout always runs first. Allow generous
  // variation from JIT and garbage collection. Old cost grew with partitions.
  const ratios = Array.from({ length: 5 }, (_, index) => {
    const order = index % 2 === 0 ? [[whole], pieces] : [pieces, [whole]];
    const costs = new Map(order.map(group => [group.length, measure(group)]));
    return costs.get(1) / costs.get(partitions);
  });
  const median = ratios.toSorted((a, b) => a - b)[Math.floor(ratios.length / 2)];
  t.diagnostic(`CPU ratios, whole to partitioned: ${ratios.join(', ')}`);
  assert.ok(median <= 8, `expected median CPU ratio <= 8, got ${median}`);
});
