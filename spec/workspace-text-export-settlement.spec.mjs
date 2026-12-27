import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { editorFilePort } from '../dist/adapters/editor-file.js';
import { editorFileFingerprintFromText } from '../dist/ports/editor-file-fingerprint.js';
import { saveWorkspace } from '../dist/app/workspace/workspace-save-key.js';
import {
  activateWorkspaceBufferRecord,
  clearActiveWorkspaceBuffer,
  syncActiveWorkspaceBufferRecord,
} from '../dist/app/workspace/workspace-buffer-registry.js';
import {
  pendingWorkspaceTextOpen,
  workspaceTextAuthorityWithPendingEdit,
  workspaceTextAuthorityWithReceipt,
} from '../dist/app/workspace/workspace-text-authority.js';
import { applyWorkspaceTextMessage, openedTextModel } from '../dist/app/workspace/workspace-text-runtime-state.js';

function open(filePath, requestId, head, disk, bufferId = 'buffer:a') {
  return openedTextModel({ textRequestId: requestId }, {
    filePath, bufferId, initialLines: [head], readOnly: false,
    importHeadId: disk, hostBasis: 'file', hostFingerprint: editorFileFingerprintFromText(disk),
    cache: { textBasis: { basisHeadId: head } },
  });
}

function save(model) {
  const productionTextSession = {
    exportSnapshot: async ({ basisHeadId }) => ({
      kind: 'exported', basisHeadId, text: basisHeadId, readingId: 'reading:' + basisHeadId,
    }),
  };
  const [next, [command]] = saveWorkspace(model, {
    deps: { productionTextSession, editorFile: editorFilePort }, nowMs: () => 1,
  });
  return [next, command];
}

async function outstandingWrite(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'jim-late-save-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const filePath = path.join(root, 'notes.txt');
  writeFileSync(filePath, 'a');
  const opened = open(filePath, 1, 'ab', 'a');
  const edited = workspaceTextAuthorityWithReceipt(workspaceTextAuthorityWithPendingEdit(opened.textAuthority, 1), 'receipt:ab', {
    causalTransition: { nextHeadId: 'ab', admittedTickId: 'tick:ab' },
  });
  const [saving, command] = save({ ...opened, textAuthority: edited });
  const result = await command();
  assert.equal(result.result.kind, 'exported');
  assert.equal(readFileSync(filePath, 'utf8'), 'ab');
  return { filePath, result, saving };
}

test('a save delivered after a newer read advances the file basis and permits another save', async t => {
  const { saving, result } = await outstandingWrite(t);
  const [settled, commands] = applyWorkspaceTextMessage({}, result, {
    ...saving, textRequestId: 3, quitAfterSaveRequestId: 2,
  });
  const [, again] = save(settled);
  const { result: saved } = await again();
  assert.equal(saved.kind, 'exported', saved.issue?.message);
  assert.equal(settled.editor.dirty, false);
  assert.equal(settled.textAuthority.materialization, 'materialized');
  assert.equal(settled.textAuthority.lastExportReadingId, 'reading:ab');
  assert.equal(commands.length, 0);
  assert.equal(settled.quitAfterSaveRequestId, undefined);
  assert.ok(!settled.quitConfirmOpen);
});

test('a delayed save updates disk evidence without clearing newer edits or pending work', async t => {
  const { saving, result } = await outstandingWrite(t);
  const edited = workspaceTextAuthorityWithReceipt(saving.textAuthority, 'receipt:abc', {
    causalTransition: { nextHeadId: 'abc', admittedTickId: 'tick:abc' },
  });
  const pending = workspaceTextAuthorityWithPendingEdit(edited, 5);
  const [settled] = applyWorkspaceTextMessage({}, result, {
    ...saving, textRequestId: 4, quitAfterSaveRequestId: 4, textAuthority: pending,
    editor: { ...saving.editor, lines: ['abc'], cursorCol: 3 },
  });
  assert.deepEqual(settled.textAuthority.hostFingerprint, editorFileFingerprintFromText('ab'));
  assert.equal(settled.textAuthority.durability.file.basisHeadId, 'ab');
  assert.equal(settled.textAuthority.pendingClientSeq, 5);
  assert.equal(settled.textAuthority.materialization, 'unmaterialized');
  assert.equal(settled.quitAfterSaveRequestId, 4);
  assert.equal(settled.editor.dirty, true);
  assert.deepEqual(settled.editor.lines, ['abc']);
  assert.equal(settled.editor.cursorCol, 3);
});

test('a delayed save cannot overwrite the file basis of a reopened buffer', async t => {
  const { filePath, result } = await outstandingWrite(t);
  const reopened = open(filePath, 4, 'abc', 'abc');
  const [settled] = applyWorkspaceTextMessage({}, result, reopened);
  assert.equal(settled, reopened);
});

test('delivery of an older write cannot rewind a later successful save', async t => {
  const { saving, result } = await outstandingWrite(t);
  const newer = { ...result, requestId: 3, result: {
    ...result.result, readingId: 'reading:abc', basisHeadId: 'abc', hostFingerprint: editorFileFingerprintFromText('abc'),
  } };
  const [current] = applyWorkspaceTextMessage({}, newer, { ...saving, textRequestId: 4 });
  const [settled] = applyWorkspaceTextMessage({}, result, current);
  assert.deepEqual(settled.textAuthority.hostFingerprint, editorFileFingerprintFromText('abc'));
  assert.equal(settled, current);
});

for (const stage of ['opening', 'active']) {
  test(`a delayed save settles the original buffer while another file is ${stage}`, async t => {
    const { saving, result } = await outstandingWrite(t);
    const parked = syncActiveWorkspaceBufferRecord({ ...saving, quitAfterSaveRequestId: 2 });
    const pathB = 'notes-b.txt';
    const other = syncActiveWorkspaceBufferRecord(open(pathB, 1, 'b', 'b', 'buffer:b'));
    const switched = stage === 'opening'
      ? {
        ...clearActiveWorkspaceBuffer(parked), textRequestId: 3,
        textAuthority: pendingWorkspaceTextOpen(undefined, pathB, 3, 10),
      }
      : activateWorkspaceBufferRecord(parked, other.buffers['buffer:b'], 10);
    const [settled, commands] = applyWorkspaceTextMessage({}, result, switched);
    assert.equal(settled.textAuthority, switched.textAuthority);
    assert.equal(settled.editor, switched.editor);
    assert.equal(commands.length, 0);
    const original = settled.buffers['buffer:a'];
    const resumed = activateWorkspaceBufferRecord(settled, original, 11);
    const [, again] = save(resumed);
    const { result: saved } = await again();
    assert.equal(saved.kind, 'exported', saved.issue?.message);
    assert.equal(original.materializationState, 'materialized');
    assert.equal(resumed.editor.dirty, false);
    assert.equal(resumed.textAuthority.lastExportReadingId, 'reading:ab');
    assert.equal(resumed.quitAfterSaveRequestId, undefined);
    assert.ok(!resumed.quitConfirmOpen);
  });
}
