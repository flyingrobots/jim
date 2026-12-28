import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { REPO_ROOT } from './dist-helpers.mjs';
import { createEchoTextContractHostProcess } from '../dist/adapters/echo-text-contract-host-process.js';
import { createWorkspaceProductionTextSession } from '../dist/adapters/workspace-production-text-session.js';
import { createWorkspaceProductionTextDependencies } from '../dist/adapters/workspace-production-text-dependencies.js';
import { saveWorkspace } from '../dist/app/workspace/workspace-save-key.js';
import { editorFilePort } from '../dist/adapters/editor-file.js';
import { createWorkspaceTextExportCmd } from '../dist/app/workspace/workspace-text-commands.js';
import { editorFileFingerprintFromText } from '../dist/ports/editor-file-fingerprint.js';

async function workspace(t, text) {
  const root = mkdtempSync(path.join(tmpdir(), 'jim-export-'));
  const filePath = path.join(root, 'unicode.txt');
  writeFileSync(filePath, text);
  const host = createEchoTextContractHostProcess({ cwd: REPO_ROOT, walDirectory: root });
  const deps = await createWorkspaceProductionTextDependencies(() => host);
  t.after(async () => {
    await deps.closeProductionText();
    rmSync(root, { recursive: true, force: true });
  });
  const { productionTextSession } = deps;
  const hostFingerprint = editorFileFingerprintFromText(text);
  const opened = await productionTextSession.openBuffer({
    bufferKey: filePath, projectionPath: filePath, initialText: text, atMs: 1,
    hostBasis: { kind: 'file', fingerprint: hostFingerprint },
  });
  assert.equal(opened.kind, 'opened', JSON.stringify(opened));
  const request = {
    ...opened.textBasis, bufferId: opened.bufferId, filePath, productionTextSession,
    hostBasis: 'file', hostFingerprint, editorFile: editorFilePort, requestId: 1, atMs: 2,
  };
  const insert = async insertText => {
    const result = await productionTextSession.insertText({
      bufferId: opened.bufferId, basisHeadId: opened.textBasis.basisHeadId,
      startByte: opened.textBasis.byteRange.startByte, insertText, atMs: 3,
    });
    assert.equal(result.kind, 'applied', JSON.stringify(result));
    return result.result.textBasis;
  };
  return { host, request, insert, deps };
}

test('production export writes the complete admitted UTF-8 bytes without advancing Echo', async t => {
  const text = 'β漢🙂é\n'.repeat(180) + 'fin';
  const { host, request, insert, deps } = await workspace(t, text);
  const prefix = 'écho\r\n漢\r';
  const basis = await insert(prefix);
  // Reading identity includes the serialized metadata allowance in the query.
  const endByte = basis.byteRange.endByte.value;
  const read = () => host.observeWindow({
    bufferId: request.bufferId, basisHeadId: basis.basisHeadId,
    startByte: 0, endByte, maxBytes: endByte * 32,
  });
  const before = await read();
  assert.equal(before.kind, 'observed', before.message);
  assert.equal(before.text, prefix + text);
  const receipts = deps.receiptLog.entries();
  assert.deepEqual(receipts.map(entry => entry.kind), ['applied', 'applied']);
  const { result } = await createWorkspaceTextExportCmd({ ...request, ...basis })();
  assert.equal(result.kind, 'exported', result.issue?.message);
  assert.equal(result.bufferId, request.bufferId);
  assert.equal(result.basisHeadId, basis.basisHeadId);
  assert.equal(result.readingId, before.readingId);
  assert.deepEqual(readFileSync(request.filePath), Buffer.from(prefix + text));
  assert.deepEqual(result.hostFingerprint, editorFileFingerprintFromText(prefix + text));
  const after = await read();
  assert.equal(after.basisHeadId, before.basisHeadId);
  assert.equal(after.resolvedWorldlineTick, before.resolvedWorldlineTick);
  assert.equal(after.commitHash, before.commitHash);
  assert.deepEqual(deps.receiptLog.entries(), receipts);
});

test('a queued export reads the earlier admitted head after another edit', async t => {
  const { request, insert } = await workspace(t, 'ancienne');
  const filePath = request.filePath + '.out';
  const exportEarlier = createWorkspaceTextExportCmd({ ...request, filePath, hostBasis: 'missing' });
  await insert('nouvelle ');
  const { result } = await exportEarlier();
  assert.equal(result.kind, 'exported');
  assert.equal(result.basisHeadId, request.basisHeadId);
  assert.deepEqual(readFileSync(filePath), Buffer.from('ancienne'));
});

test('an unheld basis cannot create a file or report a successful export', async t => {
  const { request } = await workspace(t, 'ancienne');
  const filePath = request.filePath + '.out';
  const { result } = await createWorkspaceTextExportCmd({
    ...request, filePath, hostBasis: 'missing', basisHeadId: 'ab'.repeat(32),
  })();
  assert.equal(result.kind, 'obstructed');
  assert.equal(existsSync(filePath), false);
});

test('read-only projections never dispatch a save', () => {
  const textAuthority = { kind: 'opened', readOnly: true, cache: { textBasis: {} } };
  const model = { editor: { readOnly: true }, textAuthority, textRequestId: 1 };
  const [, commands] = saveWorkspace(model, { deps: {}, nowMs: () => 1 });
  assert.equal(commands.length, 0);
});

test('an empty native document has an exact zero-byte snapshot', async t => {
  const { request } = await workspace(t, '');
  const snapshot = await request.productionTextSession.exportSnapshot(request);
  assert.equal(snapshot.kind, 'exported', snapshot.obstruction?.issue.message);
  assert.equal(snapshot.text, '');
  assert.equal(snapshot.bufferId, request.bufferId);
  assert.deepEqual(snapshot.byteRange, request.byteRange);
});

test('hosts without export capability refuse without falling back to a viewport', async t => {
  const { request } = await workspace(t, 'sample');
  const session = createWorkspaceProductionTextSession({ observeWindow: () => assert.fail('unexpected read') });
  const result = await session.exportSnapshot(request);
  assert.equal(result.kind, 'obstructed');
  assert.equal(result.obstruction.code, 'text-buffer-export-obstructed');
});

test('a partial viewport cannot overwrite a complete document', async t => {
  const { request } = await workspace(t, 'short prefix and unseen suffix');
  const byteRange = { ...request.byteRange, endByte: { kind: 'utf8-byte-offset', value: 5 } };
  const { result } = await createWorkspaceTextExportCmd({ ...request, byteRange })();
  assert.equal(result.kind, 'obstructed');
  assert.equal(readFileSync(request.filePath, 'utf8'), 'short prefix and unseen suffix');
});

test('the session refuses inconsistent export evidence before any filesystem write', async t => {
  const { host, request } = await workspace(t, 'écho');
  const filePath = request.filePath + '.out';
  for (const mismatch of [
    { bufferId: 'other' }, { basisHeadId: 'other' }, { readingId: '' }, { text: 'echo' },
    { startByte: 1 }, { endByte: 4 }, { byteLength: 6 }, { provenance: { kind: 'host-local', echoIssued: false } },
  ]) {
    const productionTextSession = createWorkspaceProductionTextSession({
      async observeSnapshot(query) {
        const observation = await host.observeWindow(query);
        assert.equal(observation.kind, 'observed');
        return { ...observation, ...mismatch };
      },
    });
    const { result } = await createWorkspaceTextExportCmd({
      ...request, productionTextSession, filePath, hostBasis: 'missing',
    })();
    assert.equal(result.kind, 'obstructed', JSON.stringify(mismatch));
    assert.match(result.issue.message, /complete snapshot/);
    assert.equal(existsSync(filePath), false);
  }
});

for (const [name, bytes] of [
  ['invalid UTF-8', Buffer.from([0x63, 0x61, 0x66, 0xe9])],
  ['CRLF', Buffer.from('line\r\nnext')],
  ['lone CR', Buffer.from('line\rnext')],
  ['binary', Buffer.from([65, 0, 66])],
  ['UTF-8 with LF', Buffer.from('café\nnext')],
]) {
  test(`native loader and workspace save preserve ${name} bytes`, async t => {
    const { openWorkspaceText } = await import('../dist/app/workspace/workspace-text-commands.js');
    const { openedTextModel } = await import('../dist/app/workspace/workspace-text-runtime-state.js');
    const { request } = await workspace(t, 'control');
    const filePath = request.filePath + '.input';
    writeFileSync(filePath, bytes);
    const opened = await openWorkspaceText({ ...request, filePath });
    assert.equal(opened.kind, 'opened', opened.issue?.message);
    const model = openedTextModel({ textRequestId: 1 }, opened);
    const [, commands] = saveWorkspace(model, { deps: request, nowMs: () => 4 });
    for (const command of commands) assert.equal((await command()).result.kind, 'exported');
    assert.deepEqual(readFileSync(filePath), bytes);
    assert.equal(commands.length, name === 'UTF-8 with LF' ? 1 : 0);
    if (opened.readOnly) {
      const direct = await createWorkspaceTextExportCmd({
        ...request, filePath, bufferId: opened.bufferId, ...opened.cache.textBasis,
        hostFingerprint: opened.hostFingerprint,
      })();
      assert.equal(direct.result.kind, 'obstructed');
      assert.match(direct.result.issue.message, /read-only/);
      assert.deepEqual(readFileSync(filePath), bytes);
    }
  });
}

async function openForSave(request, maxBytes) {
  const { openWorkspaceText, createWorkspaceTextReadCmd } = await import('../dist/app/workspace/workspace-text-commands.js');
  const { openedTextModel, applyWorkspaceTextMessage } = await import('../dist/app/workspace/workspace-text-runtime-state.js');
  const aperture = { cursorLine: 0, viewportLineCount: 1, beforeLines: 0, afterLines: 0, maxBytes };
  const opened = await openWorkspaceText({ ...request, aperture });
  assert.equal(opened.kind, 'opened', opened.issue?.message);
  const model = openedTextModel({ textRequestId: request.requestId }, opened);
  const read = createWorkspaceTextReadCmd({ ...request, ...opened.cache.textBasis, aperture });
  const [windowed] = applyWorkspaceTextMessage(request, await read(), model);
  assert.deepEqual(windowed.editor.lines, opened.initialLines);
  return windowed;
}

test('save from a bounded native reading exports the complete selected head', async t => {
  const text = 'abcdef' + 'é漢🙂'.repeat(50);
  const { request, insert } = await workspace(t, text);
  const admitted = await insert('x');
  const model = await openForSave(request, 4);
  assert.deepEqual(model.editor.lines, ['x' + text]);
  assert.equal(model.textAuthority.cache.projection.text, 'xabc');
  const [, [save]] = saveWorkspace(model, { deps: request, nowMs: () => 5 });
  const { result } = await save();
  assert.equal(result.kind, 'exported', result.issue?.message);
  assert.equal(result.basisHeadId, admitted.basisHeadId);
  assert.deepEqual(readFileSync(request.filePath), Buffer.from('x' + text));
});

for (const [name, prefix] of [['carriage returns', 'x\r\ny\r'], ['NUL', 'x\0y']]) {
  test(`a matching prior export permits another save after admitted ${name}`, t => repeatExport(t, prefix));
}

async function repeatExport(t, prefix) {
  const { workspaceTextAuthorityWithExport } = await import('../dist/app/workspace/workspace-text-authority.js');
  const { request, insert } = await workspace(t, 'abc');
  const basis = await insert(prefix);
  const context = { deps: request, nowMs: () => 5 };
  const model = await openForSave(request, 1);
  const [, [save]] = saveWorkspace(model, context);
  const { result } = await save();
  assert.equal(result.kind, 'exported', result.issue?.message);
  assert.equal(readFileSync(request.filePath, 'utf8'), prefix + 'abc');
  const next = await request.productionTextSession.insertText({
    bufferId: request.bufferId, basisHeadId: basis.basisHeadId, startByte: basis.byteRange.startByte,
    insertText: 'z', atMs: 6,
  });
  assert.equal(next.kind, 'applied');
  const authority = workspaceTextAuthorityWithExport(
    model.textAuthority, result.readingId, result.basisHeadId, result.hostFingerprint,
  );
  const textAuthority = { ...authority, cache: { ...authority.cache, textBasis: next.result.textBasis, projection: undefined } };
  const [, [again]] = saveWorkspace({ ...model, textAuthority }, context);
  const second = await again();
  assert.equal(second.result.kind, 'exported', second.result.issue?.message);
  assert.equal(readFileSync(request.filePath, 'utf8'), 'z' + prefix + 'abc');
  writeFileSync(request.filePath, 'external\r\n');
  assert.equal((await again()).result.kind, 'obstructed');
  assert.equal(readFileSync(request.filePath, 'utf8'), 'external\r\n');
}

test('save never exports the prior cache while a newer admitted head needs a retry', async t => {
  const { request, insert } = await workspace(t, 'original');
  const model = await openForSave(request, 4);
  const unobservedTextBasis = await insert('x');
  const textAuthority = { ...model.textAuthority, unobservedTextBasis };
  const [, commands] = saveWorkspace({ ...model, textAuthority }, { deps: request, nowMs: () => 7 });
  assert.equal(commands.length, 0);
  assert.equal(readFileSync(request.filePath, 'utf8'), 'original');
});
