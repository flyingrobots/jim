import { normalizeRepoPath } from './test-shards.mjs';

// E5 (owner rulings 2026-12-07): faster, not lighter. The heavy jobs are the Rust, Edict and Echo
// jobs: the three `edict /` chains, `echo / no text intrinsic` and
// `echo / jedit-echo-host tests`. A change skips them only when every changed path is on this
// allowlist. Nothing else is light: an unrecognised path, an empty or unreadable diff, a package
// change, and every file of the filter and the gate that reads it (`.github/`, `scripts/ci/`, the
// specs that wire them) run the heavy jobs. Add a pattern here only for a path no heavy job reads.
const WEB_REASON = 'web-only';
const DOCS_REASON = 'docs-only';
const SITE_REASON = 'site-only';
const HEAVY_UNKNOWN_REASON = 'heavy: not on the light allowlist';
const HEAVY_AMBIGUOUS_REASON = 'heavy: ambiguous path';
const PATH_SEPARATOR = '/';
const AMBIGUOUS_SEGMENTS = Object.freeze(['', '.', '..']);

const LIGHT_PATH_RULES = Object.freeze([
  { reason: WEB_REASON, pattern: /^src\/web\// },
  { reason: WEB_REASON, pattern: /^src\/adapters\/web\// },
  { reason: WEB_REASON, pattern: /^tests\/web-[^/]+\.spec\.mjs$/ },
  { reason: DOCS_REASON, pattern: /^docs\// },
  { reason: DOCS_REASON, pattern: /^(?:README|ARCHITECTURE)\.md$/ },
  { reason: SITE_REASON, pattern: /^site\// },
]);

/**
 * Decides whether a change must run the heavy jobs. `heavy` is false only when `paths` is not
 * empty and every path is on the allowlist; each path's own verdict and reason are returned.
 */
export function classifyHeaviness(paths) {
  const reasons = paths.map(classifyPath);
  return {
    heavy: reasons.length === 0 || reasons.some((entry) => !entry.light),
    reasons,
  };
}

function classifyPath(rawPath) {
  const pathName = normalizeRepoPath(rawPath);
  if (pathName.split(PATH_SEPARATOR).some((segment) => AMBIGUOUS_SEGMENTS.includes(segment))) {
    return { path: pathName, light: false, reason: HEAVY_AMBIGUOUS_REASON };
  }
  const rule = LIGHT_PATH_RULES.find(({ pattern }) => pattern.test(pathName));
  return rule === undefined
    ? { path: pathName, light: false, reason: HEAVY_UNKNOWN_REASON }
    : { path: pathName, light: true, reason: rule.reason };
}
