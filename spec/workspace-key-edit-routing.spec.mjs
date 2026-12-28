import assert from 'node:assert/strict';
import test from 'node:test';
import { importDist, fakeProductionTextSession, mockKeyBindingContext } from './workspace-helpers.mjs';
import { textWorkspaceModel } from './workspace-text-cutover-fixtures.mjs';

async function submittedEdit(keys, mode, method) {
  const { updateFromKey } = await importDist('app', 'workspace', 'key-bindings.js');
  const modes = await importDist('app', 'workspace', 'editor', 'mode.js');
  const authority = await importDist('app', 'workspace', 'workspace-text-authority.js');
  const profile = await importDist('app', 'text-runtime-profile.js');
  const calls = [];
  const session = fakeProductionTextSession();
  const productionTextSession = {
    ...session,
    [method]: async request => {
      calls.push(request);
      return session[method](request);
    },
  };
  const context = mockKeyBindingContext({ deps: { productionTextSession } });
  let model = textWorkspaceModel(modes, authority, profile, { mode: modes.EditorModes[mode] });
  for (const key of keys) {
    const [next, commands] = updateFromKey({ key, shift: key === 'U' }, model, context);
    for (const command of commands) await command();
    model = next;
  }
  assert.equal(calls.length, 1, method);
  return calls[0];
}

test('insert mode submits a literal backtick to Echo', async () => {
  const request = await submittedEdit('`', 'Insert', 'insertText');
  assert.equal(request.insertText, '`');
});

test('normal gUw replaces the word through Echo', async () => {
  const request = await submittedEdit('gUw', 'Normal', 'replaceRange');
  assert.equal(request.startByte.value, 0);
  assert.equal(request.endByte.value, 3);
  assert.equal(request.insertText, 'ABC');
});

test('normal dw still submits a deletion through Echo', async () => {
  const request = await submittedEdit('dw', 'Normal', 'deleteRange');
  assert.equal(request.startByte.value, 0);
  assert.equal(request.endByte.value, 3);
});

test('insert mode sends one astral scalar as one edit', async () => {
  const request = await submittedEdit(['🙂'], 'Insert', 'insertText');
  assert.equal(request.insertText, '🙂');
});

test('key conversion refuses isolated surrogate halves and named keys', async () => {
  const { keyToText } = await importDist('app', 'workspace', 'workspace-key.js');
  for (const key of ['\uD83D', '\uDE42', 'left']) assert.equal(keyToText({ key }), undefined);
});
