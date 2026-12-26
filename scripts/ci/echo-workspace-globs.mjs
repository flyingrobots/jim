// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// Which workspace crates a glob import (`use h::*;`) cannot bring a
// proc-macro attribute in from, for the echo no-text-intrinsic scan (#633).
import { mayReexport } from './echo-macro-catalogue.mjs';
import { macroDefinitions } from './echo-macro-resolver.mjs';

/**
 * Returns `plainWorkspace(root, helper)`: true when a glob from the workspace
 * crate `root` cannot bring in an attribute macro called `helper`. The crate
 * must not be a proc-macro crate or depend on one (a plain crate can
 * `pub use` another's macros); the manifest is not parsed, so any `proc-macro`
 * or `proc_macro` text marks a crate and any mention of a marked crate's name
 * or path marks its dependents. A manifest that renames a dependency
 * (`h = { package = "evil" }`, or a `[dependencies.h]` table with `package`)
 * makes `h` another crate, so a renamed key is never plain. A crate whose
 * macro bodies hold a `use`, that `pub use`s the helper's name, a glob or a
 * path it cannot read, or that is macro-opaque (an external macro may expand
 * to a re-export), or that shares its name with a package of the lock that has
 * a source (a registry or git package), is not plain either. `macroOpaque()` is the scan's current
 * set, which only grows.
 */
export function workspaceGlobJudge({ crateRoots, manifestOf, packageOf, crateFiles, text, macroOpaque, lock = '' }) {
  // A package of the same name from a registry or git source makes the root ambiguous between crates.
  const sourced = new Set([...lock.split(/\n\[\[package\]\]\n/).slice(1)].filter((block) => /^source = /m.test(block))
    .map((block) => /^name = "([^"]+)"/m.exec(block)?.[1]).filter(Boolean).map((name) => name.replace(/-/g, '_')));
  // A glob from a workspace crate is inert only if that crate cannot bring in
  // a proc-macro attribute: it is not a proc-macro crate and does not depend on
  // one (a plain crate can `pub use` another's macros). The manifest is not
  // parsed: any `proc-macro` or `proc_macro` text marks the crate (fail closed),
  // and any mention of a marked crate's name or path marks its dependents.
  const procCrates = [...crateRoots].filter((crate) => /proc[-_]macro/.test(manifestOf(crate)));
  const mentions = (manifest, crate) => [packageOf(crate), crate.split('/').pop()].filter(Boolean)
    .some((name) => new RegExp(`(?<![A-Za-z0-9_-])${name.replace(/[-_]/g, '[-_]')}(?![A-Za-z0-9_-])`).test(manifest));
  const renamedKeys = new Set();
  for (const crate of crateRoots) {
    let header = '';
    for (const line of manifestOf(crate).split('\n')) {
      const table = /^\s*\[(.*)\]\s*$/.exec(line);
      if (table !== null) { header = table[1]; continue; }
      if (!/\bpackage\s*=/.test(line)) continue;
      const key = /^\s*"?([A-Za-z0-9_-]+)"?\s*=\s*\{/.exec(line)?.[1] ?? /dependencies\.\s*"?([A-Za-z0-9_-]+)"?\s*$/.exec(header)?.[1];
      renamedKeys.add((key ?? '*').replace(/-/g, '_'));
    }
  }
  // A macro body holding a `use` can re-export with a visibility it takes as an argument.
  const macroUses = (crate) => (crateFiles.get(crate) ?? []).some((file) => macroDefinitions(text(file)).some(([, body]) => /\buse\b/.test(body)));
  const plainCrates = new Map([...crateRoots]
    .filter((crate) => !procCrates.includes(crate) && !procCrates.some((proc) => mentions(manifestOf(crate), proc)) && !macroUses(crate))
    .map((crate) => [packageOf(crate).replace(/-/g, '_'), crate]).filter(([name]) => name !== ''));
  return (root, helper) => plainCrates.has(root) && !sourced.has(root) && !renamedKeys.has('*') && !renamedKeys.has(root)
    && !macroOpaque().has(plainCrates.get(root))
    && !(crateFiles.get(plainCrates.get(root)) ?? []).some((file) => mayReexport(text(file), helper));
}
