import assert from 'node:assert/strict';
import test from 'node:test';

import { GENERIC, fixture } from './echo-scan-fixture.mjs';
import { scanEchoRevision } from '../scripts/ci/echo-no-text-intrinsic.mjs';

const ROPE = 'pub fn rope() {}\n';
const hitsOf = (files) => {
  const { echo, revision } = fixture(files);
  return scanEchoRevision(echo, revision).hits.map((hit) => hit.file);
};

// #633, first cause. A `#[cfg(test)] #[path = ".."] mod` file is proven
// test-only only if nothing else in its crate can load it. A string cannot
// load a module, and a `macro_rules!` that cannot declare one does not either
// (one that can makes the crate macro-opaque, which pins every file of it, so
// the proof never runs). Real tokens still block the proof.
const GATED = '#[cfg(test)]\n#[path = "t_tests.rs"]\nmod t;\n';
const SAFE_MACRO = 'macro_rules! ok { ($e:expr) => { let _ = $e; } }\n';
const DATA = 'pub const NOTE: &str = "mod x; mod $n; macro_rules! m";\n';
const INCLUDE_DATA = 'pub const F: &str = "include!(concat!(env!(\\"OUT_DIR\\"), \\"/x.rs\\"))";\n';

test('strings and a non-declaring macro_rules! no longer block a cfg(test) path module', () => {
  const lib = (extra) => ({ 'crates/x/Cargo.toml': '', 'crates/x/src/lib.rs': `${GENERIC}${extra}${GATED}`, 'crates/x/src/t_tests.rs': ROPE });
  // a test file whose fixture strings hold an unresolved include!, which would make the crate opaque
  assert.deepEqual(hitsOf({ ...lib(''), 'crates/x/src/t_tests.rs': `${ROPE}${INCLUDE_DATA}`, 'crates/x/examples/e.rs': ROPE }), []);
  assert.deepEqual(hitsOf(lib(SAFE_MACRO)), []);
  assert.deepEqual(hitsOf(lib(DATA)), []);
  assert.deepEqual(hitsOf(lib(`${SAFE_MACRO}${DATA}`)), []);
});

test('controls: a real production declaration, include or declaring macro keeps the module scanned', () => {
  const scanned = ['crates/x/src/t_tests.rs'];
  const lib = (extra, gated = GATED) => ({ 'crates/x/Cargo.toml': '', 'crates/x/src/lib.rs': `${GENERIC}${extra}${gated}`, 'crates/x/src/t_tests.rs': ROPE });
  // the same code without cfg(test)
  assert.deepEqual(hitsOf(lib('', '#[path = "t_tests.rs"]\nmod t;\n')), scanned);
  // a real `mod` token the scan cannot read, an unresolved include, an inline module loading the file
  assert.deepEqual(hitsOf(lib('mod r#other;\n')), scanned);
  assert.deepEqual(hitsOf(lib('include!(concat!(env!("OUT_DIR"), "/x.rs"));\n')).includes('crates/x/src/t_tests.rs'), true);
  assert.deepEqual(hitsOf(lib('mod inner { mod t_tests; }\n')), scanned);
  // a macro whose body declares a module
  assert.deepEqual(hitsOf(lib('macro_rules! d { ($n:ident) => { mod $n; } }\nd!(t);\n')), scanned);
  // a literal that is really code: a raw string closes before the token
  assert.deepEqual(hitsOf(lib('pub const A: &str = r"x";\nmod r#y;\n')), scanned);
});

// #633, second cause. Echo's xtask crate was macro-opaque because
// `use serde::{Deserialize, Serialize};` was read as binding the name `serde`
// beside `#[serde(..)]` helper attributes. That kept every module proof off,
// pulled a test file with `include!` in a fixture string into production, and
// made the crate opaque, so its `examples/` target was scanned.
const LOCK = 'version = 4\n\n[[package]]\nname = "serde"\nversion = "1.0.228"\ndependencies = [\n "serde_derive",\n]\n\n'
  + '[[package]]\nname = "serde_derive"\nversion = "1.0.228"\n\n[[package]]\nname = "x"\nversion = "0.1.0"\ndependencies = [\n "serde",\n]\n';
const DERIVED = '#[derive(serde::Serialize)]\n#[serde(transparent)]\npub struct S(u8);\n';
const crate = (head) => ({
  'Cargo.lock': LOCK, 'crates/x/Cargo.toml': '[package]\nname = "x"\n',
  'crates/x/src/lib.rs': `${GENERIC}${head}\n${DERIVED}${GATED}`,
  'crates/x/src/t_tests.rs': 'pub const F: &str = "include!(concat!(env!(\\"OUT_DIR\\"), \\"/x.rs\\"))";\n',
  'crates/x/examples/e.rs': ROPE,
});

test('a use path that only traverses serde does not bind it', () => {
  assert.deepEqual(hitsOf(crate('use serde::{Deserialize, Serialize};')), []);
  assert.deepEqual(hitsOf(crate('use serde::Serialize;')), []);
  assert.deepEqual(hitsOf(crate('use ::serde::{de::Error, Serialize as S};')), []);
  assert.deepEqual(hitsOf(crate('use x::{serde as y};')), []);
  assert.deepEqual(hitsOf(crate('use std::{fmt, collections::*};')), []);
});

// Soundness: each form binds `serde` (or may), so the helper is not inert,
// the crate stays macro-opaque and the example target stays scanned.
test('every form that binds serde, or may, keeps the crate scanned', () => {
  const forms = [
    'use serde;', 'use x as serde;', 'use x::y as serde;', 'use serde::{self, Deserialize};', 'use x::serde;',
    'use a::{b, serde};', 'use a::{b::serde};', 'use a::{self as serde};', 'use serde as serde;',
    'use {serde};', 'use ::serde;', 'pub use x::serde;', 'pub(crate) use x::{serde as serde};',
    'extern crate x as serde;', 'mod serde {}',
    // an unresolved glob may bring any name in; so does anything unparseable
    'use evil::*;', 'use {std::fmt, evil::*};', 'use a::{b::*};', 'use a::*;', 'use $crate::m;', 'use a::;',
  ];
  for (const form of forms) assert.ok(hitsOf(crate(form)).includes('crates/x/examples/e.rs'), form);
});

test('control: the same crate with a production text name is still reported', () => {
  const files = crate('use serde::{Deserialize, Serialize};');
  files['crates/x/src/lib.rs'] += 'pub fn r() { let _ = "ReplaceRange"; }\n';
  assert.deepEqual(hitsOf(files), ['crates/x/src/lib.rs']);
});

// A glob can only bring in a helper-named attribute macro from a proc-macro
// crate, or from a module that re-exports another crate's item of that name.
test('globs from local modules and plain workspace crates are inert; proc-macro crates and tainted re-exports are not', () => {
  const plain = { ...crate('use h::*;'), 'crates/h/Cargo.toml': '[package]\nname = "h"\n', 'crates/h/src/lib.rs': 'pub fn h() {}\n' };
  assert.deepEqual(hitsOf(plain), []);
  assert.deepEqual(hitsOf(crate('use super::*;\nuse self::{a::*};')), []);
  const proc = { ...plain, 'crates/h/Cargo.toml': '[package]\nname = "h"\n\n[lib]\nproc-macro = true\n' };
  assert.ok(hitsOf(proc).includes('crates/x/examples/e.rs'));
  // Baker Street F1: every spelling of the proc-macro key marks the crate.
  for (const toml of ['lib = { proc-macro = true }', 'lib.proc-macro = true', '[lib]\nproc_macro = true', '[lib]\n"proc-macro" = true']) {
    const manifest = toml.startsWith('[') ? `[package]\nname = "h"\n\n${toml}\n` : `[package]\nname = "h"\n${toml}\n`;
    assert.ok(hitsOf({ ...plain, 'crates/h/Cargo.toml': manifest }).includes('crates/x/examples/e.rs'), toml);
  }
  // Baker Street F2: a plain crate that depends on (and so may re-export) a proc-macro workspace crate is not inert.
  const reexport = { ...plain, 'crates/h/Cargo.toml': '[package]\nname = "h"\n\n[dependencies]\npm = { path = "../pm" }\n',
    'crates/h/src/lib.rs': 'pub use pm::*;\n',
    'crates/pm/Cargo.toml': '[package]\nname = "pm"\n\n[lib]\nproc-macro = true\n',
    'crates/pm/src/lib.rs': 'pub fn p() {}\n' };
  assert.ok(hitsOf(reexport).includes('crates/x/examples/e.rs'));
  // Hardening: a plain workspace crate that re-exports an item of an external
  // crate (which may be a proc-macro attribute) is no longer inert for globs.
  const evil = `${LOCK}\n[[package]]\nname = "evil"\nversion = "1.0.0"\n`;
  for (const exported of [
    'pub use evil::serde;',
    'pub use evil::*;',
    'pub use evil::{serde as serde};',
    'pub use ::evil::serde;',
    'pub(crate) use evil::{a, serde};',
    'pub use $x::serde;', 'pub use a::{b, c::*};']) {
    const files = { ...plain, 'Cargo.lock': evil, 'crates/h/src/lib.rs': `${exported}\n` };
    assert.ok(hitsOf(files).includes('crates/x/examples/e.rs'), exported);
  }
  // control: explicit re-exports of other names bring no `serde` in
  assert.deepEqual(hitsOf({ ...plain, 'Cargo.lock': evil, 'crates/h/src/lib.rs': 'pub use evil::{A, B};\npub use evil as e;\n' }), []);
  // Baker Street round 3: the glob root must really be the workspace crate.
  const kept = (files) => assert.ok(hitsOf(files).includes('crates/x/examples/e.rs'), JSON.stringify(Object.keys(files)));
  const withLib = (head) => ({ ...crate(head),
    'Cargo.lock': evil,
    'crates/h/Cargo.toml': '[package]\nname = "h"\n',
    'crates/h/src/lib.rs': 'pub fn h() {}\n' });
  kept(withLib('extern crate evil as h;\nuse h::*;'));
  kept(withLib('use evil as h;\nuse h::*;'));
  kept({ ...withLib('use h::*;'), 'crates/x/Cargo.toml': '[package]\nname = "x"\n\n[dependencies]\nh = { package = "evil", version = "1" }\n' });
  kept({ ...withLib('use h::*;'), 'crates/x/Cargo.toml': '[package]\nname = "x"\n\n[dependencies.h]\npackage = "evil"\nversion = "1"\n' });
  // a re-export whose visibility is a macro argument
  kept({ ...withLib('use h::*;'), 'crates/h/src/lib.rs': 'macro_rules! r { ($v:vis) => { $v use evil::serde; } }\nr!(pub);\n' });
  // Baker Street round 4: self::, crate::, super:: and std:: globs reach an aliased outside crate.
  for (const head of [
    'extern crate evil;\nuse self::evil::*;',
    'use ::evil as e;\nuse self::e::*;',
    'use evil;\nuse crate::evil::*;',
    'use ::evil;\nuse self::{evil::*};',
    '#![no_std]\nextern crate evil as std;\nuse std::*;']) kept(withLib(head));
  for (const lib of ['extern crate evil;\npub use self::evil::*;', 'use ::evil;\npub use self::evil::*;'])
    kept({ ...withLib('use h::*;'), 'crates/h/src/lib.rs': lib });
  // Review finding: an external macro in the glob's crate can expand to a re-export, so a macro-opaque crate is not plain.
  kept({ ...withLib('use serde::{Serialize};\nuse h::*;'), 'crates/h/src/lib.rs': 'evil::exports!();\n' });
  // Review finding: a registry package of the same name as a workspace crate makes the glob root ambiguous.
  kept({ ...withLib('use serde::{Serialize};\nuse h::*;'),
    'Cargo.lock': `${LOCK}\n[[package]]\nname = "h"\nversion = "0.1.0"\n\n[[package]]\nname = "h"\nversion = "1.0.0"\n` +
      `source = "registry+https://github.com/rust-lang/crates.io-index"\n` });
  // CodeRabbit findings: a raw-identifier alias, a local module that shadows the glob root, and an astral char literal.
  kept(withLib('#![no_std]\nextern crate evil as r#std;\nuse std::*;'));
  kept({ ...withLib('use serde::{Serialize};\nmod h;\nuse h::*;'), 'crates/x/src/h.rs': 'pub use evil::serde;\n', 'Cargo.lock': evil });
  kept({ ...withLib('use serde::{Serialize};\nmod h { pub use evil::serde; }\nuse h::*;'), 'Cargo.lock': evil });
  const astral = (char) => ({ ...crate(`pub const C: [char; 2] = ['${char}', '"'];\nmod inner { mod t_tests; }\n`),
    'crates/x/src/lib.rs': `${GENERIC}pub const C: [char; 2] = ['${char}', '"'];\n#[cfg(test)]\n` +
      `#[path = "inner/t_tests.rs"]\nmod g;\nmod inner { mod t_tests; }\n`,
    'crates/x/src/inner/t_tests.rs': ROPE });
  for (const char of ['a', '🦀']) assert.ok(hitsOf(astral(char)).includes('crates/x/src/inner/t_tests.rs'), char);
  // Baker Street round 6: a macro judged in round 1 must be judged again once its glob's crate turns opaque,
  // and an unresolved include! makes a crate opaque too.
  kept({ ...withLib('use serde::{Serialize};\nmacro_rules! m { () => { use h::*; } }\nm!();'), 'crates/h/src/lib.rs': 'evil::exports!();\n' });
  kept({ ...withLib('use serde::{Serialize};\nuse h::*;'), 'crates/h/src/lib.rs': 'include!(concat!(env!("OUT_DIR"), "/g.rs"));\n' });
  // Baker Street round 5: a glob through a module named like the helper may be an alias of it.
  for (const head of [
    'use super::serde::*;',
    'use crate::serde::*;',
    'use self::{serde::*};',
    'use crate::r#serde::*;',
    'use self::r#serde::*;',
    'use super::r#serde::*;',
    'use self::{r#serde::*};', 'extern crate evil;\nuse self::r#evil::*;']) kept(withLib(head));
  // controls: a glob of a real local module, and std, stay inert
  assert.deepEqual(hitsOf(withLib('mod inner { pub fn f() {} }\nuse self::inner::*;\nuse std::collections::*;')), []);
  assert.deepEqual(hitsOf(withLib('use h::*;')), []);
  const tainted = { ...crate('mod m;\nuse self::m::*;'),
    'Cargo.lock': `${LOCK}\n[[package]]\nname = "evil"\nversion = "1.0.0"\n`,
    'crates/x/src/m.rs': 'pub use evil::serde;\n' };
  assert.ok(hitsOf(tainted).includes('crates/x/examples/e.rs'));
});
