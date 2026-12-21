import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BijouI18nAdapter } from '../dist/adapters/bijou-i18n-adapter.js';
import { JIM_LINKS } from '../dist/domain/jim-links.js';
import { EchoReceiptLogEntryKinds } from '../dist/ports/echo-receipt-log.js';
import {
  workspaceCommandDescriptors,
  workspaceCommandHelpLines,
} from '../dist/app/workspace/workspace-command-catalog.js';
import { commandLineInputInvalid } from '../dist/app/workspace/command-line-validation.js';
import { workspaceCommandCompletionItems } from '../dist/app/workspace/command-completion.js';
import { WorkspaceMessageTypes } from '../dist/app/workspace/msg.js';
import { jimRuntime, pressAll, runCommand, startedModel } from './support/jim-runtime-driver.mjs';

const JIM_TAGLINE = 'An editor with a memory.';
const NEW_COMMANDS = ['about', 'docs', 'github', 'receipts', 'try-stale', 'try-unknown'];
const LEGACY_COMMANDS = [
  { name: 'edit', aliases: ['e'], usage: 'edit <path>', detail: 'Open a file' },
  { name: 'write', aliases: ['w'], usage: 'write', detail: 'Write the current file' },
  { name: 'quit', aliases: ['q'], usage: 'quit', detail: 'Quit jedit' },
  { name: 'wq', aliases: ['x'], usage: 'wq', detail: 'Write and quit' },
  { name: 'ttd', aliases: [], usage: 'ttd <head|here|tick|+n|-n>', detail: 'Observe a causal tick without moving canonical head' },
  { name: 'strand', aliases: [], usage: 'strand <list|new [name]|new from here|switch <name>>', detail: 'Create, switch, or list copy-on-write strands' },
  { name: 'braid', aliases: [], usage: 'braid <view|preview [strand]|admit [strand]>', detail: 'View, preview, or admit braid candidates' },
  { name: 'why', aliases: [], usage: 'why', detail: 'Explain the last meaningful command' },
  { name: 'help', aliases: [], usage: 'help [command]', detail: 'Show command help' },
];

describe('the closed command set (#637)', () => {
  it('keeps every native command as it was and adds exactly the six new ones', () => {
    const descriptors = workspaceCommandDescriptors();
    assert.deepEqual(
      descriptors.slice(0, LEGACY_COMMANDS.length).map(({ name, aliases, usage, detail }) => ({ name, aliases, usage, detail })),
      LEGACY_COMMANDS,
    );
    assert.deepEqual(descriptors.slice(LEGACY_COMMANDS.length).map((d) => d.name), NEW_COMMANDS);
  });

  it('describes each new command in the catalog and in every locale key it names', () => {
    const i18n = new BijouI18nAdapter();
    for (const name of NEW_COMMANDS) {
      const descriptor = workspaceCommandDescriptors().find((d) => d.name === name);
      assert.ok(descriptor, name);
      assert.notEqual(i18n.t(descriptor.detailKey), descriptor.detailKey, `${name} has an i18n entry`);
      const lines = workspaceCommandHelpLines(name);
      assert.equal(lines[0], `Usage: :${descriptor.usage}`);
      assert.ok(lines.length > 1, `${name} has help text`);
    }
  });

  it('lists the legacy help lines unchanged, then the new ones', () => {
    const lines = workspaceCommandHelpLines(undefined);
    assert.deepEqual(lines.slice(0, LEGACY_COMMANDS.length), LEGACY_COMMANDS.map((c) => `:${c.usage} - ${c.detail}`));
    assert.equal(lines.length, LEGACY_COMMANDS.length + NEW_COMMANDS.length);
  });

  it('validates the new names as prefixes and rejects arguments', () => {
    const invalid = (input) => commandLineInputInvalid({ active: true, input });
    for (const input of ['abo', 'about', 'doc', 'github', 'rec', 'receipts', 'try-s', 'try-stale', 'try-u', 'try-unknown']) {
      assert.equal(invalid(input), false, input);
    }
    for (const input of ['about now', 'docs x', 'github y', 'receipts all', 'try-stale 1', 'try-unknown 1', 'try-x', 'abouts']) {
      assert.equal(invalid(input), true, input);
    }
    assert.equal(invalid('exi'), true);
    assert.equal(invalid('help about'), false);
  });

  it('completes the new commands', () => {
    const labels = (input) => workspaceCommandCompletionItems({ input, cursorIndex: input.length }).map((item) => item.label);
    assert.deepEqual(labels('try'), ['try-stale', 'try-unknown']);
    assert.deepEqual(labels('ab'), ['about']);
  });
});

describe(':docs and :github (#637)', () => {
  it('shows the URL in the panel when the platform cannot open links', async () => {
    const { runtime } = jimRuntime();
    const docs = await runCommand(runtime, await startedModel(runtime), 'docs');
    assert.ok(docs.inlinePanel?.message.includes(JIM_LINKS.Docs));
    const github = await runCommand(runtime, await startedModel(runtime), 'github');
    assert.ok(github.inlinePanel?.message.includes(JIM_LINKS.GitHub));
  });

  it('also opens the URL through the platform dependency when there is one', async () => {
    const opened = [];
    const { runtime } = jimRuntime({ linkOpener: { open: (url) => opened.push(url) } });
    const model = await startedModel(runtime);
    const docs = await runCommand(runtime, model, 'docs');
    assert.deepEqual(opened, [JIM_LINKS.Docs]);
    assert.ok(docs.inlinePanel?.message.includes(JIM_LINKS.Docs));
    await runCommand(runtime, docs, 'github');
    assert.deepEqual(opened, [JIM_LINKS.Docs, JIM_LINKS.GitHub]);
  });
});

describe(':about (#637)', () => {
  it('lists the links and the stage, and states the tagline only with Echo behind it', async () => {
    const local = jimRuntime();
    const localAbout = await runCommand(local.runtime, await startedModel(local.runtime), 'about');
    const echo = jimRuntime({ echo: true });
    const echoAbout = await runCommand(echo.runtime, await startedModel(echo.runtime), 'about');
    for (const panel of [localAbout.inlinePanel, echoAbout.inlinePanel]) {
      assert.ok(panel?.message.includes(JIM_LINKS.Docs));
      assert.ok(panel?.message.includes(JIM_LINKS.GitHub));
    }
    assert.equal(localAbout.inlinePanel.message.includes(JIM_TAGLINE), false);
    assert.ok(echoAbout.inlinePanel.message.includes(JIM_TAGLINE));
    assert.notEqual(localAbout.inlinePanel.message, echoAbout.inlinePanel.message);
  });
});

describe(':receipts (#637)', () => {
  it('says there is no Echo authority when there is none', async () => {
    const { runtime } = jimRuntime();
    const model = await runCommand(runtime, await startedModel(runtime), 'receipts');
    assert.match(model.inlinePanel?.message ?? '', /no Echo authority/i);
  });

  it('shows each applied receipt and tick, and each refusal code, from the host', async () => {
    const { runtime, logged } = jimRuntime({ echo: true });
    let model = await startedModel(runtime);
    assert.match((await runCommand(runtime, model, 'receipts')).inlinePanel.message, /no receipts yet/i);
    model = await pressAll(runtime, model, ['i', 'x', 'escape']);
    model = await runCommand(runtime, model, 'try-stale');
    model = await runCommand(runtime, model, 'receipts full');
    const entries = logged.receiptLog.entries();
    const applied = entries.filter((entry) => entry.kind === EchoReceiptLogEntryKinds.Applied);
    const refused = entries.filter((entry) => entry.kind === EchoReceiptLogEntryKinds.Refused);
    assert.ok(applied.length >= 1, 'the edit was applied through the host');
    assert.ok(refused.length >= 1, 'the probe was refused by the host');
    const message = model.inlinePanel.message;
    for (const entry of applied) {
      assert.ok(message.includes(entry.receiptId), entry.receiptId);
      assert.ok(message.includes(entry.admittedTickId), entry.admittedTickId);
    }
    for (const entry of refused) assert.ok(message.includes(entry.code), entry.code);
    assert.ok(message.indexOf(refused[0].code) < message.indexOf(applied[0].receiptId), 'newest first');
  });
});

describe(':try-stale and :try-unknown (#637)', () => {
  it('refuses a probe at an old head, with the runtime refusal in the panel', async () => {
    const { runtime, logged } = jimRuntime({ echo: true });
    let model = await startedModel(runtime);
    const oldHead = model.textAuthority.durability.importBasisHeadId;
    model = await pressAll(runtime, model, ['i', 'x', 'escape']);
    assert.notEqual(model.textAuthority.durability.causal.headId, oldHead, 'the edit moved the head');
    model = await runCommand(runtime, model, 'try-stale');
    assert.ok(model.inlinePanel.message.includes(oldHead), 'names the old head it probed');
    const refusal = logged.receiptLog.entries().find((entry) => entry.kind === EchoReceiptLogEntryKinds.Refused);
    assert.ok(refusal, 'the host refused it');
    assert.ok(model.inlinePanel.message.includes(refusal.code) || /not the current head/.test(model.inlinePanel.message));
  });

  it('says there is no earlier head before any edit', async () => {
    const { runtime, logged } = jimRuntime({ echo: true });
    const model = await runCommand(runtime, await startedModel(runtime), 'try-stale');
    assert.match(model.inlinePanel.message, /no earlier head/i);
    assert.deepEqual(logged.receiptLog.entries(), []);
  });

  it('refuses a probe at a head the buffer never held', async () => {
    const { runtime, logged } = jimRuntime({ echo: true });
    const model = await runCommand(runtime, await startedModel(runtime), 'try-unknown');
    const refusals = logged.receiptLog.entries().filter((entry) => entry.kind === EchoReceiptLogEntryKinds.Refused);
    assert.equal(refusals.length, 1);
    assert.match(model.inlinePanel.message, /refused/i);
  });

  it('does nothing but explain when no Echo authority is attached', async () => {
    const { runtime } = jimRuntime();
    for (const name of ['try-stale', 'try-unknown']) {
      const model = await runCommand(runtime, await startedModel(runtime), name);
      assert.match(model.inlinePanel.message, /no Echo authority/i);
    }
  });

  it('asks the host to read at a head it never held, minted below the app boundary', async () => {
    const { createWorkspaceProductionTextSession } = await import('../dist/adapters/workspace-production-text-session.js');
    const { createWebEchoHost } = await import('./support/web-echo-host.ts');
    const seen = [];
    const inner = createWebEchoHost();
    const session = createWorkspaceProductionTextSession({
      ...inner,
      observeWindow: (request) => { seen.push(request); return inner.observeWindow(request); },
    });
    const opened = await session.openBuffer({ bufferKey: 'k', initialText: 'abc', projectionPath: '/p', hostBasis: { kind: 'missing' }, atMs: 0 });
    const outcome = await session.observeUnheldHead({ bufferId: opened.bufferId, atMs: 0 });
    assert.equal(outcome.kind, 'obstructed');
    assert.equal(seen.length, 1);
    assert.match(seen[0].basisHeadId, /^[0-9a-f]{64}$/, 'a head the native host can decode');
    assert.notEqual(seen[0].basisHeadId, opened.textBasis.basisHeadId);
  });

  it('shows the host\'s own refusal text for the unknown probe', async () => {
    const { runtime } = jimRuntime({ echo: true });
    const model = await runCommand(runtime, await startedModel(runtime), 'try-unknown');
    assert.match(model.inlinePanel.message, /^Refused: /);
  });

  it('drops a result that arrives after the cursor or the buffer moved on', async () => {
    const { runtime } = jimRuntime({ echo: true });
    let model = await startedModel(runtime);
    const report = { title: 'late', message: 'late', tone: 'info' };
    const msg = (bufferId, row) => ({
      type: WorkspaceMessageTypes.InlineReportResult,
      bufferId,
      report,
      anchor: { row, column: model.editor.cursorCol },
      atMs: 0,
    });
    const bufferId = model.textAuthority.bufferId;
    assert.equal(runtime.update(msg(bufferId, model.editor.cursorRow), model)[0].inlinePanel?.title, 'late');
    assert.equal(runtime.update(msg(bufferId, model.editor.cursorRow + 1), model)[0].inlinePanel, undefined);
    assert.equal(runtime.update(msg('another-buffer', model.editor.cursorRow), model)[0].inlinePanel, undefined);
  });
});

describe('the new commands take no argument, and :help still works without a file (#637)', () => {
  it('rejects an argument at dispatch', async () => {
    const { runtime } = jimRuntime({ echo: true });
    const model = await startedModel(runtime);
    for (const name of NEW_COMMANDS) {
      const out = await runCommand(runtime, model, `${name} extra`);
      assert.equal(out.inlinePanel, undefined, name);
    }
  });

  it('shows help as a toast before any file is open, as it did', async () => {
    const { runtime } = jimRuntime();
    const [model] = runtime.init();
    const closed = { ...model, editor: undefined };
    const out = await pressAll(runtime, closed, [':', 'h', 'e', 'l', 'p', ' ', 'a', 'b', 'o', 'u', 't', 'enter']);
    assert.equal(out.inlinePanel, undefined);
    assert.ok(out.notifications.items.some((item) => item.title === ':about' && /Usage: :about/.test(item.message)));
  });
});
