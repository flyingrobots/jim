import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, symlinkSync, readFileSync, writeFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

test('no filename reaches workspace profile validation before creating state', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'jim-workspace-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [resolve('dist/main.js')], {
    cwd, encoding: 'utf8', timeout: 5000,
    env: { ...process.env, JEDIT_TEXT_RUNTIME: 'unsupported' },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unsupported text runtime profile "unsupported"/u);
  assert.deepEqual(readdirSync(cwd), []);
});

test('identity flags load neither editor until startup selects a mode', async () => {
  const result = await build({ entryPoints: ['src/main.ts'], bundle: true, packages: 'external',
    write: false, metafile: true, platform: 'node', format: 'esm' });
  const startup = result.metafile.inputs['src/main.ts'];
  assert.deepEqual(startup.imports.filter(item => item.kind === 'dynamic-import')
    .map(item => item.path).sort(), ['src/adapters/jim-terminal.ts', 'src/main-workspace.ts']);
});

test('start uses the same source launcher and the browser build is available', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(scripts.start, 'npm run jim --');
  assert.equal(scripts['build:web'], 'node scripts/build-web.mjs');
});

test('site publishing removes stale browser assets before deployment', t => {
  const root = mkdtempSync(join(tmpdir(), 'jim-site-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'dist/site'), { recursive: true });
  writeFileSync(join(root, 'dist/site/editor.js'), 'throw Error()');
  const script = join(root, 'scripts/build-site.mjs');
  copyFileSync('scripts/build-site.mjs', script);
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 3000 });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readdirSync(join(root, 'dist/site')).sort(), ['.nojekyll', 'index.html']);
  assert.doesNotMatch(readFileSync(join(root, 'dist/site/index.html'), 'utf8'), /<script|<iframe/iu);
});

test('site cleanup never follows a linked dist into unrelated files', t => {
  const root = mkdtempSync(join(tmpdir(), 'jim-linked-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'external/site'), { recursive: true });
  writeFileSync(join(root, 'external/site/keep'), 'unchanged');
  symlinkSync(join(root, 'external'), join(root, 'dist'), 'dir');
  const script = join(root, 'scripts/build-site.mjs');
  copyFileSync('scripts/build-site.mjs', script);
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 3000 });
  assert.equal(result.status, 1);
  assert.equal(readFileSync(join(root, 'external/site/keep'), 'utf8'), 'unchanged');
});
