#!/usr/bin/env node
// Deploy only a static retirement notice. A stale demo bundle must never
// travel with the site, even when dist already exists.
import { lstatSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';

const dist = new URL('../dist', import.meta.url);
if (lstatSync(dist, { throwIfNoEntry: false })?.isSymbolicLink()) {
  throw new TypeError('Expected a local dist directory');
}
const site = new URL('../dist/site/', import.meta.url);
rmSync(new URL('../dist/site', import.meta.url), { recursive: true, force: true });
mkdirSync(site, { recursive: true });
writeFileSync(new URL('.nojekyll', site), '');
writeFileSync(new URL('index.html', site), `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Jim · Terminal editor</title>
<style>
body { max-width: 36rem; margin: 12vh auto; padding: 1.5rem; color: #182235; background: #faf9f4; font: 1.125rem/1.6 system-ui; }
a { color: #15569d; }
</style>
<main>
<h1>Jim</h1>
<p>The browser editor has retired. Jim now runs in a terminal with a single file.</p>
<p><a href="https://github.com/flyingrobots/jim#readme">Read the setup and recovery instructions</a></p>
</main>
</html>
`);
