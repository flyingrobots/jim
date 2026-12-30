import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { REPO_ROOT } from './repo-root.mjs';

// Which files can a change affect? Every tracked script is read for the names of other tracked files:
// imports, `importDist('app', 'x.js')`, `path.join(ROOT, 'dist', 'ui', 'x.js')`, `new URL(...)`,
// script arguments and code held in strings. Extra names only widen the answer. A script that names a
// directory reads its files as data, so it depends on them but not on what they load in turn. A path
// that no file names has no dependents, and the planner runs everything for it.
const SCRIPT_PATTERN = /\.[cm]?[jt]s$/u;
const APPLICATION_PREFIX = 'src/';
const COMPILED_PREFIX = 'dist/';
// Every change here runs everything already, and these scripts name application folders of their own.
const EDICT_PREFIX = 'edict/';
const PACKAGE_MANIFEST = 'package.json';
// Its literals only check that the shared build exists, so they name no input of the importing spec.
const DIST_HELPER = 'spec/dist-helpers.mjs';
const LITERAL = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/gu;
// `import type ... from` and `import { type A, type B } from`: the compiler removes both.
const TYPE_ONLY_IMPORT = /\b(?:import|export)\s+(?:type\s[^;'"]*?|\{(?:\s*type\s+[\w$]+(?:\s+as\s+[\w$]+)?\s*,?)+\s*\})\s*from\s+['"][^'"]+['"]/gu;
const JOINED = /^\s*,\s*$/u;
const MANIFEST_WORD = /[\w./:-]+/gu;
const FILE_WORD = /[\w./-]+\.[cm]?[jt]s\b/gu;
// `npm run NAME` in a command, or `'run', 'NAME'` in an argument list.
const SCRIPT_NAME = /\brun(?:\s+|['"]\s*,\s*['"])(?:--silent(?:\s+|['"]\s*,\s*['"]))?([\w:-]+)/gu;
const MAX_GIT_OUTPUT = 256 * 1024 * 1024;
const NPM = /\bnpm\b/u;
const INTERPOLATION = '${';
// Alone, dots are a key, a separator or path arithmetic (`part === '..'`), not a folder that is read.
const DOTS_ONLY = /^[./]*$/u;
const COMPILED_EXTENSIONS = Object.freeze([['.js', '.ts'], ['.mjs', '.mts']]);

export function repositoryReferenceGraph(root = REPO_ROOT) {
  const paths = git(root, ['ls-files', '-z']).toString().split('\0').filter(Boolean);
  return buildReferenceGraph(paths, (name) => readFileSync(path.join(root, name), 'utf8'));
}

/** The same graph for a commit, so a file the change deletes still has the readers it had there. */
export function commitReferenceGraph(commit, root = REPO_ROOT) {
  const paths = git(root, ['ls-tree', '-r', '-z', '--name-only', commit]).toString().split('\0').filter(Boolean);
  const read = paths.filter((name) => SCRIPT_PATTERN.test(name) || name === PACKAGE_MANIFEST);
  const texts = commitTexts(root, commit, read);
  return buildReferenceGraph(paths, (name) => texts.get(name));
}

/** `git cat-file --batch` answers each name with a header line ending in the byte count, then the bytes. */
function commitTexts(root, commit, names) {
  const output = git(root, ['cat-file', '--batch'], names.map((name) => `${commit}:${name}\n`).join(''));
  const texts = new Map();
  let start = 0;
  for (const name of names) {
    const header = output.indexOf('\n', start);
    const end = header + 1 + Number(output.toString('utf8', start, header).split(' ').at(-1));
    texts.set(name, output.toString('utf8', header + 1, end));
    start = end + 1;
  }
  return texts;
}

function git(root, args, input) {
  const result = spawnSync('git', args, { cwd: root, input, maxBuffer: MAX_GIT_OUTPUT });
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${String(result.stderr)}`);
  return result.stdout;
}

export function buildReferenceGraph(paths, read) {
  const tree = new RepositoryTree(paths);
  const packageScripts = tree.files.has(PACKAGE_MANIFEST) ? packageScriptFiles(read(PACKAGE_MANIFEST), tree) : new Map();
  const references = new Map();
  for (const name of paths) {
    if (SCRIPT_PATTERN.test(name) && name !== DIST_HELPER) {
      references.set(name, scriptReferences(name, read(name), { tree, packageScripts }));
    }
  }
  return new ReferenceGraph(tree, references);
}

class RepositoryTree {
  constructor(paths) {
    this.files = new Set(paths);
    this.directories = new Map();
    for (const name of paths) {
      for (let parent = path.posix.dirname(name); parent !== '.'; parent = path.posix.dirname(parent)) {
        if (!this.directories.has(parent)) this.directories.set(parent, []);
        this.directories.get(parent).push(name);
      }
    }
  }

  /** The tracked file a name means, trying the source of a compiled module. */
  file(name) {
    const spellings = [name, ...COMPILED_EXTENSIONS
      .filter(([compiled]) => name.endsWith(compiled))
      .map(([compiled, source]) => name.slice(0, -compiled.length) + source)];
    return spellings.find((spelling) => this.files.has(spelling));
  }

  filesUnder(name) {
    return this.directories.get(name.replace(/\/$/u, '')) ?? [];
  }
}

class ReferenceGraph {
  #tree;
  #references;
  #loaders;
  #listers;

  constructor(tree, references) {
    this.#tree = tree;
    this.#references = references;
    this.#loaders = readersOf(references, ({ files }) => files);
    this.#listers = readersOf(references, ({ listed }) => listed);
  }

  has(name) {
    return this.#tree.files.has(name);
  }

  /** The path itself and everything that reads it, directly or not. Empty for an absent path. */
  dependentsOf(name) {
    if (!this.#tree.files.has(name)) return [];
    return walk([name, ...this.#listers.get(name) ?? []], (current) => this.#loaders.get(current) ?? []);
  }

  /** The roots and every file they load by name; a directory they merely mention is left out. */
  loadedBy(isRoot) {
    const roots = [...this.#references.keys()].filter(isRoot);
    return new Set(walk(roots, (current) => this.#references.get(current)?.files ?? []));
  }
}

function readersOf(references, select) {
  const readers = new Map();
  for (const [reader, targets] of references) {
    for (const target of select(targets)) {
      if (!readers.has(target)) readers.set(target, new Set());
      readers.get(target).add(reader);
    }
  }
  return readers;
}

function walk(start, next) {
  const seen = new Set(start);
  for (const current of seen) {
    for (const found of next(current)) seen.add(found);
  }
  return [...seen];
}

/** Each package script's name with the tracked files its command, and any script it runs, names. */
function packageScriptFiles(text, tree) {
  const scripts = JSON.parse(text).scripts ?? {};
  const words = (name) => scripts[name].match(MANIFEST_WORD) ?? [];
  const commands = (start) => walk([start], (name) => words(name).filter((word) => Object.hasOwn(scripts, word)));
  return new Map(Object.keys(scripts).map((name) => [
    name, commands(name).flatMap(words).filter((word) => tree.files.has(word)),
  ]));
}

function scriptReferences(name, text, { tree, packageScripts }) {
  const found = { files: new Set(), listed: new Set() };
  const directory = path.posix.dirname(name);
  const loaded = text.replace(TYPE_ONLY_IMPORT, '');
  // Application code names files relative to itself, or beside it; other strings are its own data.
  const application = name.startsWith(APPLICATION_PREFIX);
  for (const run of literalRuns(loaded)) {
    const [first] = run.parts;
    if (!application || first.startsWith('.')) addRun(run, directory, tree, found);
    else if (tree.files.has(`${directory}/${first}`)) found.files.add(`${directory}/${first}`);
  }
  if (application) return found;
  for (const word of loaded.match(FILE_WORD) ?? []) addFile(word, directory, tree, found);
  if (NPM.test(text)) {
    const named = new Set([...text.matchAll(SCRIPT_NAME)].map((match) => match[1]));
    for (const [script, files] of packageScripts) if (named.has(script)) for (const file of files) found.files.add(file);
  }
  if (name.startsWith(EDICT_PREFIX)) found.listed.clear();
  return found;
}

/** Comma-separated literals, as `importDist` and `path.join` take them, stay together as one run. */
function literalRuns(text) {
  const runs = [];
  let end = 0;
  for (const match of text.matchAll(LITERAL)) {
    const gap = text.slice(end, match.index);
    const value = match[1] ?? match[2] ?? match[3];
    const fixed = value.split(INTERPOLATION)[0];
    const computed = fixed !== value;
    const literal = computed ? fixed.slice(0, fixed.lastIndexOf('/') + 1) : value;
    if (runs.length > 0 && JOINED.test(gap)) runs.at(-1).parts.push(literal);
    else runs.push({ parts: [literal] });
    end = match.index + match[0].length;
  }
  return runs;
}

function addRun({ parts }, directory, tree, found) {
  for (let last = 0; last < parts.length; last += 1) {
    for (let first = last; first >= 0; first -= 1) {
      addFile(parts.slice(first, last + 1).join('/'), directory, tree, found);
    }
  }
  const named = parts.join('/');
  if (DOTS_ONLY.test(named)) return;
  for (const candidate of repositoryNames(named, directory)) {
    // A folder of compiled modules is one a computed import picks from, so its modules are loaded.
    const compiled = candidate.startsWith(COMPILED_PREFIX) && candidate.length > COMPILED_PREFIX.length;
    const source = compiled ? APPLICATION_PREFIX + candidate.slice(COMPILED_PREFIX.length) : candidate;
    for (const file of tree.filesUnder(source)) (compiled ? found.files : found.listed).add(file);
  }
}

/** Adds the tracked file a name means: as written, as compiled output, or as an application module. */
function addFile(name, directory, tree, found) {
  for (const candidate of repositoryNames(name, directory)) {
    const compiled = candidate.startsWith(COMPILED_PREFIX) ? candidate.slice(COMPILED_PREFIX.length) : candidate;
    for (const spelling of [candidate, APPLICATION_PREFIX + compiled]) {
      const file = tree.file(spelling);
      if (file !== undefined) found.files.add(file);
    }
  }
}

/** Repository paths a name may mean: relative to its file, or from the repository root. */
function repositoryNames(name, directory) {
  const rooted = path.posix.normalize(name).replace(/^(?:\.\.\/)+|^\/+/u, '');
  if (!name.startsWith('.')) return [rooted];
  return [path.posix.normalize(path.posix.join(directory, name)), rooted];
}
