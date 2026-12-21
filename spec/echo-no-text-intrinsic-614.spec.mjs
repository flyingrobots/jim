import assert from 'node:assert/strict';
import test from 'node:test';

import { declaresDefaultModule } from '../scripts/ci/rust-module-context.mjs';

// #614: Rust block comments nest, and a `;` inside macro delimiters ends no
// declaration. A misread here would count a `mod` that nothing declares, and
// so could exempt a file the build still compiles.
test('a mod inside a nested block comment is not a declaration', () => {
  const cases = [
    '/* /* */ mod t; */\n',
    '/* /* */ mod t;\n// */\n',
    '/* a /* b /* c */ mod t; */ */\n',
    '/* /* */ */\n#[cfg(test)]\n/* /* */ */ // mod t;\n',
  ];
  for (const text of cases) assert.equal(declaresDefaultModule(text, 't'), false, text);
});

test('a real declaration after a nested block comment still counts', () => {
  const cases = [
    '/* /* */ */ mod t;\n',
    '/* a /* b */ c */\n#[cfg(test)]\nmod t;\n',
    '/* /* */ */ #[cfg(test)] /* x */ mod t;\n',
  ];
  for (const text of cases) assert.equal(declaresDefaultModule(text, 't'), true, text);
});

test('a mod inside macro delimiters is not a declaration', () => {
  const cases = [
    'm!(#[path = "t.rs"]; mod t;);\n',
    'm![#[path = "t.rs"]; mod t;];\n',
    'm! { #[path = "t.rs"]; mod t; }\n',
    'm!{ mod t; }\n',
    'macro_rules! m { () => { mod t; } }\n',
    'outer!(inner!(x); mod t;);\n',
  ];
  for (const text of cases) assert.equal(declaresDefaultModule(text, 't'), false, text);
});

test('plain and inline-module declarations still count', () => {
  const cases = [
    'mod t;\n',
    '#[cfg(test)]\nmod t;\n',
    'mod a { mod t; }\n',
    'm!(x);\nmod t;\n',
    'macro_rules! m { () => {} }\nmod t;\n',
    'fn f(a: [u8; 2]) {}\nmod t;\n',
    'if a != b { }\nmod t;\n',
  ];
  for (const text of cases) assert.equal(declaresDefaultModule(text, 't'), true, text);
  assert.equal(declaresDefaultModule('#[path = "x.rs"]\nmod t;\n', 't'), false);
});
