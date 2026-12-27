import assert from 'node:assert/strict';
import test from 'node:test';
import { echoTextDocument, observedDocumentWindow, openedHarness } from './workspace-echo-test-utils.mjs';

test('PageDown cannot supersede a pending newline or leave the next insert on stale offsets', async () => {
  const lines = Array.from({ length: 60 }, (_, i) => `line ${i}`);
  const document = echoTextDocument(lines.join('\n'));
  const inserts = [];
  let reads = 0;
  const harness = await openedHarness({
    hostLines: lines,
    productionTextSession: {
      openBuffer: async () => ({ kind: 'opened', bufferId: 'buffer:notes' }),
      insertText: async request => {
        inserts.push(request);
        document.insert(request.startByte.value, request.insertText);
        return { kind: 'applied', result: { receiptId: `receipt:${inserts.length}` } };
      },
      observeWindow: async request => observedDocumentWindow(document, ++reads, {
        ...request,
        aperture: { ...request.aperture, cursorLine: 0, viewportLineCount: document.lines().length },
      }),
    },
  });

  await harness.key('i');
  const pending = await harness.key('enter');
  const editId = harness.model.textRequestId;
  const scroll = await harness.key('pagedown');
  await harness.runFirst(pending);
  assert.deepEqual(harness.model.editor.lines, ['', ...lines]);
  assert.equal(harness.model.textRequestId, editId);
  assert.deepEqual(scroll, []);
  assert.equal(harness.model.textAuthority.lastReceiptId, 'receipt:1');

  await harness.runFirst(await harness.key('Z', { shift: true }));
  assert.equal(inserts[1].startByte.value, 1);
  assert.equal(inserts[1].basisHeadId, 'head:test:edit:1');
  assert.deepEqual(document.lines(), ['', 'Zline 0', ...lines.slice(1)]);
  assert.deepEqual(harness.model.editor.lines, document.lines());
  assert.equal((await harness.key('pagedown')).length, 1);
});
