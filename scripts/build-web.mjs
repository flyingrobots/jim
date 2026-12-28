#!/usr/bin/env node
// Builds Jim's browser bundle from source for the demo page.
// Inputs are pinned: the source commit, package-lock.json (run `npm ci` first)
// and the exact esbuild devDependency. Prints the output's SHA-256.
import { build, version } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const at = args.indexOf('--outfile');
if (at >= 0 && !args[at + 1]) {
  console.error('--outfile needs a path');
  process.exit(2);
}
const outfile = resolve(at >= 0 ? args[at + 1] : resolve(root, 'dist/web/jim.js'));

const pinned = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).devDependencies.esbuild;
if (version !== pinned) {
  console.error(`esbuild ${version} is installed but package.json pins ${pinned}; run npm ci`);
  process.exit(1);
}

await build({
  absWorkingDir: root,
  entryPoints: ['src/web/mount-jim-browser.ts'],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  // web-tree-sitter requires these only under Node, never in a browser.
  external: ['fs', 'path'],
  outfile,
  logLevel: 'warning',
});

const sha = createHash('sha256').update(readFileSync(outfile)).digest('hex');
console.log(`${sha}  ${outfile}`);
