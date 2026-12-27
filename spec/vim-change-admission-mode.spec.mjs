import assert from 'node:assert/strict';
import test from 'node:test';
import { productionTextObstruction } from './workspace-echo-app-harness.mjs';
import {
  applyWorkspaceMessage,
  echoTextDocument,
  observedDocumentWindow,
  openedHarness,
} from './workspace-echo-test-utils.mjs';

function session(document, replaceRange) {
  let observed = 0;
  return {
    openBuffer: async (request) => {
      document.replace(request.initialText);
      return { kind: 'opened', bufferId: 'buffer:notes' };
    },
    insertText: async () => productionTextObstruction('insert unused'),
    replaceRange,
    deleteRange: async () => productionTextObstruction('delete unused'),
    multiRangeEdit: async () => productionTextObstruction('multi-range unsupported'),
    checkpointBuffer: async () => ({ kind: 'checkpointed', result: { checkpointId: 'checkpoint:save' } }),
    observeWindow: async (request) => {
      observed += 1;
      return observedDocumentWindow(document, observed, request);
    },
    exportSnapshot: async () => ({
      kind: 'exported',
      text: document.lines().join('\n'),
      readingId: 'reading:export',
      basisHeadId: 'head:export',
    }),
  };
}

async function changeLine(harness) {
  await harness.key('c');
  const commands = await harness.key('c');
  return Promise.all(commands.map((command) => command()));
}

test('a refused change leaves Normal mode and the admitted text', async () => {
  const document = echoTextDocument('hello');
  const harness = await openedHarness({
    hostLines: ['hello'],
    productionTextSession: session(document, async () => productionTextObstruction('change refused')),
  });
  const messages = await changeLine(harness);
  for (const message of messages) {
    await applyWorkspaceMessage(harness, message);
  }
  assert.equal(harness.model.editor.mode, 'normal');
  assert.deepEqual(harness.model.editor.lines, ['hello']);
});

test('an admitted change enters Insert mode', async () => {
  const document = echoTextDocument('hello');
  let receipts = 0;
  const harness = await openedHarness({
    hostLines: ['hello'],
    productionTextSession: session(document, async (request) => {
      receipts += 1;
      document.replace(document.lines().join('\n').slice(0, request.startByte)
        + request.replacementText
        + document.lines().join('\n').slice(request.endByte));
      return { kind: 'applied', result: { receiptId: `receipt:${receipts}` } };
    }),
  });
  const messages = await changeLine(harness);
  for (const message of messages) {
    await applyWorkspaceMessage(harness, message);
  }
  assert.equal(receipts, 1);
  assert.equal(harness.model.editor.mode, 'insert');
});
