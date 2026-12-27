import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BijouI18nAdapter } from '../dist/adapters/bijou-i18n-adapter.js';
import { createWebEchoHost } from './support/web-echo-host.ts';
import { withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { EchoReceiptLogEntryKinds, EchoRefusalIssuers } from '../dist/ports/echo-receipt-log.js';
import { workspaceCommandDescriptors, workspaceCommandHelpLines } from '../dist/app/workspace/workspace-command-catalog.js';
import { commandLineInputInvalid } from '../dist/app/workspace/command-line-validation.js';
import { createEchoWasmHost } from '../dist/adapters/web/echo-wasm-host.js';
import { jimRuntime, pressAll, runCommand, startedModel } from './support/jim-runtime-driver.mjs';

const PROBE_COMMANDS = ['receipts', 'try-stale', 'try-unknown'];
// The inline panel is 74 columns wide at most; its border and padding leave this many for a row.
const PANEL_ROW_COLUMNS = 70;
const OPEN = { bufferKey: 'k', initialText: 'abc', projectionPath: '/p', hostBasis: { kind: 'missing' } };
// Phrases that hand a refusal to Echo unconditionally.
const ECHO_OVERCLAIM = /probe echo|ask echo|echo's answer|echo has returned|echo returned|shows? it refusing|refus\w* (?:by|from) echo/i;

describe('help text does not attribute host refusals to Echo (#669)', () => {
  const i18n = new BijouI18nAdapter();
  for (const name of PROBE_COMMANDS) {
    it(`:${name} help and detail say the host may refuse`, () => {
      const descriptor = workspaceCommandDescriptors().find((d) => d.name === name);
      const text = [i18n.t(descriptor.detailKey), descriptor.detail, ...workspaceCommandHelpLines(name)].join('\n');
      assert.doesNotMatch(text, ECHO_OVERCLAIM);
      assert.match(text, /host/i);
    });
  }

  it('keeps every locale free of the overclaim', () => {
    const catalog = JSON.parse(readFileSync(new URL('../translations.json', import.meta.url), 'utf8'));
    for (const [id, locale] of Object.entries(catalog.locales)) {
      const { commandDetail, hostCommand } = { commandDetail: locale.messages.footer.command.details, hostCommand: locale.messages.hostCommand };
      for (const key of ['receipts', 'try_stale', 'try_unknown']) assert.ok(commandDetail[key], id + key);
      const text = [commandDetail.receipts, commandDetail.try_stale, commandDetail.try_unknown, hostCommand.receipts_empty, hostCommand.probe_unknown_title]
        .filter((s) => s !== undefined).join('\n');
      assert.doesNotMatch(text, ECHO_OVERCLAIM, id);
    }
  });

  it('keeps the welcome comment accurate', () => {
    const welcome = readFileSync(new URL('../web-demo/welcome.rs', import.meta.url), 'utf8');
    assert.doesNotMatch(welcome, /show it refusing/);
    assert.match(welcome, /:try-stale and :try-unknown show a refused read/);
  });
});

describe('the receipt log names who refused (#669)', () => {
  it('marks a read refused for its basis as the host, and an edit refusal Echo supplied as Echo', async () => {
    const { host, receiptLog } = withEchoReceiptLog(createWebEchoHost());
    const opened = await host.openBuffer(OPEN);
    await host.observeWindow({ bufferId: opened.bufferId, basisHeadId: 'never-held', startByte: 0, endByte: 1, maxBytes: 8 });
    const echoSide = withEchoReceiptLog({
      ...createWebEchoHost(),
      replaceRange: async () => ({ kind: 'obstructed', code: 'too-large', message: 'too large' }),
    });
    await echoSide.host.replaceRange({ bufferId: 'b', startByte: 0, endByte: 0, insertText: '' });
    assert.deepEqual(receiptLog.entries(), [{ kind: EchoReceiptLogEntryKinds.Refused, code: 'stale-basis', issuer: EchoRefusalIssuers.Host }]);
    assert.deepEqual(echoSide.receiptLog.entries(), [{ kind: EchoReceiptLogEntryKinds.Refused, code: 'too-large', issuer: EchoRefusalIssuers.Echo }]);
  });
});

describe(':receipts is one compact row per receipt (#669)', () => {
  it('shows tick, shortened digest and outcome in one row at the default width', async () => {
    const { runtime, logged } = jimRuntime({ echo: true });
    let model = await startedModel(runtime);
    model = await pressAll(runtime, model, ['i', 'x', 'escape']);
    model = await runCommand(runtime, model, 'try-stale');
    model = await runCommand(runtime, model, 'receipts');
    const entries = logged.receiptLog.entries();
    const applied = entries.filter((e) => e.kind === EchoReceiptLogEntryKinds.Applied);
    const rows = model.inlinePanel.message.split('\n');
    assert.equal(rows.length, entries.length, 'one row per receipt');
    for (const row of rows) assert.ok(row.length <= PANEL_ROW_COLUMNS, `${row.length} columns: ${row}`);
    assert.match(rows.find((r) => /applied/.test(r)), /^tick \S+\s+\S+\s+applied$/);
    assert.match(rows.find((r) => /refused/.test(r)), /^refused\s+stale-basis\s+host$/);
    assert.ok(applied.length >= 1);
  });

  it('keeps the full receipt id reachable through :receipts full', async () => {
    const { runtime, logged } = jimRuntime({ echo: true });
    let model = await pressAll(runtime, await startedModel(runtime), ['i', 'x', 'escape']);
    model = await runCommand(runtime, model, 'receipts full');
    const applied = logged.receiptLog.entries().filter((e) => e.kind === EchoReceiptLogEntryKinds.Applied);
    for (const entry of applied) assert.ok(model.inlinePanel.message.includes(entry.receiptId), entry.receiptId);
    assert.equal(commandLineInputInvalid({ active: true, input: 'receipts full' }), false);
    assert.equal(commandLineInputInvalid({ active: true, input: 'receipts all' }), true);
  });
});

describe('the Echo wasm host attributes each refusal to its source (#669)', () => {
  const view = (extra = {}) => ({ ok: true, view: { basis: { digest: 'd', worldlineTick: 0 },
    text: 'abc', offset: 0, truncated: false, totalLen: 3, ...extra } });
  const stubApi = (over = {}) => ({ edit_open: () => 1, edit_close: () => {},
    edit_read: () => view(), edit_propose: () => view(), edit_history: () => [], ...over });
  const OPEN_WASM = { bufferKey: 'k', initialText: 'abc', projectionPath: '/p', hostBasis: { kind: 'missing' } };
  const refusals = async (api, call) => {
    const { host, receiptLog } = withEchoReceiptLog(createEchoWasmHost(api));
    const opened = await host.openBuffer(OPEN_WASM);
    await call(host, opened);
    return receiptLog.entries();
  };

  it('labels Echo bad-range and stale-basis propose refusals as Echo, and a read-head mismatch as the host', async () => {
    for (const kind of ['bad_range', 'stale_basis']) {
      const api = stubApi({ edit_propose: () => ({ ok: false, refusal: { kind, message: kind } }) });
      const [entry] = await refusals(api, (host, o) => host.replaceRange({ bufferId: o.bufferId,
        startByte: 0, endByte: 0, insertText: 'x', basisHeadId: o.headId }));
      assert.equal(entry.issuer, EchoRefusalIssuers.Echo, kind);
    }
    const [mismatch] = await refusals(stubApi(), (host, o) => host.observeWindow({ bufferId: o.bufferId,
      basisHeadId: 'never', startByte: 0, endByte: 1, maxBytes: 8 }));
    assert.deepEqual([mismatch.code, mismatch.issuer], ['stale-basis', EchoRefusalIssuers.Host]);
  });

  it('labels a refused or throwing Echo read as Echo, and the host truncation guard as the host', async () => {
    const echoRefusal = stubApi();
    const opened = withEchoReceiptLog(createEchoWasmHost(echoRefusal));
    const open = await opened.host.openBuffer(OPEN_WASM);
    echoRefusal.edit_read = () => ({ ok: false, refusal: { kind: 'unknown_basis', message: 'no' } });
    await opened.host.observeWindow({ bufferId: open.bufferId, basisHeadId: open.headId, startByte: 0, endByte: 1, maxBytes: 8 });
    echoRefusal.edit_read = () => { throw new Error('closed handle'); };
    await opened.host.observeWindow({ bufferId: open.bufferId, basisHeadId: open.headId, startByte: 0, endByte: 1, maxBytes: 8 });
    assert.deepEqual(opened.receiptLog.entries().map((e) => e.issuer), [EchoRefusalIssuers.Echo, EchoRefusalIssuers.Echo]);
    const truncated = await refusals(stubApi({ edit_read: () => view({ truncated: true }) }), () => undefined);
    assert.deepEqual(truncated.map((e) => [e.code, e.issuer]), [['too-large', EchoRefusalIssuers.Host]]);
  });
});

describe('the native host process attributes its refusals (#669)', () => {
  it('labels the checks Jim\'s native host makes as the host, and what Echo judged as Echo', async () => {
    const { nativeRefusalIssuer } = await import('../dist/adapters/echo-native-refusal-issuer.js');
    for (const code of ['invalid-request', 'missing-fact', 'malformed-fact', 'protocol-obstructed', 'frame-too-large',
      'invalid-protocol-request', 'file-changed-since-import', 'file-and-buffer-changed-since-import', 'import-anchor-missing']) {
      assert.equal(nativeRefusalIssuer(code), EchoRefusalIssuers.Host, code);
    }
    for (const code of ['echo-obstructed', 'intent-not-applied', 'observation-obstructed']) {
      assert.equal(nativeRefusalIssuer(code), EchoRefusalIssuers.Echo, code);
    }
  });
});

function nativeReceipts() {
  const { runtime, logged } = jimRuntime({ echo: true });
  const entries = Array.from({ length: 8 }, (_, i) => ({
    kind: EchoReceiptLogEntryKinds.Applied,
    admittedTickId: 'ab'.repeat(32) + ':' + (10 + i) + ':' + 'f'.repeat(62) + '99',
    receiptId: String(i).repeat(64),
  }));
  logged.receiptLog.entries = () => entries;
  return { runtime, entries };
}

it('shows the native tick instead of the trailing hash digits', async () => {
  const { runtime } = nativeReceipts();
  const model = await runCommand(runtime, await startedModel(runtime), 'receipts');
  assert.match(model.inlinePanel.message, /^tick 17\s/);
});

it('selects a single full ID beyond the six newest entries', async () => {
  const { runtime, entries } = nativeReceipts();
  const model = await runCommand(runtime, await startedModel(runtime), 'receipts full 8');
  assert.equal(commandLineInputInvalid({ active: true, input: 'receipts full 8' }), false);
  assert.equal(commandLineInputInvalid({ active: true, input: 'receipts full 0' }), true);
  assert.ok(model.inlinePanel.message.includes(entries[0].receiptId));
  assert.ok(!model.inlinePanel.message.includes(entries[1].receiptId));
});

it('limits current-head refusal wording to the browser', () => {
  for (const name of ['try-stale', 'try-unknown']) {
    assert.match(workspaceCommandHelpLines(name).join(' '), /browser/i);
  }
});

it('rejects an index beyond the retained receipts without reporting an empty log', async () => {
  const { runtime } = nativeReceipts();
  const model = await runCommand(runtime, await startedModel(runtime), 'receipts full 9');
  assert.equal(model.commandLine.dispatchPosture?.kind, 'invalid');
  assert.equal(model.inlinePanel, undefined);
});

// The native host rejects an obsolete replacement before submitting it to Echo (#578).
it('attributes the native replacement preflight refusal to the host', async () => {
  const { nativeRefusalIssuer } = await import('../dist/adapters/echo-native-refusal-issuer.js');
  assert.equal(nativeRefusalIssuer('stale-basis'), EchoRefusalIssuers.Host);
});
