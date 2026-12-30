#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { commitReferenceGraph, repositoryReferenceGraph } from './blast-radius.mjs';
import { evaluateFrozenPaths } from './frozen-paths.mjs';
import { classifyPackageChange, isPackagePath, PACKAGE_CHANGE_KINDS } from './package-change.mjs';
import {
  TEST_SHARDS,
  TEST_SHARD_NAMES,
  discoverSpecFiles,
  normalizeRepoPath,
  testShardForSpec,
} from './test-shards.mjs';

export { PACKAGE_CHANGE_KINDS };

const FULL_REASON = 'full-ci';
const GITHUB_OUTPUT_ENV = 'GITHUB_OUTPUT';
const GITHUB_STEP_SUMMARY_ENV = 'GITHUB_STEP_SUMMARY';
const JSON_FLAG = '--json';
const FULL_FLAG = '--full';
const ENFORCE_FROZEN_FLAG = '--enforce-frozen';
const GITHUB_OUTPUT_FLAG = '--github-output';
const SUMMARY_FLAG = '--summary';
const BASE_FLAG = '--base';
const HEAD_FLAG = '--head';
const DEFAULT_BASE_REF = 'origin/main';
const DEFAULT_HEAD_REF = 'HEAD';
const BIJOU_DEPENDENCY_REASON = 'bijou-dependency-change';
const BIJOU_SHARDS = Object.freeze([
  TEST_SHARDS.ContractApi, TEST_SHARDS.EchoAuthority, TEST_SHARDS.TitleRendering, TEST_SHARDS.WorkspaceUi,
]);
// The CI rules, and the inputs of the Rust, Edict and Echo jobs.
const EVERYTHING_PREFIXES = Object.freeze(['.github/workflows/ci.yml', 'scripts/ci/', 'native/', 'edict/', 'contracts/']);
const EVERYTHING_PATHS = Object.freeze(['tsconfig.json']);
// Tests never read Markdown, except that one checks the issue templates.
const DOCS_PATTERN = /^docs\/|^LICENSE$|^(?!\.github\/).*\.md$/u;
const EDICT_PREFIX = 'edict/';
const RELEASE_GATE_SCRIPT = 'scripts/jedit-echo-host-witness.mjs';
// The authority evidence names these tests, so every run of their shard includes them.
const WITNESS_SPEC = 'spec/jedit-echo-host-witness.spec.mjs';
const AMBIGUOUS_SEGMENTS = Object.freeze(['', '.', '..']);

let repositoryGraph;

if (isMainModule()) {
  main();
}

/**
 * Chooses the checks for a change. Documentation needs none. Application code, specs and tooling need
 * the specs that reach them. Everything else runs everything: an input of the Rust, Edict and Echo
 * jobs, the CI rules, an ambiguous path, and a path nothing is known to read. A deleted file has the
 * readers it had in the base commit, so without `options.baseGraph` it runs everything.
 */
export function planChangedShards(paths, options = {}) {
  if (paths.length === 0) {
    return fullPlan('no-changed-paths');
  }
  const names = paths.map(normalizeRepoPath).sort(compareText);
  const impacts = names.map((name) => ({ path: name, ...impactForPath(name, options) }));
  const everything = impacts.find((impact) => impact.full);
  if (everything !== undefined) {
    return fullPlan(everything.reason, names);
  }
  const reached = new Set(impacts.flatMap((impact) => impact.specs));
  if ([...reached].some((spec) => testShardForSpec(spec) === TEST_SHARDS.EchoAuthority)) {
    reached.add(WITNESS_SPEC);
  }
  const specs = discoverSpecFiles().filter((spec) => reached.has(spec));
  const shards = new Set(specs.map(testShardForSpec));
  return {
    full: false,
    code: impacts.some((impact) => impact.code),
    heavy: impacts.some((impact) => impact.heavy),
    releaseGate: impacts.some((impact) => impact.releaseGate),
    testShards: TEST_SHARD_NAMES.filter((shard) => shards.has(shard)),
    specs,
    changedPaths: names,
    reasons: impacts.map(({ path, reason, specs: own }) => ({ path, reason, specs: own.length })),
  };
}

function impactForPath(pathName, { packageChangeKind = PACKAGE_CHANGE_KINDS.Full, baseGraph }) {
  if (pathName.split('/').some((segment) => AMBIGUOUS_SEGMENTS.includes(segment))) {
    return fullImpact('ambiguous-path');
  }
  if (isPackagePath(pathName) && packageChangeKind === PACKAGE_CHANGE_KINDS.BijouOnly) {
    // The Edict toolchain lock pins both package files, so its jobs still run.
    const specs = discoverSpecFiles().filter((spec) => BIJOU_SHARDS.includes(testShardForSpec(spec)));
    return { ...codeImpact(BIJOU_DEPENDENCY_REASON, specs), heavy: true, releaseGate: true };
  }
  if (isEverythingPath(pathName)) {
    return fullImpact('ci-package-or-native-change');
  }
  if (DOCS_PATTERN.test(pathName)) {
    return { ...codeImpact('docs-change', []), code: false };
  }
  repositoryGraph ??= repositoryReferenceGraph();
  const deleted = !repositoryGraph.has(pathName);
  return reachedImpact(pathName, deleted && baseGraph !== undefined ? baseGraph() : repositoryGraph);
}

function reachedImpact(pathName, graph) {
  const dependents = graph.dependentsOf(pathName);
  const specs = discoverSpecFiles().filter((spec) => dependents.includes(spec));
  if (specs.length === 0) {
    return fullImpact('no-known-reader');
  }
  if (graph.loadedBy((name) => name.startsWith(EDICT_PREFIX)).has(pathName)) {
    return fullImpact('edict-input');
  }
  const releaseGate = graph.loadedBy((name) => name === RELEASE_GATE_SCRIPT).has(pathName);
  return { ...codeImpact('reached-by-imports', specs), releaseGate };
}

function codeImpact(reason, specs) {
  return { full: false, code: true, heavy: false, releaseGate: false, reason, specs };
}

function parseArgs(args) {
  const parsed = {
    baseRef: DEFAULT_BASE_REF,
    headRef: DEFAULT_HEAD_REF,
    full: process.env.JEDIT_CI_FULL === '1',
    enforceFrozen: process.env.JEDIT_CI_ENFORCE_FROZEN === '1',
    githubOutput: false,
    json: false,
    summary: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === BASE_FLAG) {
      parsed.baseRef = requiredValue(args, index, arg);
      index += 1;
    } else if (arg === HEAD_FLAG) {
      parsed.headRef = requiredValue(args, index, arg);
      index += 1;
    } else if (arg === FULL_FLAG) {
      parsed.full = true;
    } else if (arg === ENFORCE_FROZEN_FLAG) {
      parsed.enforceFrozen = true;
    } else if (arg === GITHUB_OUTPUT_FLAG) {
      parsed.githubOutput = true;
    } else if (arg === JSON_FLAG) {
      parsed.json = true;
    } else if (arg === SUMMARY_FLAG) {
      parsed.summary = true;
    } else {
      process.stderr.write(`unknown argument: ${arg}\n`);
      process.exit(1);
    }
  }

  return parsed;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const paths = changedPaths(options.baseRef, options.headRef);

  if (options.enforceFrozen) {
    const frozenVerdict = evaluateFrozenPaths(paths, { allowTitleChanges: false });
    if (!frozenVerdict.allowed) {
      process.stderr.write(`${frozenVerdict.reason}\n`);
      process.exit(1);
    }
  }

  const plan = options.full
    ? fullPlan(FULL_REASON)
    : planChangedShards(paths, {
      packageChangeKind: classifyPackageChange(options.baseRef, options.headRef, paths),
      baseGraph: once(() => commitReferenceGraph(options.baseRef)),
    });

  if (options.githubOutput) {
    writeGithubOutput(plan);
  }
  if (options.summary) {
    writeSummary(plan);
  }
  if (options.json) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
  } else {
    process.stdout.write(`${plan.specs.join('\n')}\n`);
  }
}

function once(compute) {
  let value;
  return () => (value ??= compute());
}

function isMainModule() {
  return process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href;
}

function requiredValue(args, index, flag) {
  const value = args[index + 1];
  if (value == null || value.startsWith('--')) {
    process.stderr.write(`missing value for ${flag}\n`);
    process.exit(1);
  }
  return value;
}

export function changedPaths(baseRef, headRef, cwd = process.cwd()) {
  // --no-renames: a rename lists its old path as a deletion too, so moving a heavy-job input into
  // `docs/` cannot hide the source path.
  const result = spawnSync('git', ['diff', '--name-only', '--no-renames', baseRef, headRef], {
    cwd,
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    process.stderr.write(result.stderr);
    return [];
  }
  return result.stdout.split('\n').map((line) => line.trim()).filter(Boolean);
}

function fullPlan(reason, paths = []) {
  const specs = discoverSpecFiles();
  return {
    full: true,
    code: true,
    heavy: true,
    releaseGate: true,
    testShards: [...TEST_SHARD_NAMES],
    specs,
    changedPaths: paths,
    reasons: [{ path: '*', reason, specs: specs.length }],
  };
}

function fullImpact(reason) {
  return { ...codeImpact(reason, []), full: true };
}

function isEverythingPath(pathName) {
  return isPackagePath(pathName)
    || EVERYTHING_PATHS.includes(pathName)
    || EVERYTHING_PREFIXES.some((prefix) => pathName.startsWith(prefix));
}

function writeGithubOutput(planValue) {
  const outputPath = process.env[GITHUB_OUTPUT_ENV];
  if (outputPath == null) {
    return;
  }
  appendFileSync(outputPath, `test_shards=${JSON.stringify(planValue.testShards)}\n`);
  appendFileSync(outputPath, `specs=${JSON.stringify(planValue.specs)}\n`);
  appendFileSync(outputPath, `code=${String(planValue.code)}\n`);
  appendFileSync(outputPath, `release_gate=${String(planValue.releaseGate)}\n`);
  appendFileSync(outputPath, `full=${String(planValue.full)}\n`);
  appendFileSync(outputPath, `heavy=${String(planValue.heavy)}\n`);
}

function writeSummary(planValue) {
  const summary = [
    '### CI shard plan',
    '',
    `Full CI: ${String(planValue.full)}`,
    `Rust, Edict and Echo jobs: ${planValue.heavy ? 'run' : 'skipped (no input of theirs changed)'}`,
    `Release gate: ${String(planValue.releaseGate)}`,
    `Build and tests: ${planValue.code ? 'run' : 'skipped (documentation only)'}`,
    `Specs: ${String(planValue.specs.length)} of ${String(discoverSpecFiles().length)}, in ${planValue.testShards.join(', ') || 'no shard'}`,
    '',
    '| Path | Reason | Specs |',
    '| --- | --- | --- |',
    ...planValue.reasons.map(({ path, reason, specs }) => `| ${path} | ${reason} | ${String(specs)} |`),
    '',
  ].join('\n');
  const summaryPath = process.env[GITHUB_STEP_SUMMARY_ENV];
  if (summaryPath == null) {
    process.stdout.write(`${summary}\n`);
  } else {
    appendFileSync(summaryPath, `${summary}\n`);
  }
}

function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}
