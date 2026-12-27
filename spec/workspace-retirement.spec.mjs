import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, symlinkSync, readFileSync, writeFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

test('missing input refuses without starting a workspace or creating state', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'jim-usage-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [resolve('dist/main.js')], { cwd, encoding: 'utf8', timeout: 3000 });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).code, 'jim-usage');
  assert.deepEqual(readdirSync(cwd), []);
});

test('the production module graph contains only startup, file modes, wire and event delivery', async () => {
  const result = await build({ entryPoints: ['src/main.ts'], bundle: true, packages: 'external',
    write: false, metafile: true, platform: 'node', format: 'esm' });
  assert.deepEqual(Object.keys(result.metafile.inputs).sort(), [
    'src/adapters/jedit-package-identity.ts', 'src/adapters/jedit-startup-cli.ts',
    'src/adapters/jim-file-mode.ts', 'src/adapters/jim-host-process.ts', 'src/adapters/jim-terminal.ts', 'src/adapters/jim-wire.ts',
    'src/app/jedit-startup-cli.ts', 'src/main.ts',
  ]);
});

test('retired workspace sources, generated editor and browser mounts are absent', () => {
  for (const file of ['src/app/workspace','src/main-workspace.ts','src/web','src/generated/jedit',
    'src/adapters/echo-text-contract-host-process.ts','scripts/build-web.mjs','web-demo/vendor/echo', 'prototypes/history-provider/history_probe.rs',
    'prototypes/history-qualification/callers.rs']) {
    assert.equal(existsSync(file), false, file);
  }
});

test('start cannot execute an old dist tree and the browser build is retired', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  assert.equal(scripts.start, 'npm run jim --');
  assert.equal(scripts['build:web'], undefined);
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
