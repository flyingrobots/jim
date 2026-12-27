import { spawnSync } from 'node:child_process';
import { normalizeRepoPath } from './test-shards.mjs';

const PACKAGE_JSON_PATH = 'package.json';
const PACKAGE_LOCK_PATH = 'package-lock.json';
export const PACKAGE_CHANGE_KINDS = Object.freeze({
  BijouOnly: 'bijou-only',
  Full: 'full',
});
const LOCK_PACKAGE_ROOT = 'node_modules/';
const BIJOU_PACKAGE = /^@flyingrobots\/bijou(?:-[a-z0-9]+)*$/u;
const DEPENDENCY_MAP_NAMES = Object.freeze([
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
]);

export function classifyPackageChange(baseRef, headRef, paths, cwd = process.cwd(), env = process.env) {
  const packagePaths = paths.map(normalizeRepoPath).filter(isPackagePath);
  if (packagePaths.length === 0) {
    return PACKAGE_CHANGE_KINDS.Full;
  }

  return packagePaths.every((pathName) => isBijouOnlyJsonChange(baseRef, headRef, pathName, { cwd, env }))
    ? PACKAGE_CHANGE_KINDS.BijouOnly
    : PACKAGE_CHANGE_KINDS.Full;
}

function isBijouOnlyJsonChange(baseRef, headRef, pathName, gitOptions) {
  const baseJson = readJsonAtRef(baseRef, pathName, gitOptions);
  const headJson = readJsonAtRef(headRef, pathName, gitOptions);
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

function readJsonAtRef(refName, pathName, gitOptions) {
  const result = spawnSync('git', ['show', `${refName}:${pathName}`], {
    ...gitOptions,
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

export function isPackagePath(pathName) {
  return pathName === PACKAGE_JSON_PATH || pathName === PACKAGE_LOCK_PATH;
}

function isBijouLockPackagePath(pathName) {
  return pathName.startsWith(LOCK_PACKAGE_ROOT) && isBijouPackageName(pathName.slice(LOCK_PACKAGE_ROOT.length));
}

function isBijouPackageName(packageName) {
  return BIJOU_PACKAGE.test(packageName);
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
