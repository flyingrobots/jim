// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// The macro resolver for the Echo no-text-intrinsic gate (#480): whether
// production text invokes a macro that could declare a module.

// Standard macros whose expansion cannot declare a module (#480). `include!`
// can, but `pathTargets` and `UNRESOLVED_PATH` already follow it. A bare name
// counts as standard only when no Echo `macro_rules!` shadows it.
const NON_DECLARING_MACROS = new Set(['assert', 'include', 'assert_eq', 'assert_ne', 'debug_assert', 'debug_assert_eq',
  'debug_assert_ne', 'cfg', 'column', 'compile_error', 'concat', 'dbg', 'env', 'eprint', 'eprintln', 'file',
  'format', 'format_args', 'include_bytes', 'include_str', 'line', 'matches', 'module_path', 'option_env', 'panic',
  'print', 'println', 'stringify', 'thread_local', 'todo', 'unimplemented', 'unreachable', 'vec', 'write', 'writeln']);
// Built-in attributes and derives, which expand to no module.
const BUILTIN_ATTRIBUTES = new Set(['allow', 'warn', 'deny', 'forbid', 'expect', 'cfg', 'cfg_attr', 'derive', 'doc', 'test',
  'ignore', 'should_panic', 'inline', 'cold', 'track_caller', 'must_use', 'deprecated', 'repr', 'non_exhaustive', 'path',
  'macro_export', 'macro_use', 'no_mangle', 'export_name', 'link', 'link_name', 'link_section', 'used',
  'automatically_derived', 'global_allocator', 'target_feature', 'no_std', 'no_implicit_prelude', 'recursion_limit',
  'feature', 'crate_type', 'crate_name', 'windows_subsystem', 'debugger_visualizer', 'unsafe', 'instruction_set',
  'collapse_debuginfo', 'panic_handler', 'type_length_limit', 'default']);
const TOOL_ROOTS = new Set(['rustfmt', 'clippy', 'diagnostic', 'rustdoc']);
const BUILTIN_DERIVES = new Set(['Debug', 'Clone', 'Copy', 'PartialEq', 'Eq', 'PartialOrd', 'Ord', 'Hash', 'Default']);
const STD_ROOTS = ['std', 'core', 'alloc'];
const LOCAL_ROOTS = ['crate', 'self', 'super', '$crate'];
// Keywords before a unary `!` (`return !(x)`) are not macro names.
const KEYWORDS = new Set(['as', 'break', 'else', 'if', 'in', 'let', 'match', 'move', 'mut', 'return', 'while', 'yield']);
// Rust identifiers are Unicode (`δ!`), so names use XID classes (#489).
const MACRO_CALL = /((?:\$?[\p{XID_Start}_]\p{XID_Continue}*\s*::\s*)*)(?:r#)?([\p{XID_Start}_]\p{XID_Continue}*)\s*!\s*[([{]/gu;
const ATTRIBUTE = /#\s*!?\s*\[/g;
const ATTRIBUTE_PATH = /^\s*((?:[\p{XID_Start}_]\p{XID_Continue}*\s*::\s*)*)([\p{XID_Start}_]\p{XID_Continue}*)/u;
const IDENTIFIER_CHARACTER = /[\p{XID_Continue}$]/u;

const DEFINITION = /\bmacro_rules\s*!\s*(?:r#)?([\p{XID_Start}_]\p{XID_Continue}*)\s*[([{]/gu;
const CLOSE = { '(': ')', '[': ']', '{': '}' };
// Text a macro body can emit that declares or loads a module.
const LOADS_MODULE = /\bmod\b|#\s*!?\s*\[\s*(?:cfg_attr\s*\([^\]]*?,\s*)?path\b|\binclude\s*!/;
const MACRO_DEPTH = 8;
// `name` as a whole Rust identifier; `\b` is ASCII-only (#489).
const named = (name) => new RegExp(`(?<!\\p{XID_Continue})${name}(?!\\p{XID_Continue})`, 'u');

// The index just past the bracket group that opens at `open`.
function groupEnd(text, open) {
  const stack = [CLOSE[text[open]]];
  let index = open + 1;
  for (; index < text.length && stack.length > 0; index += 1) {
    if (CLOSE[text[index]] !== undefined) stack.push(CLOSE[text[index]]);
    else if (text[index] === stack[stack.length - 1]) stack.pop();
  }
  return index;
}

// `text` split at commas outside brackets.
function topLevelItems(text) {
  const items = [];
  let depth = 0;
  let from = 0;
  for (let index = 0; index < text.length; index += 1) {
    if ('([{'.includes(text[index])) depth += 1;
    else if (')]}'.includes(text[index])) depth -= 1;
    else if (text[index] === ',' && depth === 0) { items.push(text.slice(from, index)); from = index + 1; }
  }
  items.push(text.slice(from));
  return items.filter((item) => item.trim() !== '');
}

/**
 * The `macro_rules!` definitions in `text`, with literal contents removed
 * first (a string cannot open a definition, #489), as [name, body, start,
 * end]; offsets index `stripLiterals(text)`.
 */
export function macroDefinitions(source) {
  const text = stripLiterals(source);
  const found = [];
  for (const match of text.matchAll(DEFINITION)) {
    const open = match.index + match[0].length - 1;
    const end = groupEnd(text, open);
    found.push([match[1], text.slice(open + 1, end - 1), match.index, end]);
  }
  return found;
}

const call = (qualifier, name, kind) => ({ root: qualifier.split('::')[0].trim(), name, kind });

// The macros one attribute's content invokes: itself, its derives, or the
// attributes a `cfg_attr` applies.
function attributeMacros(content) {
  const head = ATTRIBUTE_PATH.exec(content);
  if (head === null) return [];
  const [, qualifier, name] = head;
  const rest = content.slice(head[0].length).trim();
  const inner = rest.startsWith('(') ? rest.slice(1, groupEnd(rest, 0) - 1) : '';
  if (qualifier === '' && name === 'cfg_attr') return topLevelItems(inner).slice(1).flatMap(attributeMacros);
  if (qualifier === '' && name === 'derive') {
    return topLevelItems(inner).map((item) => ATTRIBUTE_PATH.exec(item)).filter(Boolean)
      .map(([, q, n]) => call(q.replace(/\s/g, ''), n, 'derive'));
  }
  return [call(qualifier.replace(/\s/g, ''), name, 'attribute')];
}

// The macros `text` invokes: { root, name, kind } (`root` is the path's first
// segment, '' when bare; kind is bang, attribute or derive), or null for one
// named by a metavariable. A bang call also carries its argument text.
function invokedMacros(text) {
  const calls = [];
  for (const match of text.matchAll(MACRO_CALL)) {
    const before = text[match.index - 1];
    if (before === '$' && match[1] === '') { calls.push(null); continue; }
    if (before !== undefined && IDENTIFIER_CHARACTER.test(before)) continue;
    const [, qualifier, name] = match;
    if ((qualifier === '' && KEYWORDS.has(name)) || name === 'macro_rules') continue;
    const open = match.index + match[0].length - 1;
    calls.push({ ...call(qualifier.replace(/\s/g, ''), name, 'bang'), args: text.slice(open + 1, groupEnd(text, open) - 1) });
  }
  for (const match of text.matchAll(ATTRIBUTE)) {
    const open = match.index + match[0].length - 1;
    calls.push(...attributeMacros(text.slice(open + 1, groupEnd(text, open) - 1)));
  }
  return calls;
}

// `text` with string and character literal contents removed: a literal
// invokes no macro.
function stripLiterals(text) {
  return text.replace(/'(?:[^'\\\n]|\\.)'|r(#*)"[\s\S]*?"\1|"(?:[^"\\]|\\[\s\S])*"/g, '""');
}

// The crates whose macros can shadow the standard prelude in `text`: each
// path root of a `use` item with a glob (`use a::*`, `use {std::fmt, a::*}`),
// and each `extern crate` (any form of `#[macro_use]` on it can bring its
// macros in, so every one counts). A glob inside a group is attributed to
// every root the group names, which over-approximates.
function globRoots(text) {
  const roots = [];
  for (const [item] of text.matchAll(/\buse\b[^;]*;/g)) {
    if (!item.includes('*')) continue;
    const body = item.replace(/^use\s*(?:::)?\s*/, '');
    const top = /^([A-Za-z_][A-Za-z0-9_]*)\s*::/.exec(body);
    if (top !== null) roots.push(top[1]);
    else for (const [, root] of body.matchAll(/(?:^|[{,]\s*)(?:::)?([A-Za-z_][A-Za-z0-9_]*)\s*::/g)) roots.push(root);
  }
  for (const [, root] of text.matchAll(/\bextern\s+crate\s+([A-Za-z_][A-Za-z0-9_]*)/g)) roots.push(root);
  return roots;
}

/**
 * A resolver telling whether a macro call could expand to a module
 * declaration, given the invoking text and package (#480):
 * - built-in attributes and derives, and standard macros not shadowed by an
 *   Echo `macro_rules!`, cannot;
 * - an Echo `macro_rules!` (a bare name not imported from another crate, or
 *   a path through `crate`, `self`, `super`, `$crate` or a workspace
 *   package) can only when a body emits `mod`, a `path` attribute or
 *   `include!`, invokes a macro through a metavariable, or invokes a macro
 *   that can, to `MACRO_DEPTH` levels;
 * - any other macro can, unless `catalogued(call, text, package)`.
 * Definitions are keyed by name, so same-name Echo macros are judged together.
 * `reexports` holds the names (or '*' for a glob) any `pub use` in the tree
 * takes from another crate; `externalRoot(root)` is true for a root naming another
 * crate (by default, any root but `crate`, `self`, `super` and the workspace).
 */
export function moduleMacroResolver(definitions, catalogued = () => false, workspace = new Set(),
  { reexports = new Set(), externalRoot = (root) => !LOCAL_ROOTS.includes(root) && !workspace.has(root) } = {}) {
  const memo = new Map();
  // A workspace package name counts only where `text` does not rebind it: a
  // same-name module, an `as` binding, or a `use` item naming it anywhere but
  // as its leading segment (`use ext::h;`, `use ext::{h};`), since a local
  // import shadows the extern prelude (#498). Over-approximates, which only
  // keeps more files scanned.
  const rebound = (root, text) => new RegExp(`\\b(?:mod|as)\\s+${root}(?![A-Za-z0-9_])`).test(text)
    || [...text.matchAll(/\buse\b[^;]*;/g)].some(([item]) => new RegExp(`[^A-Za-z0-9_\\s:]\\s*${root}(?![A-Za-z0-9_])|::\\s*${root}(?![A-Za-z0-9_])`)
      .test(item.replace(/^use\s*(?:::)?\s*/, ' ')));
  const localIn = (text) => (root) => LOCAL_ROOTS.includes(root) || (workspace.has(root) && !rebound(root, text));
  // A rebound workspace name could route to any crate, so it stays unknown:
  // a catalogue entry for another crate of that name cannot vouch for it.
  const reboundIn = (text) => (root) => workspace.has(root) && rebound(root, text);
  // A body's paths resolve where it expands, so the invoking package's
  // catalogue applies to them; bare names in a body read no imports.
  const could = (name, depth, user) => {
    const bodies = definitions.get(name);
    if (bodies === undefined || depth === 0) return true;
    const key = `${user}\0${name}`;
    if (memo.has(key)) return memo.get(key);
    memo.set(key, true);
    const result = bodies.some((body) => LOADS_MODULE.test(body)
      || invokedMacros(stripLiterals(body)).some((callee) => judge(callee, body, user, depth - 1)));
    memo.set(key, result);
    return result;
  };
  const judge = (callee, text, user, depth) => {
    if (callee === null) return true;
    const local = localIn(text);
    const unknown = reboundIn(text);
    if (callee.kind === 'attribute' && (callee.root === '' ? BUILTIN_ATTRIBUTES.has(callee.name) : TOOL_ROOTS.has(callee.root))) return false;
    // A glob import from another crate can shadow a standard macro or derive
    // name, and an Echo definition elsewhere in the tree (#489).
    const shadowing = () => globRoots(text).some((root) => !STD_ROOTS.includes(root) && !local(root)
      && (unknown(root) || !catalogued({ root, name: callee.name, kind: 'glob' }, text, user)));
    // A built-in derive name counts only when no `use` or glob can rebind it
    // to another derive (#489): each `use` naming it must come from the
    // standard library, or from this crate or workspace when no `pub use` in the tree
    // re-exports that name (or a glob) from another crate.
    // A name some `pub use` takes from another crate can arrive through any
    // local path, named or glob (`use self::m::*`), so such a path proves nothing (#489).
    const tainted = reexports.has(callee.name) || reexports.has('*');
    const localGlob = () => globRoots(text).some(local);
    const rebinds = (item) => {
      const root = /^use\s*(?:::)?\s*([A-Za-z_][A-Za-z0-9_]*)\s*::/.exec(item)?.[1];
      return root === undefined || (!STD_ROOTS.includes(root) && (externalRoot(root) || reexports.has(callee.name) || reexports.has('*')));
    };
    if (callee.kind === 'derive' && BUILTIN_DERIVES.has(callee.name) && (STD_ROOTS.includes(callee.root)
      || (callee.root === '' && !shadowing() && !(tainted && localGlob()) && ![...text.matchAll(/\buse\b[^;]*;/g)]
        .some(([item]) => named(callee.name).test(item) && rebinds(item))))) return false;
    // A helper attribute can be shadowed by an item some `pub use` takes from another crate into a module a local glob imports.
    if (callee.kind === 'attribute' && callee.root === '' && tainted && localGlob()) return true;
    if (callee.kind !== 'bang') return (callee.root !== '' && unknown(callee.root)) || !catalogued(callee, text, user);
    if (STD_ROOTS.includes(callee.root)) return !NON_DECLARING_MACROS.has(callee.name);
    if (callee.root !== '' && unknown(callee.root)) return true;
    if (callee.root !== '') return local(callee.root) && !tainted ? could(callee.name, depth, user) : !catalogued(callee, text, user);
    // A bare call a glob of a rebound workspace name could supply is unknown.
    if (globRoots(text).some(unknown)) return true;
    const external = new RegExp(`\\buse\\s+(?:::)?([A-Za-z_][A-Za-z0-9_]*)::[^;]*${named(callee.name).source}`, 'u').exec(text);
    if (external !== null && STD_ROOTS.includes(external[1])) return !NON_DECLARING_MACROS.has(callee.name);
    if (external !== null && unknown(external[1])) return true;
    if (external !== null && !local(external[1])) return !catalogued(callee, text, user);
    if (tainted && (external !== null || localGlob())) return !catalogued(callee, text, user);
    if (shadowing()) return !catalogued(callee, text, user);
    if (definitions.has(callee.name)) return could(callee.name, depth, user);
    if (NON_DECLARING_MACROS.has(callee.name)) return false;
    return !catalogued(callee, text, user);
  };
  return (callee, text, user) => judge(callee, text, user, MACRO_DEPTH);
}

/**
 * The names (or '*') `pub use` items in `text` re-export from a root
 * `external` accepts (another crate), or from a grouped `use {..}` (#489).
 * A relative path names a child module, whose own re-exports are read too.
 */
export function externalReexports(text, external) {
  const names = new Set();
  for (const [item] of stripLiterals(text).matchAll(/\bpub\s*(?:\([^)]*\)\s*)?use\b[^;]*;/g)) {
    const body = item.replace(/^pub\s*(?:\([^)]*\)\s*)?use\s*(?:::)?\s*/, '');
    const root = /^([A-Za-z_][A-Za-z0-9_]*)\s*::/.exec(body)?.[1];
    if (root !== undefined && !external(root)) continue;
    if (body.includes('*')) names.add('*');
    for (const [name] of body.matchAll(/[\p{XID_Start}_]\p{XID_Continue}*/gu)) names.add(name);
  }
  return names;
}

/**
 * True when production text `text`, outside its own `macro_rules!` bodies,
 * invokes a macro (bang, attribute or derive) `could` does not rule out
 * declaring a module. A macro from another crate (`y::decl!(x);` expanding
 * to `pub mod x;`) leaves no `mod` text to read (#480), and a call whose
 * arguments hold `mod`, a `path` attribute or `include!` can forward them
 * into a declaration (`d!(mod, x)` emitting `$k $n;`, #489). `scope` is the text
 * whose `use` items name the macros in scope (the file plus the parent
 * modules it imports from with `use super::`).
 */
export function mayDeclareModules(text, could = moduleMacroResolver(new Map()), user = '', scope = text) {
  const clean = stripLiterals(text);
  let outside = '';
  let from = 0;
  for (const [, , start, end] of macroDefinitions(text)) { outside += clean.slice(from, start); from = end; }
  outside += clean.slice(from);
  const names = stripLiterals(scope);
  return invokedMacros(outside).some((callee) => callee === null
    || (callee.args !== undefined && LOADS_MODULE.test(callee.args)) || could(callee, names, user));
}
