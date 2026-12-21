import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createWebEchoHost } from '../dist/adapters/web/web-echo-host.js';
import { ECHO_RECEIPT_LOG_CAPACITY, withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { createWorkspaceProductionTextDependencies } from '../dist/adapters/workspace-production-text-dependencies.js';
import { EchoTextHostAdapterObstructionCodes } from '../dist/ports/echo-text-contract-host.js';
import { EchoReceiptLogEntryKinds } from '../dist/ports/echo-receipt-log.js';

const FILE_BASIS = { kind: 'missing' };
const OPEN = { bufferKey: 'k', initialText: 'abc', projectionPath: '/p', hostBasis: FILE_BASIS };

describe('the receipt log around an Echo host (#637)', () => {
  it('records each applied receipt and refusal code exactly as the host reports them', async () => {
    const bare = createWebEchoHost();
    const { host, receiptLog } = withEchoReceiptLog(createWebEchoHost());
    const opened = await host.openBuffer(OPEN);
    assert.equal(opened.kind, 'opened');
    const edit = { bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 0, insertText: 'x' };
    const applied = await host.replaceRange(edit);
    assert.equal(applied.kind, 'applied');
    const refused = await host.observeWindow({ bufferId: opened.bufferId, basisHeadId: 'never-held', startByte: 0, endByte: 1, maxBytes: 8 });
    assert.equal(refused.kind, 'obstructed');
    assert.deepEqual(receiptLog.entries(), [
      { kind: EchoReceiptLogEntryKinds.Applied, receiptId: applied.receiptId, admittedTickId: applied.admittedTickId },
      { kind: EchoReceiptLogEntryKinds.Refused, code: refused.code, issuer: 'host' },
    ]);
    // A host inside the wrapper answers exactly as it does outside it.
    const bareOpened = await bare.openBuffer(OPEN);
    assert.deepEqual(
      await bare.replaceRange({ ...edit, bufferId: bareOpened.bufferId, basisHeadId: bareOpened.headId }),
      { ...applied, bufferId: bareOpened.bufferId },
    );
  });

  it('does not log a code the adapter made up when Echo never answered', async () => {
    const down = {
      kind: 'obstructed', code: EchoTextHostAdapterObstructionCodes.Unavailable, message: 'host gone',
    };
    const { host, receiptLog } = withEchoReceiptLog({
      ...createWebEchoHost(),
      replaceRange: async () => down,
      observeWindow: async () => ({ ...down, code: EchoTextHostAdapterObstructionCodes.Protocol }),
    });
    await host.replaceRange({ bufferId: 'b', basisHeadId: 'h', startByte: 0, endByte: 0, insertText: '' });
    await host.observeWindow({ bufferId: 'b', basisHeadId: 'h', startByte: 0, endByte: 1, maxBytes: 1 });
    assert.deepEqual(receiptLog.entries(), []);
  });

  it('logs nothing for an observation that succeeds', async () => {
    const { host, receiptLog } = withEchoReceiptLog(createWebEchoHost());
    const opened = await host.openBuffer(OPEN);
    const observed = await host.observeWindow({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 3, maxBytes: 8 });
    assert.equal(observed.kind, 'observed');
    assert.deepEqual(receiptLog.entries(), []);
  });

  it('hands out copies and keeps a bounded log', async () => {
    const { host, receiptLog } = withEchoReceiptLog(createWebEchoHost(), 3);
    const opened = await host.openBuffer(OPEN);
    let head = opened.headId;
    for (let n = 0; n < 5; n += 1) {
      const edited = await host.replaceRange({ bufferId: opened.bufferId, basisHeadId: head, startByte: 0, endByte: 0, insertText: 'y' });
      head = edited.headId;
    }
    const entries = receiptLog.entries();
    assert.equal(entries.length, 3);
    assert.deepEqual(entries.map((e) => e.receiptId), ['web-rcpt-4', 'web-rcpt-5', 'web-rcpt-6'], 'the oldest entries drop first');
    assert.ok(Array.isArray(entries));
    entries.length = 0;
    assert.equal(receiptLog.entries().length, 3);
    assert.ok(ECHO_RECEIPT_LOG_CAPACITY >= 64);
  });

  it('carries the clock label on a reading through the provenance codec', async () => {
    const { JeditTextWindowMaterializationProvenanceSchema } = await import('../dist/adapters/jedit-text-window-materialization-codec.js');
    const provenance = {
      key: {
        schemaVersion: 1, materializerVersion: 'v', basis: { worldlineId: 'w', headId: 'h', requestFrontierRef: 'w:7' },
        coverage: { startByte: { kind: 'utf8-byte-offset', value: 0 }, endByte: { kind: 'utf8-byte-offset', value: 1 } },
        observerPlanId: 'o', policyDigest: 'p', coordinateDigest: 'c', cacheKeyDigest: 'k',
      },
      completeness: 'complete',
      materializedProjectionBytes: 1,
    };
    assert.equal(JeditTextWindowMaterializationProvenanceSchema.parse({ ...provenance, authorityClockLabel: '7' }).authorityClockLabel, '7');
    assert.equal(JeditTextWindowMaterializationProvenanceSchema.parse(provenance).authorityClockLabel, undefined);
  });

  it('forwards close only when the host has one', async () => {
    assert.equal(withEchoReceiptLog(createWebEchoHost()).host.close, undefined);
    let closed = 0;
    const inner = { ...createWebEchoHost(), close: async () => { closed += 1; } };
    await withEchoReceiptLog(inner).host.close();
    assert.equal(closed, 1);
  });

  it('is wired behind the native host dependencies, and the host still closes', async () => {
    let closed = 0;
    const native = { ...createWebEchoHost(), close: async () => { closed += 1; } };
    const dependencies = await createWorkspaceProductionTextDependencies(() => native);
    const outcome = await dependencies.productionTextSession.openBuffer({
      bufferKey: 'native', initialText: 'abc', projectionPath: '/p', hostBasis: { kind: 'missing' }, atMs: 0,
    });
    assert.equal(outcome.kind, 'opened');
    await dependencies.productionTextSession.replaceRange({
      bufferId: outcome.bufferId,
      basisHeadId: outcome.textBasis.basisHeadId,
      startByte: { kind: 'utf8-byte-offset', value: 0 },
      endByte: { kind: 'utf8-byte-offset', value: 0 },
      insertText: 'z',
      atMs: 0,
    });
    assert.equal(dependencies.receiptLog.entries().filter((e) => e.kind === EchoReceiptLogEntryKinds.Applied).length, 1);
    await dependencies.closeProductionText();
    assert.equal(closed, 1);
  });
});
