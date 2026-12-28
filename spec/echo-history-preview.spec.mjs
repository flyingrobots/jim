import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { mockJeditTheme, surfaceText } from './workspace-helpers.mjs';
import { createEchoTextContractHostProcess } from '../dist/adapters/echo-text-contract-host-process.js';
import { createWorkspaceProductionTextDependencies } from '../dist/adapters/workspace-production-text-dependencies.js';
import { createWorkspaceProductionTextSession } from '../dist/adapters/workspace-production-text-session.js';
import { openedWorkspaceTextAuthority, WorkspaceTextIntentStatuses } from '../dist/app/workspace/workspace-text-authority.js';
import { defaultWorkspaceTextAperture } from '../dist/app/workspace/workspace-text-commands.js';
import { readingCache } from '../dist/app/workspace/workspace-text-observed-reading.js';
import { editorFromWorkspaceTextLines } from '../dist/app/workspace/workspace-text-reading-cache.js';
import { HistoryPreview } from '../dist/app/workspace/history-preview.js';
import { renderHistoryPreview } from '../dist/ui/history-preview.js';

const filePath = 'draft.txt';
const aperture = defaultWorkspaceTextAperture();

async function history(t) {
  const walDirectory = mkdtempSync(path.join(tmpdir(), 'jim-history-preview-'));
  const host = createEchoTextContractHostProcess({ walDirectory });
  const deps = await createWorkspaceProductionTextDependencies(() => host);
  t.after(async () => {
    await deps.closeProductionText();
    rmSync(walDirectory, { recursive: true, force: true });
  });
  const session = deps.productionTextSession;
  const opened = await session.openBuffer({ bufferKey: filePath, initialText: '', hostBasis: { kind: 'missing' }, atMs: 1 });
  assert.equal(opened.kind, 'opened');
  const { bufferId } = opened;
  async function insert(basis, insertText, atMs) {
    const result = await session.insertText({
      bufferId, basisHeadId: basis.basisHeadId, startByte: basis.byteRange.startByte, insertText, atMs,
    });
    assert.equal(result.kind, 'applied');
    return result.result;
  }
  const prior = await insert(opened.textBasis, 'earlier β', 2);
  const latest = await insert(prior.textBasis, 'current\n', 3);
  const observation = await session.observeWindow({ bufferId, ...latest.textBasis, aperture, atMs: 4 });
  assert.equal(observation.kind, 'observed');
  const cache = readingCache(bufferId, observation.observed.value);
  const authority = openedWorkspaceTextAuthority({
    filePath, bufferId, readOnly: false, dirty: true, cache, hostBasis: 'missing', hostAbsenceBasisHeadId: opened.textBasis.basisHeadId,
  });
  const editor = editorFromWorkspaceTextLines({ filePath, readOnly: false, dirty: true, lines: cache.lines });
  const live = {
    time: 5, activeBufferId: bufferId, textAuthority: authority, textRequestId: 2, focusPane: 'editor',
    editor: { ...editor, cursorRow: 1, cursorCol: 3, scrollRow: 1, scrollCol: 2 },
  };
  const head = latest.textBasis.basisHeadId;
  const inspect = () => host.history.read({ ...opened.history, bufferId, basisHeadId: head, direction: 'newest-first', limit: 8 });
  const page = await inspect();
  assert.equal(page.kind, 'history-page');
  const select = (edit) => {
    const row = page.rows.find(entry => entry.receiptId === edit.receiptId);
    assert.ok(row, 'the actual admitted edit must be in the retained history');
    return { bufferId, worldlineId: page.worldlineId, liveHeadId: head, receipt: row.receipt, textBasis: edit.textBasis };
  };
  return { session, host, live, target: select(prior), latest: select(latest), inspect, page, receipts: deps.receiptLog.entries };
}

function draw(view, width = 100) {
  return surfaceText(renderHistoryPreview(view, mockJeditTheme(), width, 12)).split('\n');
}

test('selection immediately reads the exact historical basis and labels the editor separately from the live head', async t => {
  const { session, live, target } = await history(t);
  const requests = [];
  const preview = new HistoryPreview({
    observeWindow(request) {
      requests.push(request);
      return session.observeWindow(request);
    },
  });
  const pending = preview.select(live, target);
  assert.equal(requests.length, 1, 'selection alone must start one read');
  assert.deepEqual(requests[0], { bufferId: target.bufferId, ...target.textBasis, atMs: live.time, aperture });
  assert.equal(preview.view(live).kind, 'loading');
  await pending;
  const view = preview.view(live);
  assert.equal(view.kind, 'ready');
  assert.equal(view.receipt, target.receipt);
  assert.equal(view.editor.readOnly, true);
  assert.deepEqual(view.editor.lines, ['earlier β']);
  const lines = draw(view);
  assert.ok(lines[0].includes('Preview ' + target.textBasis.basisHeadId));
  assert.match(lines.slice(1, -1).join('\n'), /earlier β/);
  assert.doesNotMatch(lines.join('\n'), /current/);
  assert.ok(lines.at(-1).includes('Live ' + target.liveHeadId));
  const narrow = draw(view, 24);
  assert.match(narrow[0], /^Preview /);
  assert.match(narrow.at(-1), /^Live /);
});

for (const key of ['escape', 'tab']) {
  test(key + ' reveals the original dirty editor without changing history or reversal eligibility', async t => {
    const { session, live, target, page, inspect, receipts } = await history(t);
    assert.equal(live.textAuthority.dirty, true);
    const before = structuredClone(live);
    const admissions = receipts();
    const preview = new HistoryPreview(session);
    await preview.select(live, target);
    for (const input of [{ key: 'enter' }, { key: 'u' }, { key: 'r', ctrl: true }]) {
      assert.equal(preview.consume(input), true);
      assert.equal(preview.view(live).kind, 'ready');
    }
    assert.equal(preview.consume({ key }), true);
    assert.equal(preview.view(live), undefined);
    assert.equal(preview.consume({ key: 'u' }), false);
    assert.deepEqual(live, before);
    assert.deepEqual(await inspect(), page);
    assert.deepEqual(receipts(), admissions);
  });
}

function delayed(session) {
  const requests = [];
  const preview = new HistoryPreview({
    observeWindow(request) {
      const deferred = Promise.withResolvers();
      requests.push(() => deferred.resolve(session.observeWindow(request)));
      return deferred.promise;
    },
  });
  return { preview, requests };
}

test('selection clears previous text immediately and supersedes late results even on revisiting a revision', async t => {
  const { session, live, target, latest } = await history(t);
  const { preview, requests } = delayed(session);
  const first = preview.select(live, target);
  const second = preview.select(live, latest);
  requests[1]();
  await second;
  assert.equal(preview.view(live).kind, 'ready');
  assert.deepEqual(preview.view(live).editor.lines, ['current', 'earlier β']);
  const third = preview.select(live, target);
  requests[0]();
  await first;
  assert.equal(preview.view(live).kind, 'loading');
  assert.doesNotMatch(draw(preview.view(live)).join('\n'), /earlier|current/);
  requests[2]();
  await third;
  assert.deepEqual(preview.view(live).editor.lines, ['earlier β']);
});

test('late reads cannot survive cancellation or a focus, buffer, worldline or head change and return', async t => {
  const { session, live, target } = await history(t);
  const { textAuthority: authority } = live;
  const { cache } = authority;
  for (const [name, change] of [
    ['exit', preview => preview.consume({ key: 'escape' })],
    ['focus', preview => preview.synchronize({ ...live, focusPane: 'files' })],
    ['buffer', preview => preview.synchronize({ ...live, activeBufferId: 'another' })],
    ['request', preview => preview.synchronize({ ...live, textRequestId: 3 })],
    ['pending edit', preview => preview.synchronize({ ...live, textAuthority: { ...authority, pendingClientSeq: 3 } })],
    ['admitted edit', preview => preview.synchronize({ ...live, textAuthority: {
      ...authority, lastCausalTransition: { nextHeadId: 'later' },
    } })],
    ['worldline', preview => preview.synchronize({ ...live, textAuthority: { ...authority, cache: {
      ...cache, materialization: { ...cache.materialization, key: { ...cache.materialization.key, basis: {
        ...cache.materialization.key.basis, worldlineId: 'elsewhere',
      } } },
    } } })],
    ['head', preview => preview.synchronize({ ...live, textAuthority: { ...authority, cache: {
      ...cache, textBasis: target.textBasis,
    } } })],
  ]) {
    const { preview, requests } = delayed(session);
    const pending = preview.select(live, target);
    change(preview);
    preview.synchronize(live);
    requests[0]();
    await pending;
    assert.equal(preview.view(live), undefined, name);
  }
});

test('missing basis and stale selections cannot issue a read or enable Enter', async t => {
  const { live, target } = await history(t);
  const calls = [];
  const preview = new HistoryPreview({ observeWindow: request => calls.push(request) });
  for (const patch of [{ textBasis: undefined }, { liveHeadId: 'old' }, { worldlineId: 'other' }, { bufferId: 'elsewhere' }]) {
    await preview.select(live, { ...target, ...patch });
    const view = preview.view(live);
    assert.equal(view.kind, 'unavailable');
    assert.match(draw(view)[0], /Preview unavailable/);
    assert.equal(preview.consume({ key: 'enter' }), true);
    assert.equal(view.editor, undefined);
  }
  assert.deepEqual(calls, []);
});

test('a rejected observation clears the loading state and preserves live content', async t => {
  const { live, target } = await history(t);
  const preview = new HistoryPreview({ async observeWindow() { throw new Error('disconnected'); } });
  await preview.select(live, target);
  assert.equal(preview.view(live).kind, 'unavailable');
  assert.equal(preview.consume({ key: 'enter' }), true);
  assert.deepEqual(live.editor.lines, ['current', 'earlier β']);
});

test('mismatched, refused and incomplete observations never expose another document or a restore command', async t => {
  const { host, live, target, receipts } = await history(t);
  const before = receipts();
  for (const [kind, patch] of [
    ['incomplete', { byteLength: 1000 }],
    ['incomplete', { lineCount: 9 }],
    ['incomplete', { lineCount: 0 }],
    ['unavailable', { bufferId: 'other' }],
    ['unavailable', { basisHeadId: 'other' }],
    ['unavailable', { worldlineId: 'other' }],
    ['unavailable', { readingId: '' }],
    ['unavailable', { provenance: { kind: 'host-local' } }],
    ['unavailable', { text: 'other text' }],
    ['unavailable', { kind: 'obstructed', message: 'not retained' }],
  ]) {
    const session = createWorkspaceProductionTextSession({
      async observeWindow(request) { return { ...await host.observeWindow(request), ...patch }; },
    });
    const preview = new HistoryPreview(session);
    await preview.select(live, target);
    const view = preview.view(live);
    assert.equal(view.kind, kind, JSON.stringify(patch));
    assert.equal(view.editor, undefined);
    const screen = draw(view).join('\n');
    assert.match(screen, new RegExp('Preview ' + kind));
    assert.doesNotMatch(screen, /Restore|earlier/);
    assert.equal(preview.consume({ key: 'enter' }), true);
  }
  assert.deepEqual(receipts(), before);
});

test('a retained sequence allows history preview only after observation and admission', async t => {
  const { session, live, target } = await history(t);
  const preview = new HistoryPreview(session);
  const authority = { ...live.textAuthority, pendingClientSeq: 2 };
  const admitted = { ...authority, pendingIntentStatus: WorkspaceTextIntentStatuses.Admitted };
  for (const textAuthority of [
    authority,
    { ...authority, pendingIntentStatus: WorkspaceTextIntentStatuses.Submitted },
    { ...admitted, unobservedTextBasis: authority.cache.textBasis },
  ]) {
    const model = { ...live, textAuthority };
    await preview.select(model, target);
    assert.equal(preview.view(model), undefined);
  }
  const model = { ...live, textAuthority: admitted };
  await preview.select(model, target);
  assert.deepEqual(preview.view(model)?.editor.lines, ['earlier β']);
});
