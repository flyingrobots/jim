// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// The macro catalogue for the Echo no-text-intrinsic gate (#480): which
// external macros, at which locked versions, cannot declare a module.
import { readFileSync } from 'node:fs';

export const MACRO_CATALOGUE = JSON.parse(readFileSync(new URL('./echo-macro-catalogue.json', import.meta.url), 'utf8'));

// True when `text` imports `name` from `krate` by name or glob.
function imports(text, krate, name) {
  return new RegExp(`\\buse\\s+(?:::)?${krate}::[^;]*(?:\\b${name}\\b|\\*)`).test(text);
}

/**
 * The external macros `catalogue` rules out, as a function of (call,
 * invoking text, invoking package): only when that package's own entries in
 * Echo's `lock` depend on the macro's crate, at catalogued versions only. A
 * qualified call matches by crate; a bare one only when the invoking text
 * imports it from that crate (`use krate::...name` or a glob). A `generated`
 * macro matches when the text invokes the entry's macro; a `helpers`
 * attribute when the text names one of the entry's derives or attributes.
 * `inertGlobRoot(root, name)` says a glob from `root` cannot bring in a helper-named
 * attribute macro: the catalogued crate, or a workspace crate that is not a
 * proc-macro crate (only a proc-macro crate exports an attribute macro).
 */
export function catalogueResolver(catalogue, lock, inertGlobRoot = () => false) {
  const packages = new Map();
  for (const block of lock.split(/\n\[\[package\]\]\n/).slice(1)) {
    const name = /^name = "([^"]+)"/m.exec(block)?.[1];
    const version = /^version = "([^"]+)"/m.exec(block)?.[1];
    if (name === undefined || version === undefined) continue;
    const dependencies = [...block.matchAll(/^ "([^"]+)",?$/gm)].map((match) => match[1].split(' '));
    if (!packages.has(name)) packages.set(name, []);
    packages.get(name).push({ version, dependencies });
  }
  // The versions of `krate` that package `user` depends on; none when it does not.
  const versions = (krate, user) => {
    const all = (packages.get(krate) ?? []).map((entry) => entry.version);
    const named = (packages.get(user) ?? []).flatMap((entry) => entry.dependencies)
      .filter(([name]) => name === krate).map(([, version]) => version ?? (all.length === 1 ? all[0] : null));
    return named.includes(null) ? all : named;
  };
  // An expander is a transitive dependency, so every locked version counts.
  const expandersListed = (entry) => (entry.expanders ?? []).every((expander) => {
    const locked = (packages.get(expander.crate) ?? []).map((item) => item.version);
    return locked.length > 0 && locked.every((version) => expander.versions.includes(version));
  });
  const entries = (user) => catalogue.entries.filter((entry) => {
    const used = versions(entry.crate, user);
    return used.length > 0 && used.every((version) => entry.versions.includes(version)) && expandersListed(entry);
  });
  const field = { bang: 'macros', attribute: 'attributes', derive: 'derives' };
  return ({ root, name, kind }, text, user) => entries(user).some((entry) => {
    const krate = entry.crate.replace(/-/g, '_');
    // kind glob: true when a glob import of `root` cannot bring in `name`.
    if (kind === 'glob') return root === krate && entry.exports !== undefined && !entry.exports.includes(name);
    if ((entry[field[kind]] ?? []).includes(name)) return root === krate || (root === '' && imports(text, krate, name));
    if (root !== '') return false;
    if (kind === 'bang') {
      return (entry.generated ?? []).includes(name)
        && entry.macros.some((macro) => new RegExp(`\\b${krate}\\s*::\\s*${macro}\\s*!`).test(text));
    }
    // A helper is inert only beside its owning derive, and only when no
    // `use` brings in another item of that name.
    return kind === 'attribute' && (entry.helpers ?? []).includes(name)
      && !mayBind(text, name, (root) => root === krate || inertGlobRoot(root, name))
      && (entry.derives ?? []).some((owner) => new RegExp(`\\bderive\\s*\\([^)]*\\b${owner}\\b`).test(text));
  });
}

const USE_TOKEN = /\s*(::|\{|\}|,|\*|(?:r#)?[A-Za-z_][A-Za-z0-9_]*)/y;
// Glob roots that bring in no foreign item named like a helper: the standard
// library, and this crate's own modules (a `pub use` that re-exports another
// crate's item into them is the resolver's `tainted` check).
const INERT_GLOB_ROOTS = ['std', 'core', 'alloc', 'crate', 'self', 'super'];

/**
 * Parses the `use` tree `tree` (the text between `use` and `;`) into the names
 * it binds and the roots it globs. A path segment that is only traversed binds
 * nothing: `serde` in `use serde::{A, B};` is the crate, not a name in scope.
 * A leaf binds itself or its `as` alias, `self` in a group binds the group's
 * parent segment, and a glob is reported by its root. Returns null when the
 * tree is not one this reads (a metavariable, a stray token), which callers
 * must treat as binding anything.
 */
function useBindings(tree) {
  USE_TOKEN.lastIndex = 0;
  let token = null;
  let end = 0;
  const advance = () => {
    USE_TOKEN.lastIndex = end;
    const match = USE_TOKEN.exec(tree);
    token = match === null ? null : match[1];
    if (match !== null) end = USE_TOKEN.lastIndex;
  };
  const isName = (value) => value !== null && /^(?:r#)?[A-Za-z_][A-Za-z0-9_]*$/.test(value);
  const names = new Set();
  const globs = [];
  // One subtree below `parent`: a path ending in a leaf, a glob or a group.
  const parse = (parent, prefix) => {
    const segments = [];
    if (token === '::') advance();
    for (;;) {
      if (token === '{') {
        advance();
        const owner = segments.length > 0 ? segments[segments.length - 1] : parent;
        while (token !== '}') {
          if (!parse(owner, [...prefix, ...segments])) return false;
          if (token === ',') advance();
          else if (token !== '}') return false;
        }
        advance();
        return true;
      }
      if (token === '*') { globs.push([...prefix, ...segments]); advance(); return true; }
      if (!isName(token) || token === 'as') return false;
      segments.push(token.replace(/^r#/, ''));
      advance();
      if (token === '::') { advance(); continue; }
      let bound = segments[segments.length - 1];
      if (bound === 'self') bound = segments.length > 1 ? segments[segments.length - 2] : parent;
      if (token === 'as') {
        advance();
        if (!isName(token) && token !== '_') return false;
        bound = token;
        advance();
      }
      if (bound === undefined) return false;
      if (bound !== '_') names.add(bound.replace(/^r#/, ''));
      return true;
    }
  };
  advance();
  if (!parse(undefined, []) || token !== null || /\S/.test(tree.slice(end))) return null;
  return { names, globs };
}

/**
 * True when `text` may bind `name` in item scope by something other than the
 * crate itself: a `use` item that binds it (or cannot be read, or globs
 * from a root that is not the standard library, a local module or an `inertRoot`), an
 * `extern crate .. as name`, or a module named `name`. Traversing `name` as a
 * path (`use serde::Serialize;`) binds nothing. Errs towards true.
 */
function mayBind(text, name, inertRoot) {
  if (new RegExp(`\\bextern\\s+crate\\b[^;]*\\bas\\s+${name}\\b|\\bmod\\s+${name}\\b`).test(text)) return true;
  const parsedUses = [...text.matchAll(/\buse\b([^;]*);/g)].map(([, tree]) => useBindings(tree));
  if (parsedUses.includes(null)) return true;
  // A name this text binds itself (`use evil as h;`, `extern crate evil as h;`) is not the workspace crate of that name.
  const bound = aliased(text);
  for (const parsed of parsedUses) {
    if (parsed.names.has(name)) return true;
    if (parsed.globs.some((path) => path.includes(name) || !inertGlob(path, bound, modulesOf(text), inertRoot))) return true;
  }
  return /\buse\b(?![^;]*;)/.test(text);
}

// Names `text` binds with `extern crate`, which can alias an outside crate onto any root a glob names.
function aliased(text) {
  const names = new Set();
  const raw = (name) => name.replace(/^r#/, '');
  for (const [, crate, alias] of text.matchAll(/\bextern\s+crate\s+((?:r#)?[A-Za-z_][A-Za-z0-9_]*)(?:\s+as\s+((?:r#)?[A-Za-z_][A-Za-z0-9_]*))?/g)) names.add(raw(alias ?? crate));
  for (const [, tree] of text.matchAll(/\buse\b([^;]*);/g)) for (const name of useBindings(tree)?.names ?? []) names.add(name);
  return names;
}

// Names of the modules `text` declares (`mod h;`, `mod h { .. }`).
function modulesOf(text) {
  return new Set([...text.matchAll(/\bmod\s+(?:r#)?([A-Za-z_][A-Za-z0-9_]*)/g)].map((match) => match[1]));
}

// A glob is inert when its root is the standard library or this crate's scope
// and the segment that follows is not a name the text bound to an outside
// crate, or when `inertRoot` vouches for the root. A bound root (an alias of
// `std`, or a rebound workspace name) is never inert.
function inertGlob(path, bound, modules, inertRoot) {
  const [root, next] = path;
  if (root === undefined || bound.has(root)) return false;
  if (INERT_GLOB_ROOTS.includes(root)) return !(['self', 'crate', 'super'].includes(root) && next !== undefined && bound.has(next));
  // A module declared here shadows a workspace crate of the same name.
  return !modules.has(root) && inertRoot(root);
}

/**
 * True when a `pub use` item in `text` may re-export an item called `name`:
 * it binds the name, is unreadable, or globs from anything but the standard
 * library or this crate's own scope. Explicit other names re-export nothing
 * called `name`.
 */
export function mayReexport(text, name) {
  for (const [, tree] of text.matchAll(/\bpub(?:\s*\([^)]*\))?\s+use\b([^;]*);/g)) {
    const parsed = useBindings(tree);
    if (parsed === null || parsed.names.has(name)) return true;
    if (parsed.globs.some((path) => path.includes(name) || !inertGlob(path, aliased(text), new Set(), () => false))) return true;
  }
  return false;
}

/**
 * The path roots that name another crate: every package in Echo's `lock`
 * and every dependency key (a rename) in the `manifests` texts, with `-` as
 * `_`, minus the `workspace` packages. Any other root is a module (#489).
 */
export function crateNames(lock, manifests, workspace) {
  const names = new Set([...lock.matchAll(/^name = "([^"]+)"/gm)].map((match) => match[1]));
  for (const manifest of manifests) {
    let dependencies = false;
    for (const line of (manifest ?? '').split('\n')) {
      const table = /^\s*\[[^\]]*dependencies\.([A-Za-z0-9_-]+)\]/.exec(line);
      if (table !== null) names.add(table[1]);
      const header = /^\s*\[([^\]]+)\]/.exec(line);
      if (header !== null) { dependencies = /dependencies$/.test(header[1].trim()); continue; }
      const key = /^\s*([A-Za-z0-9_-]+)\s*=/.exec(line);
      if (dependencies && key !== null) names.add(key[1]);
    }
  }
  return new Set([...names].map((name) => name.replace(/-/g, '_')).filter((name) => !workspace.has(name)));
}
