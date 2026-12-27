import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { importDist } from './dist-helpers.mjs';

const { jimHost } = await importDist('adapters', 'jim-host-process.js');
const { keyRequest, openRequest } = await importDist('adapters', 'jim-wire.js');

// A changed decision package requires a fresh inventory review, including
// forms that an existing positive command witness could otherwise miss.
test('the catalog covers the reviewed production decision package', () => {
  const bytes = readFileSync('edict/jim/packages/decide.cbor');
  assert.equal(createHash('sha256').update(bytes).digest('hex'),
    '7cf357aa6467bfdf62b5679f72648f8147b4efdade1b78d176519a082b4ea61d');
});

test('every non-script edit spelling has its documented register and replay behavior through the real Jim session', async t => {
  const { jimCommandCatalog } = await importDist('adapters', 'jim-command-catalog.js');
  const edits = jimCommandCatalog().commands.filter(d => d.effectClass === 'edit' && d.proofSurface !== 'script-report');
  assert.deepEqual(edits.map(d => d.id), ['erase', 'repeat', 'toggle-case']);
  const cwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'jim-command-'));
  process.chdir(dir);
  t.after(() => {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  });
  const repeat = edits.find(d => d.id === 'repeat');
  assert.equal(repeat.replayPolicy, 'repeat-last-change');
  for (const d of edits) {
    assert.equal(d.modeScope, 'normal');
    assert.equal(d.basisPolicy, 'current-projection');
    assert.equal(d.registerEffects, 'displaced-byte');
    if (d === repeat) continue;
    assert.equal(d.replayPolicy, 'retain-change');
    for (const [index, form] of d.keyForms.entries()) {
      const host = jimHost(join(dir, d.id + index));
      try {
        const initial = await host.exchange(openRequest('abc'));
        const prior = await host.explainRange(initial, 0, 1);
        const applied = await host.exchange(keyRequest(initial, form), initial);
        assert.equal(applied.text, d.id === 'erase' ? 'bc' : 'Abc');
        assert.equal(applied.register, 'a');
        assert.notEqual(applied.basis, initial.basis);
        assert.equal(applied.evidence.edit.priorHead, prior.head);
        const again = await host.exchange(keyRequest(applied, repeat.keyForms[0]), applied);
        assert.equal(again.text, d.id === 'erase' ? 'c' : 'abc');
        assert.equal(again.register, d.id === 'erase' ? 'b' : 'A');
        assert.equal(again.evidence.repeat.receipt, applied.evidence.receipt);
        assert.notEqual(again.basis, applied.basis);
        assert.equal(again.evidence.edit.priorHead, applied.evidence.edit.head);
      } finally {
        await host.close();
      }
    }
  }
});

test('catalog recording forms settle two replayable policies including resolved repeat', async t => {
  const { jimCommandCatalog } = await importDist('adapters', 'jim-command-catalog.js');
  const commands = jimCommandCatalog().commands.filter(d => d.proofSurface === 'script-report');
  assert.deepEqual(commands.map(d => d.id), ['record-erase', 'record-repeat', 'record-toggle', 'replay']);
  const forms = Object.fromEntries(commands.map(d => [d.id, d.keyForms[0]]));
  const dir = mkdtempSync(join(tmpdir(), 'jim-macro-command-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [id, expected] of [['record-repeat', 'e'], ['record-toggle', 'Cde']]) {
    const host = jimHost(join(dir, id));
    try {
      const initial = await host.exchange(openRequest('abcde'));
      const first = await host.exchange(keyRequest(initial, forms['record-erase']), initial);
      const ready = await host.exchange(keyRequest(first, forms[id]), first);
      assert.deepEqual(ready.script.recorded, [first.evidence.receipt, ready.evidence.receipt]);
      const result = await host.exchange(keyRequest(ready, forms.replay), ready);
      assert.equal(result.script.applied, 2);
      assert.equal(result.text, expected);
    } finally {
      await host.close();
    }
  }
});

test('the catalog right step returns a motion receipt without an edit', async t => {
  const { jimCommandCatalog } = await importDist('adapters', 'jim-command-catalog.js');
  const motions = jimCommandCatalog().commands.filter(command => command.effectClass === 'motion');
  assert.deepEqual(motions.map(command => command.id), ['move-right']);
  const [step] = motions;
  assert.deepEqual(step.keyForms, [{ key: 'l', modifiers: 0, composing: false }]);
  assert.equal(step.proofSurface, 'motion-receipt');
  assert.equal(step.registerEffects, 'unchanged');
  assert.equal(step.replayPolicy, 'none');
  const dir = mkdtempSync(join(tmpdir(), 'jim-motion-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const host = jimHost(dir);
  try {
    const initial = await host.exchange(openRequest('ab'));
    const moved = await host.exchange(keyRequest(initial, step.keyForms[0]), initial);
    assert.equal(moved.text, initial.text);
    assert.equal(moved.cursor, 1);
    assert.equal(moved.evidence, null);
    assert.equal(moved.motion.order, 1);
  } finally {
    await host.close();
  }
});
