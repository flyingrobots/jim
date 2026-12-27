import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { importDist } from './dist-helpers.mjs';

const cli = resolve('scripts/jedit-command-catalog-witness.mts');
const run = (cwd, args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', timeout: 10_000 });
const api = () => importDist('adapters', 'jim-command-catalog.js');

test('the witness emits one stable JSON inventory without opening a buffer', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'jim-catalog-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const result = run(cwd, ['--json']);
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const value = JSON.parse(result.stdout);
  assert.equal(result.stdout, JSON.stringify(value) + '\n');
  assert.equal(run(cwd, ['--json']).stdout, result.stdout);
  const { JimCommandCatalog, jimCommandCatalog } = await api();
  assert.deepEqual(JimCommandCatalog.parse(value), jimCommandCatalog());
  assert.equal(value.schemaVersion, 'jim.commands/v1');
  assert.deepEqual(value.commands.map(d => d.id), [
    'erase', 'help', 'move-right', 'open', 'quit', 'record-erase', 'record-repeat', 'record-toggle', 'repeat', 'replay', 'toggle-case', 'version',
  ]);
  for (const command of value.commands) {
    assert.deepEqual(Object.keys(command).sort(), [
      'basisPolicy', 'effectClass', 'id', 'keyForms', 'modeScope', 'names',
      'previewPolicy', 'proofSurface', 'registerEffects', 'replayPolicy',
    ]);
    assert.equal(command.previewPolicy, 'none');
  }
  for (const args of [[], ['--text'], ['--json', 'file']]) {
    const invalid = run(cwd, args);
    assert.equal(invalid.status, 2);
    assert.equal(invalid.stdout, '');
    assert.match(invalid.stderr, /--json/u);
  }
  assert.deepEqual(readdirSync(cwd), []);
});

test('release schemas refuse incomplete, duplicate, contradictory and unknown metadata', async () => {
  const { JimCommandCatalog, JimCommandDescriptor, jimCommandCatalog } = await api();
  const catalog = jimCommandCatalog();
  const [erase, ...others] = catalog.commands;
  assert.equal(JimCommandDescriptor.safeParse(erase).success, true);
  for (const change of [
    { id: 'erase-again' }, { modeScope: 'startup' }, { previewPolicy: 'auto' }, { replayPolicy: 'none' },
    { keyForms: [] }, { names: [] }, { basisPolicy: 'none' }, { proofSurface: '' }, { effectClass: 'print' },
    { registerEffects: 'unchanged' }, { dispatch: 'delete' }, { keyForms: [{ ...erase.keyForms[0], key: '~' }] },
    { keyForms: [{ ...erase.keyForms[0], modifiers: 1 }] }, { keyForms: [{ ...erase.keyForms[0], composing: true }] },
  ]) {
    const bad = { ...erase, ...change };
    assert.equal(JimCommandDescriptor.safeParse(bad).success, false, JSON.stringify(change));
    assert.equal(JimCommandCatalog.safeParse({ ...catalog, commands: [bad, ...others] }).success, false);
  }
  for (const change of [
    { commands: [] }, { commands: others }, { commands: [erase, erase, ...others.slice(1)] },
    { commands: [...others, erase] }, { schemaVersion: 'future' }, { extra: true },
  ]) assert.equal(JimCommandCatalog.safeParse({ ...catalog, ...change }).success, false);
});

test('all advertised launch aliases and the terminal exit reach their production adapters', async () => {
  const { jimCommandCatalog } = await api();
  const { jeditStartupCliAction } = await importDist('adapters', 'jedit-startup-cli.js');
  const { normalizeKey } = await importDist('adapters', 'jim-terminal.js');
  const byId = Object.fromEntries(jimCommandCatalog().commands.map(d => [d.id, d]));
  const options = [];
  for (const id of ['help', 'version']) {
    for (const name of byId[id].names) {
      options.push(name);
      const response = jeditStartupCliAction([name]);
      assert.equal(response.kind, 'print');
      assert.equal(response.text.includes('Usage:'), id === 'help');
    }
  }
  const help = jeditStartupCliAction(['--help']).text;
  const flags = help.split('Options:')[1].match(/--?[a-zA-Z]+/gu);
  assert.deepEqual(options.sort(), flags.sort());
  assert.deepEqual(byId.open.names, ['FILE']);
  assert.equal(jeditStartupCliAction(['FILE']), null);
  assert.deepEqual(byId.quit.names, ['Ctrl-C']);
  assert.equal(normalizeKey(Buffer.from([3])), null);
  for (const [id, byte] of [['record-erase', 4], ['record-repeat', 18], ['record-toggle', 20], ['replay', 64]]) {
    assert.deepEqual(byId[id].keyForms, [normalizeKey(Buffer.from([byte]))]);
  }
  assert.deepEqual(byId.repeat.keyForms, [normalizeKey(Buffer.from('.'))]);
  assert.deepEqual(byId.erase.keyForms, [normalizeKey(Buffer.from('x'))]);
  assert.deepEqual(byId['toggle-case'].keyForms, [normalizeKey(Buffer.from('~')),
    { key: String.fromCharCode(96), modifiers: 1, composing: false }]);
});

test('lookup data cannot mutate the next catalog or shadow another spelling', async () => {
  const { jimCommandCatalog } = await api();
  const catalog = jimCommandCatalog();
  const names = catalog.commands.flatMap(d => d.names);
  const keys = catalog.commands.flatMap(d => d.keyForms.map(form => JSON.stringify(form)));
  assert.equal(new Set(names).size, names.length);
  assert.equal(new Set(keys).size, keys.length);
  const startup = catalog.commands.filter(d => d.modeScope === 'startup');
  assert.deepEqual(startup.map(d => [d.id, d.effectClass, d.proofSurface]), [
    ['help', 'print', 'startup-output'], ['open', 'open', 'opening-projection'], ['version', 'print', 'startup-output'],
  ]);
  const copy = jimCommandCatalog();
  copy.commands[0].keyForms[0].key = '~';
  copy.commands[0].names.pop();
  assert.deepEqual(jimCommandCatalog(), catalog);
});
