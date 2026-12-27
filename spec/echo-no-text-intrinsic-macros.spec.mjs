import assert from 'node:assert/strict';
import test from 'node:test';

import { GENERIC, fixture } from './echo-scan-fixture.mjs';
import { scanEchoRevision } from '../scripts/ci/echo-no-text-intrinsic.mjs';

// #480: a macro from another crate leaves no `mod` text in the declaring
// crate, so neither proof may skip a file such a macro could load.
test('a macro invocation that could declare the module keeps a gated file scanned', () => {
  const rope = 'pub fn rope() {}\n';
  const cases = [
    `${GENERIC}y::decl!(x);\n#[cfg(test)]\nmod x;\n`,
    `${GENERIC}decl!(x);\n#[cfg(test)]\nmod x;\n`,
    `${GENERIC}y::decl!(x);\n#[cfg(test)]\n#[path = "x.rs"]\nmod t;\n`,
    `${GENERIC}y::decl! { x }\n#[cfg(test)]\n#[path = "x.rs"]\nmod t;\n`,
  ];
  for (const source of cases) {
    const { echo, revision } = fixture({ 'crates/x/Cargo.toml': '', 'crates/x/src/lib.rs': source, 'crates/x/src/x.rs': rope });
    assert.deepEqual(scanEchoRevision(echo, revision).hits.map((hit) => hit.file), ['crates/x/src/x.rs'], source);
  }
});

// #480 Baker Street: a macro anywhere in the crate can expand to `#[path] mod`,
// so only standard macros and in-tree `macro_rules!` that cannot declare a
// module leave a gated file skipped.
test('a macro anywhere in the crate keeps a gated file scanned unless its definition rules it out', () => {
  const rope = 'pub fn rope() {}\n';
  const safe = 'macro_rules! ok { ($e:expr) => { let _ = $e; } }\n';
  const cases = [
    [{ 'src/lib.rs': `${GENERIC}mod other;\n#[cfg(test)]\n#[path = "y.rs"]\nmod t;\n`, 'src/other.rs': 'y::decl!();\n' }, 'src/y.rs'],
    [{ 'src/lib.rs': `${GENERIC}y::decl!();\n#[cfg(test)]\n#[path = "deep/y.rs"]\nmod t;\n` }, 'src/deep/y.rs'],
    [{ 'src/lib.rs': `${GENERIC}mod deep;\ny::decl!();\n`, 'src/deep.rs': '#[cfg(test)]\nmod y;\n' }, 'src/deep/y.rs'],
    [{ 'src/lib.rs': `${GENERIC}mod other;\n#[cfg(test)]\nmod y;\n`,
      'src/other.rs': `${safe}macro_rules! d { () => { ok!(1); m!(); } }\nd!();\n` }, 'src/y.rs'],
  ];
  for (const [layout, loaded] of cases) {
    const files = { 'crates/x/Cargo.toml': '', [`crates/x/${loaded}`]: rope };
    for (const [file, text] of Object.entries(layout)) files[`crates/x/${file}`] = text;
    const { echo, revision } = fixture(files);
    assert.deepEqual(scanEchoRevision(echo, revision).hits.map((hit) => hit.file), [`crates/x/${loaded}`], loaded);
  }
});

// Standard macros, and an in-tree macro whose body (and nested calls) cannot declare a module, leave both proofs intact.
test('a macro that cannot load the gated file keeps both proofs', () => {
  const { echo, revision } = fixture({
    'crates/x/Cargo.toml': '', 'crates/x/src/x.rs': 'pub fn rope() {}\n', 'crates/x/src/y.rs': 'pub fn rope() {}\n',
    'crates/h/Cargo.toml': '[package]\nname = "h"\n',
    'crates/h/src/lib.rs': 'macro_rules! ok { ($e:expr) => { let _ = $e; } }\nmacro_rules! two { () => { ok!(2) } }\n',
    'crates/x/src/lib.rs': 'pub fn f() { assert_eq!(1, 1); println!("{}", vec![1].len()); h::two!(); }\n'
      + '#[cfg(test)]\nmod x;\n#[cfg(test)]\n#[path = "y.rs"]\nmod t;\n',
  });
  assert.deepEqual(scanEchoRevision(echo, revision).hits, []);
});

// #480 catalogue: an external macro is ruled out only at a version
// `scripts/ci/echo-macro-catalogue.json` lists for the invoking package.
test('a catalogued external macro keeps the proof only at a catalogued version', () => {
  const lock = (version) => `version = 4\n\n[[package]]\nname = "anyhow"\nversion = "${version}"\n\n`
    + '[[package]]\nname = "x"\nversion = "0.1.0"\ndependencies = [\n "anyhow",\n]\n';
  const scanned = (version) => {
    const { echo, revision } = fixture({
      'Cargo.lock': lock(version), 'crates/x/Cargo.toml': '[package]\nname = "x"\n', 'crates/x/src/x.rs': 'pub fn rope() {}\n',
      'crates/x/src/lib.rs': `${GENERIC}pub fn f() -> anyhow::Result<()> { anyhow::bail!("no") }\n#[cfg(test)]\nmod x;\n`,
    });
    return scanEchoRevision(echo, revision).hits.map((hit) => hit.file);
  };
  assert.deepEqual(scanned('1.0.103'), []);
  assert.deepEqual(scanned('1.0.104'), ['crates/x/src/x.rs']);
});

// #480 Baker Street round 2: an Echo macro's body vouches only for that Echo
// macro; attribute and derive macros count as macros.
test('an external or shadowing macro is not vouched for by an Echo definition of the same name', () => {
  const kept = (lib, extra = {}) => {
    const { echo, revision } = fixture({
      'crates/h/Cargo.toml': '[package]\nname = "h"\n', 'crates/h/src/lib.rs': 'macro_rules! decl { () => {} }\n',
      'crates/x/Cargo.toml': '[package]\nname = "x"\n', 'crates/x/src/x.rs': 'pub fn rope() {}\n',
      'crates/x/src/lib.rs': `${GENERIC}${lib}\n#[cfg(test)]\nmod x;\n`, ...extra,
    });
    return scanEchoRevision(echo, revision).hits.map((hit) => hit.file);
  };
  const scanned = ['crates/x/src/x.rs'];
  assert.deepEqual(kept('h::decl!();'), []);
  assert.deepEqual(kept('ext::decl!(x);'), scanned);
  assert.deepEqual(kept('use ext::decl;\ndecl!(x);'), scanned);
  assert.deepEqual(kept('macro_rules! vec { () => { mod hidden; } }\nvec![];'), scanned);
  assert.deepEqual(kept('#[ext::make_mods]\nfn f() {}'), scanned);
  assert.deepEqual(kept('#[derive(Debug, ext::Mods)]\nstruct S;'), scanned);
  assert.deepEqual(kept('#[cfg_attr(feature = "f", ext::make_mods)]\nfn f() {}'), scanned);
  assert.deepEqual(kept('#[derive(Debug, Clone)]\n#[allow(dead_code)]\nstruct S;'), []);
  // A dependency renamed to a catalogued crate's name is not that crate.
  const lock = 'version = 4\n\n[[package]]\nname = "anyhow"\nversion = "1.0.103"\n\n'
    + '[[package]]\nname = "x"\nversion = "0.1.0"\ndependencies = [\n "other",\n]\n';
  assert.deepEqual(kept('pub fn f() { anyhow::bail!("no") }', { 'Cargo.lock': lock }), scanned);
});

test('a literal invokes no macro, and a macro re-exported through use super resolves in the parent', () => {
  const lock = 'version = 4\n\n[[package]]\nname = "anyhow"\nversion = "1.0.103"\n\n'
    + '[[package]]\nname = "x"\nversion = "0.1.0"\ndependencies = [\n "anyhow",\n]\n';
  const kept = (lib, a) => {
    const { echo, revision } = fixture({
      'Cargo.lock': lock, 'crates/x/Cargo.toml': '[package]\nname = "x"\n', 'crates/x/src/x.rs': 'pub fn rope() {}\n',
      'crates/x/src/lib.rs': `${GENERIC}${lib}\nmod a;\n#[cfg(test)]\nmod x;\n`, 'crates/x/src/a.rs': a,
    });
    return scanEchoRevision(echo, revision).hits.map((hit) => hit.file);
  };
  assert.deepEqual(kept('pub const S: &str = "#[ext::m] ext::m!()";', ''), []);
  assert.deepEqual(kept('use anyhow::bail;', 'use super::bail;\npub fn f() -> anyhow::Result<()> { bail!("no") }\n'), []);
  assert.deepEqual(kept('', 'use super::bail;\npub fn f() -> anyhow::Result<()> { bail!("no") }\n'), ['crates/x/src/x.rs']);
});

// #480 Baker Street round 3: the expanding proc-macro crate's version is
// checked too; a helper name imported from another crate is no helper; a
// glob import from another crate can shadow a standard macro.
test('expander versions, imported helper names and glob-shadowed std macros keep the file scanned', () => {
  const lock = (derive) => 'version = 4\n\n[[package]]\nname = "serde"\nversion = "1.0.228"\ndependencies = [\n "serde_derive",\n]\n\n'
    + `[[package]]\nname = "serde_derive"\nversion = "${derive}"\n\n`
    + '[[package]]\nname = "x"\nversion = "0.1.0"\ndependencies = [\n "serde",\n]\n';
  const kept = (lib, derive = '1.0.228') => {
    const { echo, revision } = fixture({
      'Cargo.lock': lock(derive), 'crates/x/Cargo.toml': '[package]\nname = "x"\n', 'crates/x/src/x.rs': 'pub fn rope() {}\n',
      'crates/x/src/lib.rs': `${GENERIC}${lib}\n#[cfg(test)]\nmod x;\n`,
    });
    return scanEchoRevision(echo, revision).hits.map((hit) => hit.file);
  };
  const derived = '#[derive(serde::Serialize)]\n#[serde(transparent)]\npub struct S(u8);';
  assert.deepEqual(kept(derived), []);
  assert.deepEqual(kept(derived, '1.0.229'), ['crates/x/src/x.rs']);
  assert.deepEqual(kept(`use evil::serde;\n${derived}`), ['crates/x/src/x.rs']);
  assert.deepEqual(kept('use evil::*;\npub fn f() { println!("x"); }'), ['crates/x/src/x.rs']);
  assert.deepEqual(kept('use {std::fmt, evil::*};\npub fn f() { println!("x"); }'), ['crates/x/src/x.rs']);
  assert.deepEqual(kept('#[macro_use]\nextern crate evil;\npub fn f() { println!("x"); }'), ['crates/x/src/x.rs']);
  for (const form of ['#[macro_use(println)]\nextern crate evil;', '#[macro_use]\n#[allow(unused)]\nextern crate evil;',
    '#[cfg_attr(all(), macro_use)]\nextern crate evil;', 'use{evil::*};']) {
    assert.deepEqual(kept(`${form}\npub fn f() { println!("x"); }`), ['crates/x/src/x.rs'], form);
  }
  assert.deepEqual(kept('extern crate alloc;\npub fn f() { println!("x"); }'), []);
  assert.deepEqual(kept('use std::{fmt, collections::*};\npub fn f() { println!("x"); }'), []);
});

// #489 Codex review: each form below can load the gated `x.rs` in production,
// so the scan keeps it.
const reviewKept = (lib, manifest = '') => {
  const { echo, revision } = fixture({
    'crates/h/Cargo.toml': '[package]\nname = "h"\n', 'crates/h/src/lib.rs': 'macro_rules! decl { () => {} }\n',
    'crates/x/Cargo.toml': `[package]\nname = "x"\n${manifest}`, 'crates/x/src/x.rs': 'pub fn rope() {}\n',
    'crates/x/src/lib.rs': `${GENERIC}${lib}\n#[cfg(test)]\nmod x;\n`,
  });
  return scanEchoRevision(echo, revision).hits.map((hit) => hit.file);
};

test('an imported derive with a built-in name keeps the file scanned', () => {
  const dep = '[dependencies.ext]\nversion = "1"\n';
  assert.deepEqual(reviewKept('use ext::Debug;\n#[derive(Debug)]\nstruct S;', dep), ['crates/x/src/x.rs']);
  assert.deepEqual(reviewKept('use ext::*;\n#[derive(Debug)]\nstruct S;'), ['crates/x/src/x.rs']);
  assert.deepEqual(reviewKept('#[derive(Debug)]\nstruct S;'), []);
  // A workspace import is trusted only while no `pub use` re-exports the name from another crate.
  assert.deepEqual(reviewKept('mod a;\nuse crate::a::Hash;\n#[derive(Hash)]\nstruct S;'), []);
  assert.deepEqual(reviewKept('mod a;\npub use ext::Hash;\nuse crate::a::Hash;\n#[derive(Hash)]\nstruct S;', dep), ['crates/x/src/x.rs']);
  assert.deepEqual(reviewKept('pub use ext::*;\nuse crate::a::Hash;\n#[derive(Hash)]\nstruct S;', dep), ['crates/x/src/x.rs']);
  // A relative `pub use` names a child module, not another crate.
  assert.deepEqual(reviewKept('mod a;\npub use a::Hash;\nuse crate::a::Hash;\n#[derive(Hash)]\nstruct S;', dep), []);
});

test('an external glob import is checked before a same-name Echo macro is trusted', () => {
  assert.deepEqual(reviewKept('use ext::*;\npub fn f() { decl!(x); }'), ['crates/x/src/x.rs']);
  assert.deepEqual(reviewKept('pub fn f() { decl!(); }'), []);
});

test('a module declaration built from macro arguments keeps the file scanned', () => {
  assert.deepEqual(reviewKept('macro_rules! d { ($k:ident, $n:ident) => { $k $n; }; }\nd!(mod, x);'), ['crates/x/src/x.rs']);
  assert.deepEqual(reviewKept('macro_rules! d { ($($t:tt)*) => { $($t)* }; }\nd!(pub mod x;);'), ['crates/x/src/x.rs']);
});

test('a string holding macro definition text hides no later macro call', () => {
  assert.deepEqual(reviewKept('pub const S: &str = "macro_rules! example {";\npub fn f() { ext::decl!(x); }'), ['crates/x/src/x.rs']);
});

test('a macro with a non-ASCII name is recognised', () => {
  assert.deepEqual(reviewKept('pub fn f() { ext::δ!(x); }'), ['crates/x/src/x.rs']);
  assert.deepEqual(reviewKept('pub fn f() { δ!(x); }'), ['crates/x/src/x.rs']);
});

// #489 Baker Street: a re-exported external name reaches a bare call through
// a local glob or named path too, and imports of non-ASCII names resolve.
test('a local path to a re-exported external macro or derive keeps the file scanned', () => {
  const dep = '[dependencies.ext]\nversion = "1"\n';
  const kept = (lib, m) => {
    const { echo, revision } = fixture({
      'crates/h/Cargo.toml': '[package]\nname = "h"\n', 'crates/h/src/lib.rs': 'macro_rules! decl { () => {} }\nmacro_rules! δ { () => {} }\n',
      'crates/x/Cargo.toml': `[package]\nname = "x"\n${dep}`, 'crates/x/src/x.rs': 'pub fn rope() {}\n', 'crates/x/src/m.rs': m,
      'crates/x/src/lib.rs': `${GENERIC}mod m;\n${lib}\n#[cfg(test)]\nmod x;\n`,
    });
    return scanEchoRevision(echo, revision).hits.map((hit) => hit.file);
  };
  const scanned = ['crates/x/src/x.rs'];
  assert.deepEqual(kept('use self::m::*;\n#[derive(Debug)]\nstruct S;', 'pub use ext::Debug;\n'), scanned);
  assert.deepEqual(kept('use self::m::*;\npub fn f() { decl!(x); }', 'pub use ext::decl;\n'), scanned);
  assert.deepEqual(kept('use crate::m::decl;\npub fn f() { decl!(x); }', 'pub use ext::decl;\n'), scanned);
  assert.deepEqual(kept('pub fn f() { crate::m::decl!(x); }', 'pub use ext::decl;\n'), scanned);
  assert.deepEqual(kept('use ext::δ;\npub fn f() { δ!(x); }', ''), scanned);
  assert.deepEqual(kept('use ext::{δ};\npub fn f() { δ!(x); }', ''), scanned);
  assert.deepEqual(kept('use self::m::*;\npub fn f() { decl!(); }', 'pub fn g() {}\n'), []);
  // A crate renamed with `as` is still another crate.
  assert.deepEqual(kept('use ext as e;\nuse e::Debug;\n#[derive(Debug)]\nstruct S;', ''), scanned);
  assert.deepEqual(kept('use self::m::Debug;\n#[derive(Debug)]\nstruct S;', 'use ext as e;\npub use e::Debug;\n'), scanned);
  assert.deepEqual(kept('use self::m::decl;\npub fn f() { decl!(x); }', 'use ext as e;\npub use e::decl;\n'), scanned);
  assert.deepEqual(kept('use self::m::Debug;\n#[derive(Debug)]\nstruct S;', 'extern crate ext as e;\npub use e::Debug;\n'), scanned);
});

// #498: a root naming a workspace package names that package only when the
// file does not rebind it: an inline module or an `as` binding with the same
// name can route the call to another crate's macro.
test('a workspace package name rebound locally is not trusted as that package', () => {
  const rope = 'pub fn rope() {}\n';
  const cases = [
    `${GENERIC}mod h { pub use ext::decl; }\nh::decl!(x);\n#[cfg(test)]\nmod x;\n`,
    `${GENERIC}use ext as h;\nh::decl!(x);\n#[cfg(test)]\nmod x;\n`,
    `${GENERIC}extern crate ext as h;\nh::decl!(x);\n#[cfg(test)]\nmod x;\n`,
    `${GENERIC}use ext::h;\nh::decl!(x);\n#[cfg(test)]\nmod x;\n`,
    `${GENERIC}use ext::{h};\nh::decl!(x);\n#[cfg(test)]\nmod x;\n`,
    `${GENERIC}use ext::h::{self};\nh::decl!(x);\n#[cfg(test)]\nmod x;\n`,
  ];
  for (const source of cases) {
    const { echo, revision } = fixture({
      'crates/h/Cargo.toml': '[package]\nname = "h"\n',
      'crates/h/src/lib.rs': 'macro_rules! decl { ($e:ident) => { let _ = 1; } }\n',
      'crates/x/Cargo.toml': '', 'crates/x/src/lib.rs': source, 'crates/x/src/x.rs': rope,
    });
    assert.deepEqual(scanEchoRevision(echo, revision).hits.map((hit) => hit.file), ['crates/x/src/x.rs'], source);
  }
});

// #498 control: the workspace package named plainly still resolves to its own definition.
test('a workspace package name that is not rebound still resolves to its definition', () => {
  const { echo, revision } = fixture({
    'crates/h/Cargo.toml': '[package]\nname = "h"\n',
    'crates/h/src/lib.rs': 'macro_rules! decl { ($e:ident) => { let _ = 1; } }\n',
    'crates/x/Cargo.toml': '', 'crates/x/src/lib.rs': `${GENERIC}h::decl!(x);\n#[cfg(test)]\nmod x;\n`,
    'crates/x/src/x.rs': 'pub fn rope() {}\n',
  });
  assert.deepEqual(scanEchoRevision(echo, revision).hits, []);
});

// #498: a rebound workspace package name is unknown, so a catalogue entry for
// a different crate of the same name cannot vouch for the call.
test('a rebound workspace package name is not matched to the catalogue by name', () => {
  const lock = 'version = 4\n\n[[package]]\nname = "proptest"\nversion = "1.9.0"\n\n'
    + '[[package]]\nname = "x"\nversion = "0.1.0"\ndependencies = [\n "proptest",\n]\n';
  const { echo, revision } = fixture({
    'Cargo.lock': lock,
    'crates/proptest/Cargo.toml': '[package]\nname = "proptest"\n',
    'crates/proptest/src/lib.rs': 'macro_rules! prop_oneof { ($e:ident) => { let _ = 1; } }\n',
    'crates/x/Cargo.toml': '[package]\nname = "x"\n', 'crates/x/src/x.rs': 'pub fn rope() {}\n',
    'crates/x/src/lib.rs': `${GENERIC}use ext as proptest;\npub fn f() { proptest::prop_oneof!(x); }\n#[cfg(test)]\nmod x;\n`,
  });
  assert.deepEqual(scanEchoRevision(echo, revision).hits.map((hit) => hit.file), ['crates/x/src/x.rs']);
});

// CodeRabbit on #598: a glob from a rebound workspace name is unknown, so a
// bare call it could supply is not matched to the catalogue by name.
test('a bare call under a glob of a rebound workspace name keeps the file scanned', () => {
  const lock = 'version = 4\n\n[[package]]\nname = "proptest"\nversion = "1.9.0"\n\n'
    + '[[package]]\nname = "x"\nversion = "0.1.0"\ndependencies = [\n "proptest",\n]\n';
  const { echo, revision } = fixture({
    'Cargo.lock': lock,
    'crates/proptest/Cargo.toml': '[package]\nname = "proptest"\n',
    'crates/proptest/src/lib.rs': 'pub fn p() {}\n',
    'crates/x/Cargo.toml': '[package]\nname = "x"\n', 'crates/x/src/x.rs': 'pub fn rope() {}\n',
    'crates/x/src/lib.rs': `${GENERIC}use ext as proptest;\nuse proptest::*;\npub fn f() { prop_oneof!(x); }\n#[cfg(test)]\nmod x;\n`,
  });
  assert.deepEqual(scanEchoRevision(echo, revision).hits.map((hit) => hit.file), ['crates/x/src/x.rs']);
});
