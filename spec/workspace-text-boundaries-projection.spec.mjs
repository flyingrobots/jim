import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspaceEchoAppHarness } from './workspace-echo-app-harness.mjs';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from "./workspace-text-boundaries-fixtures.mjs";

test('source highlighting consumes reading material after production edit', async () => {
  const highlightInputs = [];
  const harness = await createWorkspaceEchoAppHarness({
    readings: ['before edit', 'highlight from reading'],
    sourceHighlighter: {
      highlight: async (input) => {
        highlightInputs.push(input);
        return { path: input.path, partial: false, spans: [] };
      },
    },
  });

  // The highlight started by the open must finish, or the edit's request waits behind it.
  await harness.runAll(await harness.key('enter'));
  harness.setModel({ ...harness.model, focusPane: 'editor', fileDrawerOpen: false });

  await harness.key('i');
  await harness.runAll(await harness.key('X', { shift: true }));

  assert.equal(highlightInputs.at(-1).text, 'highlight from reading');
});

test('preview mode renders reading material instead of stale local lines', async () => {
  const harness = await openedHarness({
    hostLines: ['# stale host'],
    readings: ['# Echo preview'],
  });
  harness.setModel({
    ...harness.model,
    viewMode: 'preview',
    editor: {
      ...harness.model.editor,
      lines: ['# stale local'],
    },
  });

  const text = harness.renderText();

  assert.match(text, /Echo preview/);
  assert.doesNotMatch(text, /stale local/);
});

test('single-buffer policy keeps save targeted to active production buffer', async () => {
  const harness = await createWorkspaceEchoAppHarness({
    entries: [
      { kind: 'file', name: 'a.md', path: '/repo/a.md' },
      { kind: 'file', name: 'b.md', path: '/repo/b.md' },
    ],
    hostLinesByPath: new Map([
      ['/repo/a.md', ['a']],
      ['/repo/b.md', ['b']],
    ]),
    bufferIdByKey: new Map([
      ['/repo/a.md', 'buffer:a'],
      ['/repo/b.md', 'buffer:b'],
    ]),
    readings: ['A reading', 'B reading'],
    exportText: 'B exported',
  });
  await harness.runFirst(await harness.key('enter'));
  harness.setModel({
    ...harness.model,
    selectedIndex: 1,
    focusPane: 'files',
    fileDrawerOpen: true,
  });
  await harness.runFirst(await harness.key('enter'));
  await harness.run((await harness.key('s', { ctrl: true }))[0]);

  assert.equal(harness.model.textAuthority.filePath, '/repo/b.md');
  assert.equal(harness.model.textAuthority.bufferId, 'buffer:b');
  assert.deepEqual(harness.savedFiles, [{ filePath: '/repo/b.md', lines: ['B exported'] }]);
});

test('non-Echo text runtime profiles are unsupported startup input', async () => {
  const profile = await importDist('app', 'text-runtime-profile.js');

  assert.deepEqual(profile.parseTextRuntimeProfile('testLocal'), {
    kind: profile.TEXT_RUNTIME_PROFILE_PARSE_OBSTRUCTED,
    code: profile.TEXT_RUNTIME_PROFILE_UNSUPPORTED_CODE,
    suppliedValue: 'testLocal',
    requiredProfile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
  });
  assert.deepEqual(profile.parseTextRuntimeProfile('legacy'), {
    kind: profile.TEXT_RUNTIME_PROFILE_PARSE_OBSTRUCTED,
    code: profile.TEXT_RUNTIME_PROFILE_UNSUPPORTED_CODE,
    suppliedValue: 'legacy',
    requiredProfile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
  });
});
