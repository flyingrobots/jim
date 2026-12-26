#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { evaluateFrozenPaths } from './frozen-paths.mjs';
import { classifyHeaviness } from './heavy-paths.mjs';
import {
  TEST_SHARDS,
  TEST_SHARD_NAMES,
  normalizeRepoPath,
  testShardForSpec,
} from './test-shards.mjs';

const FULL_REASON = 'full-ci';
const RELEASE_GATE_REASON = 'release-gate';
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
const SPEC_PATH_PATTERN = /\.spec\.mjs$/;
const PACKAGE_JSON_PATH = 'package.json';
const PACKAGE_LOCK_PATH = 'package-lock.json';
const BIJOU_DEPENDENCY_REASON = 'bijou-dependency-change';
export const PACKAGE_CHANGE_KINDS = Object.freeze({
  BijouOnly: 'bijou-only',
  Full: 'full',
});
const BIJOU_PACKAGE_PREFIX = '@flyingrobots/bijou';
const DEPENDENCY_MAP_NAMES = Object.freeze([
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
]);
const FULL_CI_PATH_PREFIXES = Object.freeze([
  '.github/',
  'scripts/ci/',
]);
const FULL_CI_PATHS = Object.freeze([
  'tsconfig.json',
]);
const FULL_CI_PATH_PATTERNS = Object.freeze([
  /^scripts\/quality/,
  /^quality-baseline\.json$/,
]);
const CONTRACT_PATH_PREFIXES = Object.freeze([
  'contracts/',
  'src/generated/',
]);
const CONTRACT_PATH_PATTERNS = Object.freeze([
  /^scripts\/gen-/,
]);
const ECHO_PATH_PATTERNS = Object.freeze([
  /^scripts\/jedit-echo/,
  /^scripts\/jedit-production/,
  /^scripts\/ports\/echo/,
  /^src\/adapters\/.*(?:echo|jedit|production|recovery|wsc)/,
  /^src\/app\/.*(?:echo|jedit|production|recovery|restart|text-runtime|wsc)/,
  /^src\/ports\/.*(?:echo|jedit|production|recovery|wsc)/,
  /^src\/transport\//,
]);
const WORKSPACE_PATH_PATTERNS = Object.freeze([
  /^src\/adapters\/workspace/,
  /^src\/app\/workspace\//,
  /^src\/ports\/file-system/,
  /^src\/ui\/.*(?:drawer|editor|feedback|footer|markdown|panel|source|workspace)/,
]);
const TITLE_PATH_PATTERNS = Object.freeze([
  /^src\/adapters\/title/,
  /^src\/app\/title/,
  /^src\/ui\/.*(?:theme|title|bunny|teapot)/,
]);
const WEB_SITE_PATH_PATTERNS = Object.freeze([
  /^src\/web\//,
  /^src\/adapters\/web\//,
  /^site\//,
]);
const DOCS_PATH_PREFIXES = Object.freeze([
  'docs/',
]);
const DOCS_PATHS = Object.freeze([
  'ARCHITECTURE.md',
  'README.md',
]);

if (isMainModule()) {
  main();
}

export function planChangedShards(paths, options = {}) {
  if (paths.length === 0) {
    return fullPlan(['no-changed-paths']);
  }

  const shardSet = new Set();
  const reasons = [];
  let releaseGate = false;
  const packageChangeKind = options.packageChangeKind ?? PACKAGE_CHANGE_KINDS.Full;

  for (const pathName of paths.map(normalizeRepoPath)) {
    const impact = impactForPath(pathName, packageChangeKind);
    reasons.push({ path: pathName, reason: impact.reason, shards: impact.shards });
    if (impact.full) {
      return fullPlan([impact.reason], paths);
    }
    for (const shard of impact.shards) {
      shardSet.add(shard);
    }
    releaseGate = releaseGate || impact.releaseGate;
  }

  return {
    full: false,
    heavy: classifyHeaviness(paths).heavy,
    releaseGate,
    testShards: sortedShards([...shardSet]),
    changedPaths: paths.map(normalizeRepoPath).sort(compareText),
    reasons,
  };
}

export function impactForPath(pathName, packageChangeKind = PACKAGE_CHANGE_KINDS.Full) {
  if (isPackagePath(pathName) && packageChangeKind === PACKAGE_CHANGE_KINDS.BijouOnly) {
    return shardImpact(BIJOU_DEPENDENCY_REASON, [
      TEST_SHARDS.ContractApi,
      TEST_SHARDS.EchoAuthority,
      TEST_SHARDS.TitleRendering,
      TEST_SHARDS.WorkspaceUi,
    ], true);
  }
  if (isFullCiPath(pathName)) {
    return fullImpact('ci-or-package-change');
  }
  if (SPEC_PATH_PATTERN.test(pathName)) {
    return shardImpact('changed-spec', [testShardForSpec(pathName)], false);
  }
  if (isContractPath(pathName)) {
    return shardImpact('contract-or-codegen-change', [TEST_SHARDS.ContractApi, TEST_SHARDS.EchoAuthority], true);
  }
  if (matchesAny(pathName, ECHO_PATH_PATTERNS)) {
    return shardImpact('echo-authority-change', [TEST_SHARDS.EchoAuthority, TEST_SHARDS.WorkspaceUi], true);
  }
  if (matchesAny(pathName, TITLE_PATH_PATTERNS)) {
    return shardImpact('title-rendering-change', [TEST_SHARDS.TitleRendering, TEST_SHARDS.WorkspaceUi], false);
  }
  if (matchesAny(pathName, WORKSPACE_PATH_PATTERNS)) {
    return shardImpact('workspace-ui-change', [TEST_SHARDS.WorkspaceUi, TEST_SHARDS.EchoAuthority], false);
  }
  if (matchesAny(pathName, WEB_SITE_PATH_PATTERNS)) {
    // Every shard, because the browser code is imported across them; no release gate, because no
    // Echo host input changed. The heavy jobs are skipped by heavy-paths.mjs, not here.
    return shardImpact('web-or-site-change', TEST_SHARD_NAMES, false);
  }
  if (isDocsPath(pathName)) {
    return shardImpact('docs-change', [], false);
  }
  return fullImpact('unknown-path');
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
    ? fullPlan([FULL_REASON])
    : planChangedShards(paths, { packageChangeKind: classifyPackageChange(options.baseRef, options.headRef, paths) });

  if (options.githubOutput) {
    writeGithubOutput(plan);
  }
  if (options.summary) {
    writeSummary(plan);
  }
  if (options.json) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
  } else {
    process.stdout.write(`${plan.testShards.join('\n')}\n`);
  }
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
  // a light directory cannot hide the source path.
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

function classifyPackageChange(baseRef, headRef, paths) {
  const packagePaths = paths.map(normalizeRepoPath).filter(isPackagePath);
  if (packagePaths.length === 0) {
    return PACKAGE_CHANGE_KINDS.Full;
  }

  return packagePaths.every((pathName) => isBijouOnlyJsonChange(baseRef, headRef, pathName))
    ? PACKAGE_CHANGE_KINDS.BijouOnly
    : PACKAGE_CHANGE_KINDS.Full;
}

function isBijouOnlyJsonChange(baseRef, headRef, pathName) {
  const baseJson = readJsonAtRef(baseRef, pathName);
  const headJson = readJsonAtRef(headRef, pathName);
  if (baseJson == null || headJson == null) {
    return false;
  }

  if (pathName === PACKAGE_JSON_PATH) {
    return jsonEqual(normalizeManifestObject(baseJson), normalizeManifestObject(headJson));
  }
  if (pathName === PACKAGE_LOCK_PATH) {
    return jsonEqual(normalizeLockObject(baseJson), normalizeLockObject(headJson));
  }
  return false;
}

function readJsonAtRef(refName, pathName) {
  const result = spawnSync('git', ['show', `${refName}:${pathName}`], {
    cwd: process.cwd(),
    encoding: 'utf8',
  });
  if (result.status !== 0) {
    return null;
  }

  try {
    return JSON.parse(result.stdout);
  } catch {
    return null;
  }
}

function normalizeManifestObject(value) {
  const clone = cloneJson(value);
  normalizeDependencyMaps(clone);
  return clone;
}

function normalizeLockObject(value) {
  const clone = cloneJson(value);
  normalizeDependencyMaps(clone);
  normalizePackageEntries(clone.packages, isBijouLockPackagePath);
  normalizePackageEntries(clone.dependencies, isBijouPackageName);
  return clone;
}

function normalizePackageEntries(entries, isBijouEntry) {
  if (!isRecord(entries)) {
    return;
  }
  for (const [entryName, entry] of Object.entries(entries)) {
    if (!isRecord(entry)) {
      continue;
    }
    normalizeDependencyMaps(entry);
    if (isBijouEntry(entryName)) {
      normalizePackageIdentity(entry);
    }
  }
}

function normalizePackageIdentity(entry) {
  for (const key of ['version', 'resolved', 'integrity']) {
    if (key in entry) {
      entry[key] = '__BIJOU_VERSIONED_FIELD__';
    }
  }
}

function normalizeDependencyMaps(value) {
  if (!isRecord(value)) {
    return;
  }
  for (const mapName of DEPENDENCY_MAP_NAMES) {
    const dependencyMap = value[mapName];
    if (!isRecord(dependencyMap)) {
      continue;
    }
    for (const dependencyName of Object.keys(dependencyMap)) {
      if (isBijouPackageName(dependencyName)) {
        dependencyMap[dependencyName] = '__BIJOU_DEPENDENCY__';
      }
    }
  }
}

function fullPlan(reasons, paths = []) {
  return {
    full: true,
    heavy: true,
    releaseGate: true,
    testShards: [...TEST_SHARD_NAMES],
    changedPaths: paths.map(normalizeRepoPath).sort(compareText),
    reasons: reasons.map((reason) => ({ path: '*', reason, shards: [...TEST_SHARD_NAMES] })),
  };
}

function fullImpact(reason) {
  return {
    full: true,
    releaseGate: true,
    reason,
    shards: [...TEST_SHARD_NAMES],
  };
}

function shardImpact(reason, shards, releaseGate) {
  return {
    full: false,
    releaseGate,
    reason,
    shards: sortedShards(shards),
  };
}

function isFullCiPath(pathName) {
  return isPackagePath(pathName)
    || FULL_CI_PATHS.includes(pathName)
    || FULL_CI_PATH_PREFIXES.some((prefix) => pathName.startsWith(prefix))
    || matchesAny(pathName, FULL_CI_PATH_PATTERNS);
}

function isPackagePath(pathName) {
  return pathName === PACKAGE_JSON_PATH || pathName === PACKAGE_LOCK_PATH;
}

function isContractPath(pathName) {
  return CONTRACT_PATH_PREFIXES.some((prefix) => pathName.startsWith(prefix))
    || matchesAny(pathName, CONTRACT_PATH_PATTERNS);
}

function isDocsPath(pathName) {
  return DOCS_PATHS.includes(pathName)
    || DOCS_PATH_PREFIXES.some((prefix) => pathName.startsWith(prefix));
}

function matchesAny(pathName, patterns) {
  return patterns.some((pattern) => pattern.test(pathName));
}

function isBijouLockPackagePath(pathName) {
  return pathName.startsWith(`node_modules/${BIJOU_PACKAGE_PREFIX}`);
}

function isBijouPackageName(packageName) {
  return packageName === BIJOU_PACKAGE_PREFIX || packageName.startsWith(`${BIJOU_PACKAGE_PREFIX}-`);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function jsonEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sortedShards(shards) {
  const allowed = new Set(shards);
  return TEST_SHARD_NAMES.filter((shard) => allowed.has(shard));
}

function writeGithubOutput(planValue) {
  const outputPath = process.env[GITHUB_OUTPUT_ENV];
  if (outputPath == null) {
    return;
  }
  appendFileSync(outputPath, `test_shards=${JSON.stringify(planValue.testShards)}\n`);
  appendFileSync(outputPath, `release_gate=${String(planValue.releaseGate)}\n`);
  appendFileSync(outputPath, `full=${String(planValue.full)}\n`);
  appendFileSync(outputPath, `heavy=${String(planValue.heavy)}\n`);
}

function writeSummary(planValue) {
  const summary = [
    '### CI shard plan',
    '',
    `Full CI: ${String(planValue.full)}`,
    `Rust, Edict and Echo jobs: ${planValue.heavy ? 'run' : 'skipped (web, docs and site paths only)'}`,
    `Release gate: ${String(planValue.releaseGate)}`,
    `Test shards: ${planValue.testShards.join(', ')}`,
    '',
    '| Path | Reason | Shards |',
    '| --- | --- | --- |',
    ...planValue.reasons.map((reason) => `| ${reason.path} | ${reason.reason} | ${reason.shards.join(', ')} |`),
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
