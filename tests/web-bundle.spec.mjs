import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
const script = new URL('../scripts/build-web.mjs', import.meta.url);

function build() {
  const out = join(mkdtempSync(join(tmpdir(), 'jim-web-build-')), 'jim.js');
  execFileSync(process.execPath, [script.pathname, '--outfile', out], { stdio: 'pipe' });
  return createHash('sha256').update(readFileSync(out)).digest('hex');
}

describe('browser bundle build', () => {
  it('pins esbuild to one exact version in package.json and the lockfile', () => {
    const declared = pkg.devDependencies?.esbuild;
    assert.match(declared ?? '', /^\d+\.\d+\.\d+$/, 'esbuild must be an exact devDependency');
    assert.equal(lock.packages['node_modules/esbuild']?.version, declared);
  });

  it('exposes the build as npm run build:web', () => {
    assert.equal(pkg.scripts['build:web'], 'node scripts/build-web.mjs');
  });

  it('rejects --outfile without a path', () => {
    assert.throws(() => execFileSync(process.execPath, [script.pathname, '--outfile'], { stdio: 'pipe' }));
  });

  it('produces byte-identical bundles on repeated builds', () => {
    assert.equal(build(), build());
  });
});

describe('browser bundle contents', () => {
  it('builds without running cargo and exports mountJimBrowser', () => {
    assert.ok(!/cargo/.test(pkg.scripts['build:web']));
    const out = join(mkdtempSync(join(tmpdir(), 'jim-web-exports-')), 'jim.js');
    execFileSync(process.execPath, [script.pathname, '--outfile', out], { stdio: 'pipe' });
    assert.match(readFileSync(out, 'utf8'), /export\s*\{[^}]*mountJimBrowser/);
  });
});
