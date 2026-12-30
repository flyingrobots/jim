import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '..');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

function npm(cwd, ...args) {
  return spawnSync('npm', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      npm_config_offline: 'true',
      npm_config_omit: 'dev',
      npm_config_audit: 'false',
      npm_config_loglevel: 'notice',
    },
  });
}

function checkout(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'jim launch '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'src'));
  cpSync(join(root, '.npmrc'), join(cwd, '.npmrc'));
  mkdirSync(join(cwd, 'scripts'));
  const preflight = 'scripts/ensure-jim-deps.mjs';
  cpSync(join(root, preflight), join(cwd, preflight));
  writeFileSync(join(cwd, 'src/main.ts'), 'const file: string = process.argv[2]; console.log("opened", file);');
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({
    name: 'jim-launch-fixture',
    type: 'module',
    scripts: {
      jim: manifest.scripts.jim,
      start: manifest.scripts.start,
      'echo:build': 'node -e "console.log(\'building Echo\')"',
    },
    dependencies: { zod: 'file:' + join(root, 'node_modules/zod') },
    devDependencies: {
      tsx: 'file:' + join(root, 'node_modules/tsx'),
      esbuild: 'file:' + join(root, 'node_modules/esbuild'),
    },
  }));
  const result = npm(cwd, 'install', '--package-lock-only');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(cwd, 'node_modules/tsx')), false);
  return cwd;
}

test('jim installs the local runner despite omitted dev dependencies and start reuses it', (t) => {
  const cwd = checkout(t);
  const cold = npm(cwd, 'run', 'jim', '--', 'two words.txt');
  assert.equal(cold.status, 0, cold.stderr);
  assert.match(cold.stdout, /opened two words\.txt/);
  assert.ok(existsSync(join(cwd, 'node_modules/zod')));
  const marker = join(cwd, 'node_modules', 'warm');
  writeFileSync(marker, 'installed');
  const warm = npm(cwd, 'run', 'start', '--', 'second file');
  assert.equal(warm.status, 0, warm.stderr);
  assert.match(warm.stdout, /opened second file/);
  assert.equal(existsSync(marker), true);
  rmSync(join(cwd, 'node_modules/esbuild'));
  const partial = npm(cwd, 'run', 'jim', '--', 'missing transformer');
  assert.equal(partial.status, 0, partial.stderr);
  assert.ok(existsSync(join(cwd, 'node_modules/esbuild/package.json')));
  rmSync(join(cwd, 'node_modules/zod'));
  const repaired = npm(cwd, 'run', 'jim', '--', 'third file');
  assert.equal(repaired.status, 0, repaired.stderr);
  assert.equal(existsSync(join(cwd, 'node_modules/zod')), true);
});

test('a missing lockfile stops launch before Echo is built', (t) => {
  const cwd = checkout(t);
  rmSync(join(cwd, 'package-lock.json'));
  const result = npm(cwd, 'run', 'jim', '--', 'notes');
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(result.stdout, /building Echo/);
  assert.match(result.stderr, /package-lock\.json/);
});
