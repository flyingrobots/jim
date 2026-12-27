import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const manifest = JSON.parse(readFileSync('package.json', 'utf8'));
const required = ['tsx', 'esbuild', ...Object.keys(manifest.dependencies ?? {})];
const installed = name => existsSync(join('node_modules', name, 'package.json'));

if (!required.every(installed)) {
  const result = spawnSync(process.execPath, [
    process.env.npm_execpath, 'ci', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund',
  ], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}
