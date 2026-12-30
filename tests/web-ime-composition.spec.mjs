import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import { withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { mountJimBrowser } from '../dist/web/mount-jim-browser.js';
import { installFakeDom } from './support/web-dom.mjs';
import { createWebEchoHost } from './support/web-echo-host.ts';

const path = '/workspace/a.txt';
const committed = '東京';

const press = (key) => ['keydown', { key, keyCode: key.toUpperCase().charCodeAt(0) }];
// Browsers report keyCode 229 for a keydown the input method handles.
const imePress = (key, isComposing) => ['keydown', { key, keyCode: 229, isComposing }];
const compositionInput = (data) => ['input', { data, inputType: 'insertCompositionText', isComposing: true }];

// Chrome sends the first keydown before the composition opens, and Enter before it closes.
const chrome = (key, data) => [
  imePress(key, false),
  ['compositionstart', { data: '' }],
  compositionInput(key),
  imePress('Enter', true),
  compositionInput(data),
  ['compositionend', { data }],
];
// Safari closes the composition before it sends the keydown that confirmed or cancelled it.
const safari = (key, data, closingKey = 'Enter') => [
  ['compositionstart', { data: '' }],
  compositionInput(key),
  imePress(key, true),
  ['input', { data, inputType: 'insertFromComposition', isComposing: true }],
  ['compositionend', { data }],
  imePress(closingKey, false),
];

async function mount(t) {
  const globals = ['window', 'document', 'ResizeObserver']
    .map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]);
  const edits = [];
  const dom = installFakeDom();
  const handle = mountJimBrowser(dom.container, {
    echoAuthority: withEchoReceiptLog(createWebEchoHost((_, text) => edits.push(text))),
    files: { [path]: { content: 'hi' } }, initialFile: path,
  });
  t.after(() => {
    handle.stop();
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });
  await turn();
  return {
    edits,
    stopped: () => dom.textarea.removed === true,
    async play(...events) {
      for (const [name, event] of events) {
        dom.send(name, event);
        await turn();
      }
    },
    send: dom.send,
  };
}

describe('browser input method composition (#526)', () => {
  for (const [browser, compose] of [['Chrome', chrome], ['Safari', safari]]) {
    it(`inserts text confirmed with Enter once in ${browser} order`, async (t) => {
      const { edits, play } = await mount(t);
      await play(press('i'), ...compose('t', committed));
      assert.deepEqual(edits, [committed + 'hi']);
      await play(press('Enter'));
      assert.deepEqual(edits, [committed + 'hi', committed + '\nhi'], 'ordinary Enter still breaks the line');
    });

    it(`runs no normal-mode command from a composition in ${browser} order`, async (t) => {
      const { edits, play } = await mount(t);
      await play(...compose('x', committed));
      assert.deepEqual(edits, []);
      await play(press('x'));
      assert.deepEqual(edits, ['i'], 'an ordinary x still deletes');
    });

    it(`keeps the command line open until an ordinary Enter in ${browser} order`, async (t) => {
      const { stopped, play } = await mount(t);
      await play(press(':'), ...compose('q', 'q!'));
      assert.equal(stopped(), false);
      await play(press('Enter'));
      assert.equal(stopped(), true);
    });
  }

  it('stays in insert mode when Escape cancels the composition', async (t) => {
    const { edits, play } = await mount(t);
    await play(press('i'), ...safari('t', '', 'Escape'), press('x'));
    assert.deepEqual(edits, ['xhi']);
  });

  it('leaves the keydown to the input method and takes the text it inserts directly', async (t) => {
    const { edits, play, send } = await mount(t);
    await play(press('i'), ...chrome('.', '。'));
    assert.equal(send(...imePress('.', false)), true, 'the input method must receive the key');
    await play(['input', { data: '。', inputType: 'insertText', isComposing: false }]);
    assert.deepEqual(edits, ['。hi', '。。hi']);
  });
});
