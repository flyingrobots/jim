import assert from 'node:assert/strict';
import test from 'node:test';

import { GENERIC, fixture } from './echo-scan-fixture.mjs';
import { exactPathAttributeTargets, scanEchoRevision } from '../scripts/ci/echo-no-text-intrinsic.mjs';

const targets = (namer, text) => [...exactPathAttributeTargets(namer, text)].sort();

// #527: Rust resolves a `path` attribute outside inline modules against the
// declaring file's directory, whatever the file's name. Inside inline
// modules it adds their names, under the file stem for a non-`mod.rs` file.
test('a path attribute resolves only against its actual module context', () => {
  const cases = [
    ['crates/x/src/lib.rs', '#[cfg(test)]\n#[path = "t.rs"]\nmod t;\n', ['crates/x/src/t.rs']],
    ['crates/x/src/ops.rs', '#[cfg(test)]\n#[path = "t.rs"]\nmod t;\n', ['crates/x/src/t.rs']],
    ['crates/x/src/ops/mod.rs', '#[cfg(test)]\n#[path = "t.rs"]\nmod t;\n', ['crates/x/src/ops/t.rs']],
    ['crates/x/src/lib.rs', 'mod inner {\n    #[cfg(test)]\n    #[path = "t.rs"]\n    mod t;\n}\n', ['crates/x/src/inner/t.rs']],
    ['crates/x/src/ops.rs', 'pub mod a { mod b {\n    #[path = "t.rs"]\n    mod t;\n} }\n', ['crates/x/src/ops/a/b/t.rs']],
    ['crates/x/src/foo/main.rs', 'mod inner {\n    #[path = "t.rs"]\n    mod t;\n}\n', ['crates/x/src/foo/main/inner/t.rs']],
    ['crates/x/src/ops.rs', 'mod a { fn f() {} }\n#[path = "t.rs"]\nmod t;\n', ['crates/x/src/t.rs']],
    ['crates/x/src/ops.rs', 'const S: &str = "mod a {";\n#[path = "t.rs"]\nmod t;\n', ['crates/x/src/t.rs']],
  ];
  for (const [namer, text, expected] of cases) assert.deepEqual(targets(namer, text), expected, `${namer}: ${text}`);
});

// An attribute whose module context the scan cannot read proves nothing, so
// the file it names stays scanned.
test('a path attribute in an unreadable context names no file', () => {
  const cases = [
    ['crates/x/src/lib.rs', 'fn f() {\n    #[path = "t.rs"]\n    mod t;\n}\n'],
    ['crates/x/src/lib.rs', '#[path = "other"]\nmod inner {\n    #[path = "t.rs"]\n    mod t;\n}\n'],
    ['crates/x/src/lib.rs', 'm! {\n    #[path = "t.rs"]\n    mod t;\n}\n'],
  ];
  for (const [namer, text] of cases) assert.deepEqual(targets(namer, text), [], text);
});

// The scan keeps a gated test module inside an inline module skipped, and
// keeps a production file of the same name at the wrong base scanned.
test('the scan exempts a gated path module at its actual location only', () => {
  const rope = 'pub fn rope() {}\n';
  const { echo, revision } = fixture({
    'crates/x/Cargo.toml': '',
    'crates/x/src/lib.rs': `${GENERIC}mod ops;\nmod inner {\n    #[cfg(test)]\n    #[path = "t.rs"]\n    mod t;\n}\n`,
    'crates/x/src/ops.rs': `${GENERIC}#[cfg(test)]\n#[path = "gated_tests.rs"]\nmod gated_tests;\n`,
    'crates/x/src/inner/t.rs': rope,
    'crates/x/src/gated_tests.rs': rope,
    'crates/x/src/ops/gated_tests.rs': rope,
  });
  assert.deepEqual(scanEchoRevision(echo, revision).hits.map((hit) => hit.file), ['crates/x/src/ops/gated_tests.rs']);
});

// CodeRabbit on #598: macro token bodies, literals and truncated module heads
// supply no path evidence, so the named file stays scanned.
test('a path attribute in a macro body, a literal or behind a long head names no file', () => {
  const longDoc = `#[doc = "${'d'.repeat(500)}"]`;
  const cases = [
    ['crates/x/src/lib.rs', 'mod inner {\n    #[cfg(test)]\n    const S: &str = stringify!(#[path="t.rs"] mod decoy;);\n}\n'],
    ['crates/x/src/lib.rs', 'mod inner {\n    #[cfg(test)]\n    const S: [u8; 0] = m![#[path="t.rs"] mod decoy;];\n}\n'],
    ['crates/x/src/lib.rs', 'mod inner {\n    #[cfg(test)]\n    const NOTE: &str = r#"#[path = "t.rs"] mod decoy;"#;\n}\n'],
    ['crates/x/src/lib.rs', 'mod inner {\n    #[cfg(test)]\n    const NOTE: &str = "#[path = \\"t.rs\\"] mod decoy;";\n}\n'],
    ['crates/x/src/lib.rs', `#[path = "alt"]\n${longDoc}\nmod inner {\n    #[cfg(test)]\n    #[path = "t.rs"]\n    mod t;\n}\n`],
    ['crates/x/src/lib.rs', '#[cfg(test)]\n#[path = "t.rs"]\nmod inner {}\n'],
  ];
  for (const [namer, text] of cases) assert.deepEqual(targets(namer, text), [], text);
  // A delimiter inside a comment opens nothing.
  assert.deepEqual(targets('crates/x/src/lib.rs', '// (\nmod inner {\n    #[path = "t.rs"]\n    mod t;\n}\n'), ['crates/x/src/inner/t.rs']);
  // A real attribute directly inside an inline module behind a long doc attribute still resolves.
  assert.deepEqual(targets('crates/x/src/lib.rs', `${longDoc}\nmod inner {\n    #[path = "t.rs"]\n    mod t;\n}\n`), ['crates/x/src/inner/t.rs']);
});

// CodeRabbit on #598: `src/main.rs` is a default root only at its package root.
test('a nested src/main.rs is an ordinary module file, not a crate root', () => {
  const rope = 'pub fn rope() {}\n';
  const { echo, revision } = fixture({
    'crates/x/Cargo.toml': '',
    'crates/x/src/lib.rs': GENERIC,
    'crates/x/src/foo/src/main.rs': `${GENERIC}mod inner {\n    #[cfg(test)]\n    #[path = "t.rs"]\n    mod t;\n}\n`,
    'crates/x/src/foo/src/inner/t.rs': rope,
    'crates/x/src/foo/src/main/inner/t.rs': rope,
  });
  assert.deepEqual(scanEchoRevision(echo, revision).hits.map((hit) => hit.file), ['crates/x/src/foo/src/inner/t.rs']);
});

// CodeRabbit on #598: another attribute containing the word `path` is not a
// path attribute, so the gated default declaration still exempts its file.
test('a doc attribute mentioning path does not block a test-only module', () => {
  const { echo, revision } = fixture({
    'crates/x/Cargo.toml': '',
    'crates/x/src/lib.rs': `${GENERIC}#[cfg(test)]\n#[doc = "path"]\nmod t;\n`,
    'crates/x/src/t.rs': 'pub fn rope() {}\n',
  });
  assert.deepEqual(scanEchoRevision(echo, revision).hits, []);
});

// CodeRabbit on #598: a conditional path and an inner `#![path]` give no
// evidence, so the files they could name stay scanned.
test('a cfg_attr path or an inner path attribute names no file', () => {
  const cases = [
    'mod inner {\n    #[cfg(test)]\n    #[cfg_attr(any(), path = "t.rs")]\n    mod decoy;\n}\n',
    '#[cfg(test)]\n#[cfg_attr(test, path = "t.rs")]\nmod decoy;\n',
    'mod inner {\n    #![path = "alt"]\n    #[cfg(test)]\n    #[path = "t.rs"]\n    mod decoy;\n}\n',
  ];
  for (const text of cases) assert.deepEqual(targets('crates/x/src/lib.rs', text), [], text);
});

// CodeRabbit on #598: a commented-out path attribute does not override a default declaration.
test('a commented-out path attribute does not block a test-only module', () => {
  const { echo, revision } = fixture({
    'crates/x/Cargo.toml': '',
    'crates/x/src/lib.rs': `${GENERIC}#[cfg(test)]\n// #[path = "alternate.rs"]\nmod t;\n`,
    'crates/x/src/t.rs': 'pub fn rope() {}\n',
  });
  assert.deepEqual(scanEchoRevision(echo, revision).hits, []);
});

// CodeRabbit on #598: a `path` attribute written flush against `mod` still
// overrides the default declaration, so the default file stays scanned.
test('a path attribute with no space before mod does not declare the default file', () => {
  const declarations = [
    '#[cfg(test)]#[path = "alt.rs"]mod t;', '#[cfg(test)]#[path = "alt.rs"]pub mod t;',
    '#[cfg(test)]#[path = "alt.rs"]pub(crate)mod t;', '#[cfg(test)]#[path = "alt.rs"]#[doc = concat!["x"]]mod t;',
    '#[cfg(test)]\n#[path = "alt.rs"]\n#[doc = concat!["x"]]\npub(in crate::a) mod t;',
  ];
  for (const declaration of declarations) {
    const { echo, revision } = fixture({
      'crates/x/Cargo.toml': '',
      'crates/x/src/lib.rs': `${GENERIC}${declaration}\n`,
      'crates/x/src/t.rs': 'pub fn rope() {}\n',
    });
    assert.deepEqual(scanEchoRevision(echo, revision).hits.map((hit) => hit.file), ['crates/x/src/t.rs'], declaration);
  }
});

// #613: an inner attribute holding a nested `]` cannot hide a later inner `#![path]`.
test('an inner path attribute after a nested bracket still marks the module unknown', () => {
  const text = 'mod inner {\n    #![doc = concat!["a"]]\n    #![path = "alt"]\n    #[cfg(test)]\n    #[path = "t.rs"]\n    mod decoy;\n}\n';
  assert.deepEqual(targets('crates/x/src/lib.rs', text), []);
});
