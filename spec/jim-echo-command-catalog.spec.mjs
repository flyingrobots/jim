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
    '485849b0d8e8cd2454aa9b67b974b53f3c1974a0ed39f5acb7ff298aed1dbd81');
});

test('every edit spelling has its documented register and replay behavior through the real Jim session', async t => {
  const { jimCommandCatalog } = await importDist('adapters', 'jim-command-catalog.js');
  const edits = jimCommandCatalog().commands.filter(d => d.effectClass === 'edit');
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
