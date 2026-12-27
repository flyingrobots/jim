// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// The Echo no-text-intrinsic gate (#296). Jim's ReplaceRange must run as an
// authored package on Echo's generic effect host; Echo itself must not know
// about text. For every Echo revision this checkout pins, the gate scans
// Echo's production sources and fails on any ReplaceRange, rope, split, join,
// balance, Buffer or TextWindow name, in code or in a string literal (where an
// intrinsic name would live). Comments and `#[cfg(test)]` items are not
// production code and are skipped. Usage:
//   node scripts/ci/echo-no-text-intrinsic.mjs <echo git repository> [jedit root]
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MACRO_CATALOGUE, catalogueResolver, crateNames } from './echo-macro-catalogue.mjs';
import { workspaceGlobJudge } from './echo-workspace-globs.mjs';
import { literalEnd, withoutLiterals } from './rust-literals.mjs';
import { declaresDefaultModule, exactPathAttributeTargets } from './rust-module-context.mjs';
import { externalReexports, macroDefinitions, mayDeclareModules, moduleMacroResolver } from './echo-macro-resolver.mjs';

export { exactPathAttributeTargets };
export { catalogueResolver, macroDefinitions, mayDeclareModules, moduleMacroResolver };

const ECHO_SOURCE = /git\+https:\/\/github\.com\/flyingrobots\/echo(?:\?[^#"]*)?#([0-9a-f]{40})/g;
const TOOLCHAIN_LOCK = 'edict/replace-range/edict.toolchain-lock.json';

// Each pattern names a text concept that belongs to Jim, not to Echo.
export const FORBIDDEN = Object.freeze([
  { name: 'ReplaceRange', pattern: /replace_?range/i },
  { name: 'rope', pattern: /(?<![a-z])rope/i },
  { name: 'TextWindow', pattern: /text_?window/i },
  // Jim's Buffer node type, not a generic byte buffer (`buffer`, `ContentBuffer`).
  { name: 'Buffer', pattern: /(?<![A-Za-z_])Buffer(?![A-Za-z])|jedit\.text\.buffer/ },
  { name: 'Jim text namespace', pattern: /jedit\.text/i },
  { name: 'balance', pattern: /(?<![a-z])(re)?balanc/i },
  { name: 'split/join of rope structure', pattern: /(split|join)_?(leaf|leaves|node|nodes|rope|text|spine|branch)/i },
]);

// Every Rust file is production unless it sits in a crate root's own
// `tests/`, `benches/` or `examples/` directory: those are Cargo test, bench
// and example targets and never link into a library or binary. That covers
// `build.rs`, nested crates, `xtask/` and module folders under `src` with
// test-like names. Crates nested inside such a directory (Echo's top-level
// `tests/*` harness crates) are test tooling outside the workspace and are
// excluded with it, unless production code pulls a file in (see
// `scanEchoRevision`). Any other file is skipped only when `testOnlyModule`
// proves every `mod` loading it is `#[cfg(test)]` (#455).
const RUST_SOURCE = /\.rs$/;
const CARGO_TARGET_DIRECTORY = /^(?:(.*)\/)?(tests|benches|examples)$/;
/** Default crate roots when no tree is known: the top level, `crates/*` and `xtask`. */
const DEFAULT_CRATE_ROOT = (dir) => dir === '' || dir === 'xtask' || /^crates\/[^/]+$/.test(dir);
const PACKAGE_SOURCE = /^packages\/[^/]+\/src\/.+\.(ts|tsx|js|mjs)$/;
const PACKAGE_TEST_PATH = /(^|\/)(tests|__tests__|benches|examples|fixtures)\/|\.(test|spec)\.(ts|tsx|js|mjs)$/;

/** Every Echo commit the jedit checkout at `root` pins, from Cargo.lock files and the toolchain lock. */
export function pinnedEchoRevisions(root) {
  const revisions = new Set();
  const locks = execFileSync('git', ['ls-files', '*Cargo.lock'], { cwd: root, encoding: 'utf8' })
    .split('\n').filter(Boolean);
  for (const lock of locks) {
    for (const match of readFileSync(path.join(root, lock), 'utf8').matchAll(ECHO_SOURCE)) revisions.add(match[1]);
  }
  revisions.add(JSON.parse(readFileSync(path.join(root, TOOLCHAIN_LOCK), 'utf8')).echo.commit);
  return [...revisions].sort();
}

export function isProductionSource(file, isCrateRoot = DEFAULT_CRATE_ROOT) {
  if (RUST_SOURCE.test(file)) {
    const parts = file.split('/');
    for (let depth = 1; depth < parts.length; depth += 1) {
      const target = CARGO_TARGET_DIRECTORY.exec(parts.slice(0, depth).join('/'));
      if (target !== null && isCrateRoot(target[1] ?? '')) return false;
    }
    return true;
  }
  return PACKAGE_SOURCE.test(file) && !PACKAGE_TEST_PATH.test(file);
}

// Replaces comments with spaces (keeping line breaks) and drops every item
// marked `#[cfg(test)]`. String literals stay, because an intrinsic is named
// by a string. Raw strings, chars and lifetimes are recognised well enough to
// keep brace counting inside test items correct.
export function productionText(source, stripTestItems = true) {
  // UTF-16 code units, the unit of `length`, `slice` and `indexOf`.
  const out = source.split('');
  const blank = (from, to) => {
    for (let index = from; index < to; index += 1) if (out[index] !== '\n') out[index] = ' ';
  };
  // Pass 1: comments.
  // Literal membership is queried for each character of a removed item.
  // Index it once by UTF-16 offset, even when a malformed item rewinds to a comma.
  const literals = stripTestItems ? new Uint8Array(source.length) : null;
  let index = 0;
  while (index < source.length) {
    const two = source.slice(index, index + 2);
    if (two === '//') {
      const end = source.indexOf('\n', index);
      const stop = end === -1 ? source.length : end;
      blank(index, stop);
      index = stop;
    } else if (two === '/*') {
      // Rust block comments nest.
      let depth = 1;
      let cursor = index + 2;
      while (cursor < source.length && depth > 0) {
        if (source.startsWith('/*', cursor)) { depth += 1; cursor += 2; } else if (source.startsWith('*/', cursor)) { depth -= 1; cursor += 2; } else cursor += 1;
      }
      blank(index, cursor);
      index = cursor;
    } else {
      const literal = literalEnd(source, index);
      if (literal > index) {
        literals?.fill(1, index, literal);
        index = literal;
      } else index += 1;
    }
  }
  if (!stripTestItems) return out.join('');
  // Pass 2: `#[cfg(test)]` items.
  const text = out.join('');
  const marker = /#\[cfg\(test\)\]/g;
  let match;
  while ((match = marker.exec(text)) !== null) {
    if (literals[match.index]) continue;
    let cursor = match.index + match[0].length;
    // `const`, `static`, `type` and `let` items run to their top-level `;`, even
    // through initializer blocks such as `if a { .. } else { .. }`.
    const toSemicolon = SEMICOLON_ITEM.test(text.slice(cursor, cursor + 400));
    // Only a variant, field or argument (no item keyword) ends at a comma;
    // `impl<A, B>` and `where` clauses do not.
    const toComma = !ITEM.test(text.slice(cursor, cursor + 400));
    let depth = 0;
    let angles = 0;
    let firstComma = -1;
    let end = text.length;
    for (; cursor < text.length; cursor += 1) {
      if (literals[cursor]) continue;
      const character = text[cursor];
      // Brackets and parentheses nest too, so `[&str; 1]` does not end the item.
      if ('{[('.includes(character)) depth += 1;
      // Generic arguments nest for a field's comma: `Result<u8, Rope>,`.
      // At the item's own level, a `<` opens generic arguments only right after a name (`G<`, `::<`), so
      // a shift (`1 << 2`) or a spaced comparison does not.
      else if (depth === 0 && character === '<' && /[A-Za-z0-9_:]/.test(text[cursor - 1] ?? '') && !'<='.includes(text[cursor + 1])) angles += 1;
      else if (depth === 0 && character === '>' && !'-='.includes(text[cursor - 1])) angles = Math.max(0, angles - 1);
      else if ('}])'.includes(character)) {
        depth -= 1;
        // A closer of the enclosing item ends a last variant or field before it.
        // If an unclosed `<` carried removal this far, fall back to the first
        // top-level comma, so removal never runs past the variant or field.
        if (depth < 0) { end = angles > 0 && firstComma >= 0 ? firstComma + 1 : cursor; break; }
        // A const-generic brace (`G<{1}>`) does not end a field or signature.
        if (depth === 0 && character === '}' && !toSemicolon && angles === 0) { end = cursor + 1; break; }
      } else if (character === ';' && depth === 0) { end = cursor + 1; break; }
      // An enum variant, field or argument ends at its comma.
      else if (character === ',' && depth === 0 && toComma) {
        if (firstComma < 0) firstComma = cursor;
        if (angles === 0) { end = cursor + 1; break; }
      }
    }
    blank(match.index, end);
    marker.lastIndex = end;
  }
  return out.join('');
}

// The keyword that starts a semicolon-terminated item, after any further
// attributes and visibility.
const SEMICOLON_ITEM = /^(?:\s|#\[[^\]]*\])*(?:pub(?:\([^)]*\))?\s+)?(?:const(?!\s+(?:unsafe\s+|async\s+|extern\s+(?:"[^"]*"\s+)?)*fn\b)|static|type|let)\s/;

const ITEM = /^(?:\s|#\[[^\]]*\])*(?:pub(?:\([^)]*\))?\s+)?(?:const|static|type|let|fn|impl|mod|struct|enum|trait|use|extern|macro_rules!|unsafe|async)\b|^(?:\s|#\[[^\]]*\])*(?:pub(?:\([^)]*\))?\s+)?(?:union|default)\s+[A-Za-z_]/;
// `union` and `default` are keywords only before a name, so `union: u8` is a field.

/** Forbidden names in one file's production text: [{ line, name, text }]. */
export function forbiddenNames(source, file = 'x.rs') {
  const hits = [];
  // Package sources are scanned raw: JavaScript lexing (regex context, JSX
  // text, templates) has too many ways to mistake code for a comment, and a
  // name in a package comment failing closed costs only a rewording.
  (file.endsWith('.rs') ? productionText(source) : source).split('\n').forEach((line, number) => {
    for (const { name, pattern } of FORBIDDEN) {
      if (pattern.test(line)) hits.push({ line: number + 1, name, text: source.split('\n')[number].trim() });
    }
  });
  return hits;
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
// A `path` attribute (also inside `cfg_attr`) or `include!` family macro.
const PATH_OR_INCLUDE = /#\s*\[\s*(?:cfg_attr\s*\([^\]]*?,\s*)?path\s*=|\binclude(?:_str|_bytes)?\s*!/;
// The same, with an argument that is not a plain string literal (`concat!`, `env!`).
const UNRESOLVED_PATH = /#\s*\[\s*(?:cfg_attr\s*\([^\]]*?,\s*)?path\s*=\s*(?![\s"])|\binclude(?:_str|_bytes)?\s*!\s*[([{]\s*(?![\s"])/;
// The plain string literal a `path` attribute or `include!` names.
const PATH_LITERAL = /(?:#\s*\[\s*(?:cfg_attr\s*\([^\]]*?,\s*)?path\s*=|\binclude(?:_str|_bytes)?\s*!\s*[([{])\s*"([^"\\\n]+)"/g;

/**
 * Over-approximates the files production text in `namer` can pull in with
 * `path` or `include!`. Each such literal argument is resolved against the namer's
 * directory and its module directory; a literal naming a directory pulls in
 * everything under it, a `.rs` literal also matches any `crateFiles` entry
 * with the same name (an inline module can move the base directory), and a
 * pulled-in file brings the files under its own module directory. An
 * argument that is not a plain literal is `UNRESOLVED_PATH`'s job.
 */
export function pathTargets(namer, text, crateFiles) {
  if (!PATH_OR_INCLUDE.test(text)) return new Set();
  const dir = path.posix.dirname(namer);
  const stem = path.posix.basename(namer, '.rs');
  const bases = [dir];
  if (!['mod', 'lib', 'main'].includes(stem)) bases.push(path.posix.join(dir, stem));
  const targets = new Set();
  const under = (prefix) => crateFiles.filter((file) => file.startsWith(`${prefix}/`)).forEach((file) => targets.add(file));
  for (const match of text.matchAll(PATH_LITERAL)) {
    for (const base of bases) {
      const resolved = path.posix.normalize(path.posix.join(base, match[1]));
      if (resolved.endsWith('.rs')) {
        targets.add(resolved);
        under(resolved.endsWith('/mod.rs') ? path.posix.dirname(resolved) : resolved.slice(0, -3));
      } else under(resolved);
    }
    if (match[1].endsWith('.rs')) {
      const name = path.posix.basename(match[1]);
      crateFiles.filter((file) => path.posix.basename(file) === name).forEach((file) => targets.add(file));
    }
  }
  return targets;
}

/** The `.rs` files a Cargo manifest builds as a library, binary or build script (not tests, benches or examples). */
export function manifestTargets(manifest, text) {
  const targets = [];
  let section = '';
  for (const line of text.split('\n')) {
    const header = /^\s*\[\[?\s*([A-Za-z0-9_.-]+)\s*\]\]?/.exec(line);
    if (header !== null) { section = header[1]; continue; }
    const value = /^\s*(path|build)\s*=\s*"([^"]+\.rs)"/.exec(line);
    if (value === null) continue;
    if ((value[1] === 'path' && ['lib', 'bin'].includes(section)) || (value[1] === 'build' && section === 'package')) {
      targets.push(path.posix.normalize(path.posix.join(path.posix.dirname(manifest), value[2])));
    }
  }
  return targets;
}

/**
 * True when the Rust module file `file` is loaded only under `#[cfg(test)]`.
 * `read(path)` returns a file's text or null; `pinned(file)` is true for a
 * file no module proof may skip (a Cargo target, a crate root, anything under
 * `src/bin/`, or any file of a crate whose production text uses `path` or
 * `include!`). Some parent module file must declare `mod <name>;`, no
 * parent's production text may mention `mod <name>` at all (an ungated or
 * inline declaration) or the file's name, and a parent that does not gate the
 * declaration must itself be test-only. `rootsIn(dir)` lists the Cargo
 * target roots in `dir`, which are parents too. `pathDeclared(file)` also
 * declares it: true only when a `path` attribute outside comments names the
 * file and no production text in its crate mentions `mod <name>` (#477).
 * Production `path` text naming the file pins it.
 * A crate whose kept text `mayDeclareModules` is pinned by the caller (#480).
 * Anything else is not proven, so the file is scanned.
 */
export function testOnlyModule(file, read, pinned = () => false, memo = new Map(), rootsIn = () => [],
  pathDeclared = () => false) {
  if (!file.endsWith('.rs') || pinned(file)) return false;
  if (memo.has(file)) return memo.get(file);
  memo.set(file, false);
  const parts = file.split('/');
  const leaf = parts.pop();
  const name = leaf === 'mod.rs' ? parts.pop() : leaf.slice(0, -3);
  if (name === undefined || !IDENTIFIER.test(name) || ['lib', 'main', 'build'].includes(name)) return false;
  const dir = parts.join('/');
  const up = parts.slice(0, -1).join('/');
  const last = parts[parts.length - 1];
  const join = (...segments) => segments.filter(Boolean).join('/');
  const parents = [join(dir, 'lib.rs'), join(dir, 'main.rs'), join(dir, 'mod.rs')];
  if (last !== undefined) parents.push(join(up, `${last}.rs`));
  // A custom Cargo target root (`[[bin]] path = "src/worker.rs"`) loads its
  // modules from its own directory, like `lib.rs`.
  parents.push(...rootsIn(dir));
  // A `mod` under a `path` attribute loads the named file, not this one (#527).
  const mention = new RegExp(`(^|[^A-Za-z0-9_])mod\\s+${name}(?![A-Za-z0-9_])`);
  let declared = false;
  for (const candidate of parents) {
    const source = read(candidate);
    if (source === null) continue;
    if (!mention.test(source)) continue;
    const production = productionText(source);
    if (production.includes(`${name}.rs`) || production.includes(`${name}/`)) return false;
    if (mention.test(production) && !testOnlyModule(candidate, read, pinned, memo, rootsIn, pathDeclared)) return false;
    // Attributes are read with delimiters balanced and comments and literals
    // blanked, so a commented-out `path` does not override the declaration.
    if (declaresDefaultModule(source, name)) declared = true;
  }
  if (pathDeclared(file)) declared = true;
  memo.set(file, declared);
  return declared;
}

/** Scans Echo's production sources at `revision`; returns { files, hits }. */
export function scanEchoRevision(echoRepository, revision) {
  const run = (...args) => execFileSync('git', args, { cwd: echoRepository, encoding: 'utf8', maxBuffer: 1 << 28 });
  const tree = run('ls-tree', '-r', '--name-only', revision).split('\n').filter(Boolean);
  const present = new Set(tree);
  const manifests = tree.filter((file) => /(^|\/)Cargo\.toml$/.test(file));
  const crateRoots = new Set(manifests.map((file) => path.posix.dirname(file).replace(/^\.$/, '')));
  const sources = new Map();
  const read = (file) => {
    if (!present.has(file)) return null;
    if (!sources.has(file)) sources.set(file, run('show', `${revision}:${file}`));
    return sources.get(file);
  };
  const crateOf = (file) => {
    for (let dir = path.posix.dirname(file); ; dir = path.posix.dirname(dir)) {
      const key = dir === '.' ? '' : dir;
      if (crateRoots.has(key) || key === '') return key;
    }
  };
  const rust = tree.filter((file) => file.endsWith('.rs'));
  const crateFiles = new Map();
  for (const file of rust) {
    const crate = crateOf(file);
    if (!crateFiles.has(crate)) crateFiles.set(crate, []);
    crateFiles.get(crate).push(file);
  }
  const byPath = (file) => isProductionSource(file, (dir) => crateRoots.has(dir));
  const production = new Map();
  const text = (file) => {
    if (!production.has(file)) production.set(file, productionText(read(file)));
    return production.get(file);
  };
  // Cargo targets build on their own, whatever `mod` declarations also load them.
  const targets = new Set(manifests.flatMap((manifest) => manifestTargets(manifest, read(manifest))));
  // Only production code can pull a file into production, so `named` holds
  // what the scanned files pull in. A crate whose scanned text pulls in a file
  // by an expression the scan cannot resolve is `opaque`: all of its Rust files
  // are scanned. Each round can only add, so this reaches a fixed point.
  const rootsIn = (dir) => [...targets].filter((file) => path.posix.dirname(file) === (dir || '.'));
  // Files a `#[cfg(test)]`-gated `#[path]` attribute names: present outside
  // comments, absent from production text. Such a file counts as declared only
  // if no production text in its crate mentions `mod <name>` (an inline module,
  // `mod inner { mod x; }`, can load it where the parent check does not look)
  // and that production text declares no module the regex cannot read: it
  // must have no `include!`, and every `mod` keyword must be followed by a
  // plain identifier and `;` or `{` (so not `mod r#x;`, `mod $n;` or `mod`
  // passed as a token), read outside string literals. A `macro_rules!` that
  // could declare a module makes its crate macro-opaque, which pins the crate
  // (#633). Production text here is that of the
  // crate's files the scan keeps without this proof (a module a gated `mod`
  // chain proves test-only can only declare test-only children).
  // A crate root is a Cargo target or a default root at its own package's
  // root (`src/lib.rs`, `src/main.rs`, `src/bin/*.rs`, `src/bin/*/main.rs`);
  // `src/main.rs` deeper inside a package is an ordinary module file.
  const isCrateRoot = (namer) => {
    if (targets.has(namer)) return true;
    const crate = crateOf(namer);
    const local = crate === '' ? namer : namer.slice(crate.length + 1);
    return /^src\/(?:lib|main)\.rs$|^src\/bin\/(?:[^/]+\.rs|[^/]+\/main\.rs)$/.test(local);
  };
  const pathNamed = new Set();
  for (const file of rust) {
    const source = read(file);
    if (!/\bpath\b/.test(source)) continue;
    const ungated = exactPathAttributeTargets(file, text(file), isCrateRoot);
    for (const target of exactPathAttributeTargets(file, productionText(source, false), isCrateRoot)) {
      if (!ungated.has(target)) pathNamed.add(target);
    }
  }
  // `mod.rs` in a path literal is not the keyword; `include_str!` and
  // `include_bytes!` cannot declare a module.
  // A `macro_rules!` item is not listed: a macro that could declare a module
  // makes its crate macro-opaque below, which pins every file of the crate, so
  // the proof never runs; a macro that cannot (`opaque_id!`) declares nothing.
  const OPAQUE_MOD = /\bmod\b(?!\.rs\b)(?!\s+[A-Za-z_][A-Za-z0-9_]*\s*[;{])|\binclude\s*!/;
  const moduleName = (file) => {
    const parts = file.split('/');
    const leaf = parts.pop();
    return leaf === 'mod.rs' ? parts.pop() : leaf.slice(0, -3);
  };
  const tokens = new Map();
  const tokensOf = (file) => {
    if (!tokens.has(file)) tokens.set(file, withoutLiterals(text(file)));
    return tokens.get(file);
  };
  const pathDeclaredWith = (kept) => (file) => {
    if (!pathNamed.has(file)) return false;
    const name = moduleName(file);
    if (name === undefined || !IDENTIFIER.test(name)) return false;
    const mention = new RegExp(`(^|[^A-Za-z0-9_])mod\\s+${name}(?![A-Za-z0-9_])`);
    // A string cannot declare a module: `"mod"` in a message or a fixture is
    // data, so only the tokens outside literals can load this file.
    return !(crateFiles.get(crateOf(file)) ?? []).some((other) => kept(other)
      && (mention.test(tokensOf(other)) || OPAQUE_MOD.test(tokensOf(other))));
  };
  // Every `macro_rules!` in the tree, so an in-tree macro is judged by its body (#480).
  const definitions = new Map();
  for (const file of rust) {
    for (const [name, body] of macroDefinitions(productionText(read(file), false))) {
      if (!definitions.has(name)) definitions.set(name, []);
      definitions.get(name).push(body);
    }
  }
  const packageOf = (crate) => {
    const manifest = read(crate === '' ? 'Cargo.toml' : `${crate}/Cargo.toml`) ?? '';
    return /^\[package\][^[]*?^name\s*=\s*"([^"]+)"/m.exec(manifest)?.[1] ?? '';
  };
  const workspace = new Set([...crateRoots].map(packageOf).filter(Boolean).map((name) => name.replace(/-/g, '_')));
  // A file's text plus, through `use super::`, its parent modules' text, up
  // to three levels, so a macro re-exported from a parent resolves there.
  const parentModule = (file) => {
    const parts = file.split('/');
    const leaf = parts.pop();
    if (leaf === 'mod.rs') parts.pop();
    const dir = parts.join('/');
    return [`${dir}.rs`, `${dir}/mod.rs`, `${dir}/lib.rs`, `${dir}/main.rs`].find((candidate) => candidate !== file && present.has(candidate));
  };
  const useScope = (file) => {
    let scope = text(file);
    for (let current = file, level = 0; level < 3 && /\buse\s+super::/.test(text(current)); level += 1) {
      current = parentModule(current);
      if (current === undefined) break;
      scope += `\n${text(current)}`;
    }
    return scope;
  };
  const external = crateNames(read('Cargo.lock') ?? '', manifests.map(read), workspace);
  // A name bound with `as` (`use ext as e;`, `extern crate ext as e;`) can rename another crate (#489).
  for (const file of rust) {
    for (const [, alias] of text(file).matchAll(/\bas\s+([A-Za-z_][A-Za-z0-9_]*)\s*[;,}]/g)) external.add(alias);
  }
  const reexports = new Set(rust.filter(byPath).flatMap((file) => [...externalReexports(text(file), (root) => external.has(root))]));
  // A glob from a workspace crate is inert only if that crate cannot bring in an attribute macro (#633).
  const plainWorkspace = workspaceGlobJudge({ crateRoots, manifestOf: (crate) => read(crate === '' ? 'Cargo.toml' : `${crate}/Cargo.toml`) ?? '',
    packageOf, crateFiles, text, macroOpaque: () => new Set([...macroOpaque, ...opaque]), lock: read('Cargo.lock') ?? '' });
  // Built each round: the resolver memoizes, and what a glob may bring in depends on the opaque sets, which grow.
  const makeCould = () => moduleMacroResolver(definitions, catalogueResolver(MACRO_CATALOGUE, read('Cargo.lock') ?? '', plainWorkspace), workspace,
    { reexports, externalRoot: (root) => external.has(root) });
  let named = new Set();
  let opaque = new Set();
  let macroOpaque = new Set();
  let files;
  for (;;) {
    const could = makeCould();
    const memo = new Map();
    const [currentNamed, currentOpaque, currentMacroOpaque] = [named, opaque, macroOpaque];
    // A macro-opaque crate keeps every production-path file scanned; unlike an
    // opaque crate, it does not pull in test-target files.
    const pinned = (file) => targets.has(file) || currentNamed.has(file) || /(^|\/)src\/bin\//.test(file)
      || currentOpaque.has(crateOf(file)) || currentMacroOpaque.has(crateOf(file));
    const candidate = (file) => byPath(file) || currentNamed.has(file) || (file.endsWith('.rs') && currentOpaque.has(crateOf(file)));
    const keptMemo = new Map();
    const kept = (file) => candidate(file) && !testOnlyModule(file, read, pinned, keptMemo, rootsIn);
    const pathDeclared = pathDeclaredWith(kept);
    files = tree.filter((file) => candidate(file) && !testOnlyModule(file, read, pinned, memo, rootsIn, pathDeclared));
    const nextNamed = new Set();
    const nextOpaque = new Set();
    const nextMacroOpaque = new Set();
    for (const file of files) {
      if (!file.endsWith('.rs')) continue;
      // A macro that could declare a module makes its crate opaque (#480).
      if (mayDeclareModules(text(file), could, packageOf(crateOf(file)), useScope(file))) nextMacroOpaque.add(crateOf(file));
      if (!/\b(path|include)/.test(read(file))) continue;
      if (UNRESOLVED_PATH.test(text(file))) nextOpaque.add(crateOf(file));
      for (const target of pathTargets(file, text(file), crateFiles.get(crateOf(file)) ?? [])) nextNamed.add(target);
    }
    if (nextNamed.size === named.size && nextOpaque.size === opaque.size && nextMacroOpaque.size === macroOpaque.size) break;
    [named, opaque, macroOpaque] = [nextNamed, nextOpaque, nextMacroOpaque];
  }
  const hits = [];
  for (const file of files) {
    for (const hit of forbiddenNames(read(file), file)) hits.push({ file, ...hit });
  }
  return { files: files.length, hits };
}

function main() {
  const [echoRepository, root = process.cwd()] = process.argv.slice(2);
  if (echoRepository === undefined) throw new Error('usage: echo-no-text-intrinsic.mjs <echo repository> [jedit root]');
  const revisions = pinnedEchoRevisions(root);
  let failed = revisions.length === 0;
  for (const revision of revisions) {
    const { files, hits } = scanEchoRevision(echoRepository, revision);
    process.stdout.write(`echo ${revision}: ${files} production source files scanned, ${hits.length} text names\n`);
    for (const hit of hits) process.stdout.write(`  ${hit.file}:${hit.line} ${hit.name}: ${hit.text}\n`);
    if (files === 0 || hits.length > 0) failed = true;
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
