import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebEchoHost } from '../tests/support/web-echo-host.ts';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-echo-test-utils.mjs';

test('dG on an initial production reading deletes the suffix beyond the default aperture', async () => {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const edits = [];
  const host = createWebEchoHost((_, text) => edits.push(text.length));
  const productionTextSession = createWorkspaceProductionTextSession(host);
  const text = 'a'.repeat(1048576) + 'TAIL';
  const app = await openedHarness({ hostLines: [text], productionTextSession });
  await app.runAll(await app.key('d'));
  await app.runAll(await app.key('G', { shift: true }));
  assert.deepEqual(edits, [0]);
});

test('a host returning only a prefix cannot install a planning snapshot', async () => {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const host = createWebEchoHost();
  const productionTextSession = createWorkspaceProductionTextSession({
    ...host,
    observeWindow: request => host.observeWindow({ ...request, endByte: 2 }),
  });
  const app = await openedHarness({ hostLines: ['abcdef'], productionTextSession });
  assert.equal(app.model.textAuthority.kind, 'obstructed');
  assert.equal(app.model.editor, undefined);
});

test('G renders the last row of a complete snapshot after a bounded prefix arrives', async () => {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const productionTextSession = createWorkspaceProductionTextSession(createWebEchoHost());
  const hostLines = Array.from({ length: 1100 }, (_, i) => String(i).padStart(4, '0').padEnd(1023, '.'));
  const app = await openedHarness({ hostLines, productionTextSession });
  await app.runAll(await app.key('G', { shift: true }));
  const { editor, textAuthority } = app.model;
  assert.equal(editor.cursorRow, 1099);
  assert.equal(textAuthority.cache.coverage, 'window');
  assert.equal(textAuthority.cache.startLine, 0);
  const rendered = app.renderText();
  assert.ok(rendered.includes(String(editor.scrollRow) + '...'));
  assert.match(rendered, /1099\.\.\./);
  assert.doesNotMatch(rendered, /0000\.\.\./);
  await app.runAll(await app.key('x'));
  assert.equal(app.model.editor.lines.at(-1), hostLines.at(-1).slice(1));
  assert.match(app.renderText(), /\b099\.\.\./);
});

test('a bounded window takes precedence over retained lines from another head or buffer', async () => {
  const { readingCache } = await importDist('app', 'workspace', 'workspace-text-observed-reading.js');
  const { sourceWindowForWorkspaceModel } = await importDist('app', 'workspace', 'workspace-source-projection.js');
  const { textWindowReading, testTextBasis } = await import('./workspace-text-cutover-fixtures.mjs');
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const productionTextSession = createWorkspaceProductionTextSession(createWebEchoHost());
  const { model } = await openedHarness({ hostLines: ['abc', 'def'], productionTextSession });
  const window = textWindowReading({ lines: ['abc'], totalLineCount: 2 });
  const cache = readingCache('notes', window);
  const textAuthority = { ...model.textAuthority, bufferId: cache.bufferId, cache };
  for (const [bufferId, basisHeadId] of [['notes', 'other'], ['other', window.textBasis.basisHeadId]]) {
    const textBasis = { ...testTextBasis('abc\ndef'), basisHeadId };
    const { lines } = readingCache(bufferId, textWindowReading({ lines: ['abc', 'def'], textBasis }));
    const editor = { ...model.editor, lines };
    assert.equal(sourceWindowForWorkspaceModel({ ...model, textAuthority, editor }).lines[0].text, 'abc');
  }
});
