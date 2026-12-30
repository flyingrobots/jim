import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-text-boundaries-fixtures.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

const EDIT_REQUEST_KINDS = Object.freeze(['insertText', 'replaceRange', 'deleteRange']);

function byteOffset(value) {
  return { kind: 'utf8-byte-offset', value };
}

function editRequestFacts(kind, request) {
  return {
    kind,
    startByte: request.startByte,
    ...(request.endByte === undefined ? {} : { endByte: request.endByte }),
    ...(request.insertText === undefined ? {} : { insertText: request.insertText }),
  };
}

/** Press keys in the opened workspace and record each edit request before Echo applies it. */
async function runLineKeys(text, keys) {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const hostTexts = [];
  const session = createWorkspaceProductionTextSession(createEchoWasmHost(echo, (_, result) => hostTexts.push(result)));
  const requests = [];
  const recording = Object.fromEntries(EDIT_REQUEST_KINDS.map((kind) => [kind, (request) => {
    requests.push(editRequestFacts(kind, request));
    return session[kind](request);
  }]));
  const harness = await openedHarness({
    hostLines: text.split('\n'),
    productionTextSession: { ...session, ...recording },
  });
  let queuedCommands = 0;
  for (const key of keys) {
    const commands = await harness.key(key, { shift: key !== key.toLowerCase() });
    queuedCommands += commands.length;
    await harness.runAll(commands);
  }
  return { editor: harness.model.editor, hostTexts, queuedCommands, requests };
}

for (const [keys, text, mode, row] of [
  ['dd', '', 'normal', 0],
  ['cc', '', 'insert', 0],
  ['Gcc', 'abc\n', 'insert', 1],
  ['Gcc', 'abc\r\n', 'insert', 1],
  ['jcc', 'abc\n\ndef', 'insert', 1],
  ['jcc', 'abc\r\n\r\ndef', 'insert', 1],
]) {
  test(`${keys} on the empty row of ${JSON.stringify(text)} sends no edit to Echo`, async () => {
    const { editor, hostTexts, queuedCommands, requests } = await runLineKeys(text, keys);
    assert.deepEqual(requests, []);
    assert.deepEqual(hostTexts, []);
    assert.equal(queuedCommands, 0);
    assert.equal(editor.lines.join('\n'), text);
    assert.equal(editor.mode, mode);
    assert.deepEqual([editor.cursorRow, editor.cursorCol], [row, 0]);
  });
}

for (const [keys, text, startByte, endByte, expected] of [
  ['jdd', 'é🙂\nabc\nz', 7, 11, 'é🙂\nz'],
  ['jdd', 'é🙂\r\nabc\r\nz', 8, 13, 'é🙂\r\nz'],
  ['dd', '\nnext', 0, 1, 'next'],
  ['dd', '\r\nnext', 0, 2, 'next'],
  ['Gdd', 'abc\n', 3, 4, 'abc'],
  ['Gdd', 'é🙂\r\n', 6, 8, 'é🙂'],
]) {
  test(`${keys} deletes bytes ${startByte} to ${endByte} of ${JSON.stringify(text)}, one separator included`, async () => {
    const { editor, hostTexts, requests } = await runLineKeys(text, keys);
    assert.deepEqual(requests, [{ kind: 'deleteRange', startByte: byteOffset(startByte), endByte: byteOffset(endByte) }]);
    assert.deepEqual(hostTexts, [expected]);
    assert.equal(editor.lines.join('\n'), expected);
    assert.equal(editor.mode, 'normal');
  });
}

for (const [keys, text, startByte, endByte, expected] of [
  ['jcc', 'é🙂\nabc\nz', 7, 10, 'é🙂\n\nz'],
  ['jcc', 'é🙂\r\nabc\r\nz', 8, 11, 'é🙂\r\n\r\nz'],
]) {
  test(`${keys} replaces bytes ${startByte} to ${endByte} of ${JSON.stringify(text)} and keeps the row separator`, async () => {
    const { editor, hostTexts, requests } = await runLineKeys(text, keys);
    assert.deepEqual(requests, [{
      kind: 'replaceRange',
      startByte: byteOffset(startByte),
      endByte: byteOffset(endByte),
      insertText: '',
    }]);
    assert.deepEqual(hostTexts, [expected]);
    assert.equal(editor.lines.join('\n'), expected);
    assert.equal(editor.mode, 'insert');
  });
}
