import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GENERATOR = path.join(ROOT, 'scripts/gen-i18n.mjs');
const SOURCE = 'translations.json';
const CATALOG = path.join('src', 'generated', 'i18n.ts');
const generate = (root, ...flags) => spawnSync(process.execPath, [GENERATOR, '--root', root, ...flags], { encoding: 'utf8' });

// #541: CI fails when the authored translations and the checked-in catalog differ.
test('the catalog parity check passes clean, fails an authored-only edit, and passes after regenerating', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'jedit-i18n-'));
  mkdirSync(path.join(root, 'src', 'generated'), { recursive: true });
  copyFileSync(path.join(ROOT, SOURCE), path.join(root, SOURCE));
  copyFileSync(path.join(ROOT, CATALOG), path.join(root, CATALOG));
  assert.equal(generate(root, '--check').status, 0, 'clean copy');

  const source = JSON.parse(readFileSync(path.join(root, SOURCE), 'utf8'));
  const messages = source.locales.en.messages;
  const key = Object.keys(messages).find((name) => typeof messages[name] === 'string')
    ?? Object.keys(messages)[0];
  const edit = (value) => (typeof value === 'string' ? `${value} (edited)` : Object.fromEntries(
    Object.entries(value).map(([name, child], index) => [name, index === 0 ? edit(child) : child])));
  messages[key] = edit(messages[key]);
  writeFileSync(path.join(root, SOURCE), `${JSON.stringify(source, null, 2)}\n`);
  const stale = generate(root, '--check');
  assert.equal(stale.status, 1, 'authored-only edit');
  assert.match(stale.stderr, /i18n\.ts is out of date/);
  assert.equal(readFileSync(path.join(root, CATALOG), 'utf8'), readFileSync(path.join(ROOT, CATALOG), 'utf8'), 'check writes nothing');

  assert.equal(generate(root).status, 0, 'regenerate');
  assert.equal(generate(root, '--check').status, 0, 'after regenerating');
});

test('the repository catalog matches its authored translations', () => {
  assert.equal(spawnSync(process.execPath, [GENERATOR, '--check'], { encoding: 'utf8' }).status, 0);
});
