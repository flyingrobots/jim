import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { parseKey } from '@flyingrobots/bijou-tui';
import { withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { createWebFileSystem } from '../dist/adapters/web/web-filesystem.js';
import { createJimBrowserRuntime } from '../dist/web/jim-browser-runtime.js';
import { mountJimBrowser } from '../dist/web/mount-jim-browser.js';
import { createWebWorkspaceDependencies } from '../dist/web/web-workspace-deps.js';
import { screenText } from './support/jim-runtime-driver.mjs';
import { installFakeDom } from './support/web-dom.mjs';
import { createWebEchoHost } from './support/web-echo-host.ts';

const path = '/workspace/a.txt';
const content = 'ab cd\n  ef gh';
const siblings = { '/workspace/b.txt': { content: 'second' }, '/workspace/c.txt': { content: 'third' } };
const lastRow = 'row99';
const longText = Array.from({ length: 100 }, (_, row) => 'row' + row).join('\n');

// What a US keyboard reports without Caps Lock: the produced character and the held modifier.
const typed = (keys) => [...keys].map(key => ({ key, shiftKey: /[A-Z]/u.test(key) }));

// What a terminal sends for the same press. It reports the character, never Shift or Caps Lock.
function terminalBytes({ key, ctrlKey, altKey }) {
  if (ctrlKey) return String.fromCharCode(key.toLowerCase().charCodeAt(0) - 0x60);
  if (key === 'Enter') return '\r';
  return altKey ? '\x1b' + key : key;
}

const glyphs = (rows) => rows.join('\n').replaceAll(' ', '');

async function inBrowser(events, entry) {
  const edits = [];
  const rows = new Map();
  const dom = installFakeDom((text, x, y) => {
    if (!rows.has(y)) rows.set(y, new Map());
    rows.get(y).set(x, text);
  });
  const handle = mountJimBrowser(dom.container, {
    echoAuthority: withEchoReceiptLog(createWebEchoHost((_, text) => edits.push(text))),
    files: { [path]: entry, ...siblings }, initialFile: path,
  });
  try {
    await turn();
    for (const event of events) {
      dom.send('keydown', event);
      await turn();
    }
    rows.clear();
    handle.paint();
    const screen = glyphs([...rows].sort(([a], [b]) => a - b)
      .map(([, row]) => [...row].sort(([a], [b]) => a - b).map(([, text]) => text).join('')));
    return { edits, screen, stopped: dom.textarea.removed === true };
  } finally {
    handle.stop();
  }
}

// The same workspace and Echo host, driven by Bijou's terminal key decoder.
async function inTerminal(events, entry) {
  const edits = [];
  const fsBundle = createWebFileSystem({ [path]: entry, ...siblings });
  const runtime = createJimBrowserRuntime(createWebWorkspaceDependencies({
    echoAuthority: withEchoReceiptLog(createWebEchoHost((_, text) => edits.push(text))),
    fsBundle, initialColumns: 100, initialRows: 20, initialWorkingDirectory: '/workspace',
  }), { fsBundle, initialFile: path });
  const capabilities = { onPulse: () => ({ dispose() {} }), sleep: () => new Promise(() => {}) };
  let model;
  const apply = ([next, commands]) => {
    model = next;
    for (const command of commands) {
      void Promise.resolve(command(dispatch, capabilities)).then(message => {
        if (message?.type) dispatch(message);
      });
    }
  };
  const dispatch = message => apply(runtime.update(message, model));
  apply(runtime.init());
  await turn();
  for (const event of events) {
    dispatch(parseKey(terminalBytes(event)));
    await turn();
  }
  return { edits, screen: glyphs(screenText(runtime.view(model)).filter(row => row.trim())) };
}

async function assertNative(events, entry = { content }) {
  const browser = await inBrowser(events, entry);
  const terminal = await inTerminal(events, entry);
  assert.deepEqual(browser.edits, terminal.edits);
  assert.equal(browser.screen, terminal.screen);
  return browser;
}

async function assertNativeEdit(events, expected) {
  const { edits } = await assertNative(events);
  assert.equal(edits.at(-1), expected);
}

describe('browser letters match terminal letters (#521)', () => {
  const globals = ['window', 'document', 'ResizeObserver'];
  const descriptors = new Map(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  afterEach(() => {
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });

  for (const [keys, expected] of [
    ['waz', 'ab czd\n  ef gh'], ['wAz', 'ab cdz\n  ef gh'],
    ['wiz', 'ab zcd\n  ef gh'], ['wIz', 'zab cd\n  ef gh'],
    ['woz', 'ab cd\nz\n  ef gh'], ['wOz', 'z\nab cd\n  ef gh'],
    ['ywp', 'aab b cd\n  ef gh'], ['ywP', 'ab ab cd\n  ef gh'],
    ['wdd', '  ef gh'], ['wD', 'ab \n  ef gh'],
    ['wcwz', 'ab z\n  ef gh'], ['wCz', 'ab z\n  ef gh'],
    ['yyp', 'ab cd\nab cd\n  ef gh'], ['Yp', 'ab cd\nab cd\n  ef gh'],
    ['jggx', 'b cd\n  ef gh'], ['Gx', 'ab cd\n ef gh'],
  ]) {
    it(`runs ${keys} in normal mode`, () => assertNativeEdit(typed(keys), expected));
  }

  it('types both cases literally in insert mode', () =>
    assertNativeEdit(typed('iaBAdD'), 'aBAdDab cd\n  ef gh'));

  it('moves through read-only text with G and gg', async () => {
    const readOnly = { content: longText, readOnly: true };
    const bottom = await assertNative(typed('G'), readOnly);
    assert.ok(bottom.screen.includes(lastRow));
    const top = await assertNative(typed('Ggg'), readOnly);
    assert.equal(top.screen.includes(lastRow), false);
  });

  it('walks the file tree with Shift+J as with j', async () => {
    const open = (letter) => assertNative([{ key: 'b', ctrlKey: true }, ...typed(letter), { key: 'Enter' }]);
    const shifted = await open('JJ');
    assert.match(shifted.screen, /second/u);
    assert.equal(shifted.screen, (await open('jj')).screen);
  });

  it('follows the produced letter under Caps Lock, in both modes', () => assertNativeEdit([
    { key: 'w' }, { key: 'D', shiftKey: false }, { key: 'i', shiftKey: true },
    { key: 'Q', shiftKey: false }, { key: 'q', shiftKey: true },
  ], 'abQq \n  ef gh'));

  it('keeps a Ctrl chord on its letter under Caps Lock', async () => {
    const chord = { key: 'B', ctrlKey: true, shiftKey: false };
    const { screen } = await assertNative([chord]);
    assert.notEqual(screen, (await assertNative([])).screen);
    const quit = await inBrowser([{ key: 'C', ctrlKey: true, shiftKey: false }], { content });
    assert.equal(quit.stopped, true);
  });

  it('never types the letter of an Alt chord in insert mode', () => assertNativeEdit([
    { key: 'i' }, { key: 'a', altKey: true }, { key: 'A', altKey: true, shiftKey: true }, { key: 'z' },
  ], 'zab cd\n  ef gh'));
});
