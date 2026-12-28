import { installFakeDom } from './support/web-dom.mjs';
import { createSurface, isPackedSurface } from '@flyingrobots/bijou';
import { createBrowserPresenter } from '../dist/web/bijou-presenter.js';
import { withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { createWebEchoHost } from './support/web-echo-host.ts';
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { renderSurfaceToCanvas, drawSurfaceCell, cellMetrics, cellRect, backingSize,
  fitGrid, paintRowBackgrounds, FONT_STACK } from '../dist/web/canvas-presenter.js';
import { mountJimBrowser } from '../dist/web/mount-jim-browser.js';

function recorder() {
  const calls = [];
  const ctx = {
    set fillStyle(v) {
      calls.push(['style', v]);
    },
    fillRect: (...a) => calls.push(['rect', ...a]),
    fillText: (...a) => calls.push(['text', ...a]),
  };
  return { ctx, calls };
}

describe('browser canvas presenter cells', () => {
  it('prefers packed RGB over ColorRef and keeps ColorRef as the fallback', () => {
    const { ctx, calls } = recorder();
    drawSurfaceCell(
      ctx,
      { char: 'a', fg: '#111111', bg: '#222222', fgRGB: [1, 2, 3], bgRGB: [4, 5, 6] },
      0,
      0,
    );
    assert.deepEqual(
      calls.filter((c) => c[0] === 'style').map((c) => c[1]),
      ['rgb(4, 5, 6)', 'rgb(1, 2, 3)'],
    );
    const fallback = recorder();
    drawSurfaceCell(fallback.ctx, { char: 'a', fg: '#111111', bg: { hex: '#222222' } }, 0, 0);
    assert.deepEqual(
      fallback.calls.filter((c) => c[0] === 'style').map((c) => c[1]),
      ['#222222', '#111111'],
    );
  });

  it('underlines space and ordinary cells without drawing a glyph for spaces', () => {
    const space = recorder();
    drawSurfaceCell(space.ctx, { char: ' ', fgRGB: [9, 9, 9], modifiers: ['underline'] }, 2, 1);
    assert.equal(space.calls.filter((c) => c[0] === 'text').length, 0);
    assert.deepEqual(space.calls.filter((c) => c[0] === 'rect'), [
      ['rect', 2 * cellMetrics(1).cellWDev, 17 + 17 - 2, cellMetrics(1).cellWDev, 1],
    ]);
    const letter = recorder();
    drawSurfaceCell(letter.ctx, { char: 'x', modifiers: ['underline'] }, 0, 0);
    assert.equal(letter.calls.filter((c) => c[0] === 'text').length, 1);
    assert.equal(letter.calls.filter((c) => c[0] === 'rect').length, 1);
    const plain = recorder();
    drawSurfaceCell(plain.ctx, { char: ' ' }, 0, 0);
    assert.equal(plain.calls.length, 0);
  });
});

describe('whole-pixel cell metrics', () => {
  for (const dpr of [1, 2, 1.5]) {
    it(`snaps the cell to whole device pixels at dpr ${dpr}`, () => {
      const m = cellMetrics(dpr);
      assert.ok(Number.isInteger(m.cellWDev) && Number.isInteger(m.cellHDev));
      assert.equal(m.cellW * dpr, m.cellWDev);
      assert.equal(m.cellH * dpr, m.cellHDev);
      const { width, height } = backingSize(100, 30, m);
      assert.equal(width, 100 * m.cellWDev);
      assert.equal(height, 30 * m.cellHDev);
      assert.ok(Number.isInteger(width) && Number.isInteger(height));
    });

    it(`leaves no gap or overlap between adjacent cells at dpr ${dpr}`, () => {
      const m = cellMetrics(dpr);
      for (let col = 0; col < 200; col += 1) {
        const a = cellRect(col, 3, m);
        const b = cellRect(col + 1, 3, m);
        assert.ok(Number.isInteger(a.x) && Number.isInteger(a.y));
        assert.equal(a.x + a.w, b.x, `column ${col} meets column ${col + 1}`);
        const below = cellRect(col, 4, m);
        assert.equal(a.y + a.h, below.y);
      }
      assert.deepEqual(cellRect(5, 0, m, 4), { x: 5 * m.cellWDev, y: 0, w: 4 * m.cellWDev, h: m.cellHDev });
    });

    it(`fits no more columns than the viewport holds at dpr ${dpr}`, () => {
      const m = cellMetrics(dpr);
      for (const css of [1000, 1279, 1440, 1536]) {
        const { columns } = fitGrid(css, 700, m);
        assert.ok(columns * m.cellWDev <= Math.floor(css * dpr));
        assert.ok((columns + 1) * m.cellWDev > Math.round(css * dpr) - 0.5);
        const { width } = backingSize(columns, 10, m, css, 700);
        assert.equal(width, Math.floor(css * dpr), 'the canvas fills the viewport without exceeding it');
      }
    });
  }

  it('never exceeds the viewport at dpr 1.5 and 1003 CSS px', () => {
    const m = cellMetrics(1.5);
    const { columns, rows } = fitGrid(1003, 611, m);
    const { width, height } = backingSize(columns, rows, m, 1003, 611);
    assert.ok(width <= 1003 * 1.5, `width ${width} exceeds 1504.5`);
    assert.ok(height <= 611 * 1.5, `height ${height} exceeds 916.5`);
    assert.deepEqual([width, height], [1504, 916]);
  });

  it('merges equal row backgrounds into one rectangle', () => {
    const calls = [];
    const ctx = { set fillStyle(v) { calls.push(['style', v]); }, fillRect: (...a) => calls.push(['rect', ...a]) };
    const cells = ['#fff', '#fff', '#fff', '#000', undefined, '#fff'].map((bg) => ({ char: ' ', bg }));
    const surface = { width: cells.length, get: (c) => cells[c] };
    const m = cellMetrics(2);
    paintRowBackgrounds(ctx, surface, 0, m);
    assert.deepEqual(calls.filter((c) => c[0] === 'rect'), [
      ['rect', 0, 0, 3 * m.cellWDev, m.cellHDev],
      ['rect', 3 * m.cellWDev, 0, m.cellWDev, m.cellHDev],
      ['rect', 5 * m.cellWDev, 0, m.cellWDev, m.cellHDev],
    ]);
  });

  it('uses an explicit monospace font stack', () => {
    assert.match(FONT_STACK, /Menlo/);
    assert.match(FONT_STACK, /monospace$/);
  });
});

describe('canvas sizing against the viewport', () => {
  function fakeCanvas(hostW, hostH) {
    return {
      style: {},
      width: 0,
      height: 0,
      parentElement: { clientWidth: hostW, clientHeight: hostH },
      getContext: () => ({ setTransform() {}, fillRect() {}, fillText() {} }),
    };
  }
  const surface = { width: 40, height: 16, get: () => ({ char: ' ' }) };

  let savedWindow;
  beforeEach(() => {
    savedWindow = globalThis.window;
  });
  afterEach(() => {
    globalThis.window = savedWindow;
  });

  it('fills a large viewport 1:1 in device pixels', () => {
    globalThis.window = { devicePixelRatio: 2 };
    const canvas = fakeCanvas(1000, 700);
    renderSurfaceToCanvas(surface, canvas);
    assert.deepEqual([canvas.width, canvas.height], [2000, 1400]);
    assert.deepEqual([canvas.style.width, canvas.style.height], ['1000px', '700px']);
  });

  it('gives an oversized minimum grid its own CSS box instead of scaling it', () => {
    globalThis.window = { devicePixelRatio: 2 };
    const canvas = fakeCanvas(300, 200);
    renderSurfaceToCanvas(surface, canvas);
    const m = cellMetrics(2);
    assert.equal(canvas.width, 40 * m.cellWDev);
    assert.equal(canvas.style.width, `${canvas.width / 2}px`);
    assert.equal(canvas.style.height, `${canvas.height / 2}px`);
  });
});

describe('browser mount layout and painting', () => {
  const globals = ['window', 'document', 'ResizeObserver'];
  const descriptors = new Map(globals.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  afterEach(() => {
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
  });

  it('keeps the insert cursor visible on a packed space without drawing a glyph', () => {
    const { canvas } = installFakeDom();
    const calls = [];
    const context = canvas.getContext('2d');
    context.fillText = (text) => calls.push(text);
    context.moveTo = (x, y) => calls.push([x, y]);
    context.lineTo = (x, y) => calls.push([x, y]);
    context.stroke = () => calls.push(context.strokeStyle);
    canvas.getContext = () => context;
    const frame = createSurface(1, 1);
    assert.ok(isPackedSurface(frame));
    frame.set(0, 0, { char: ' ', modifiers: ['underline'], fgRGB: [50, 80, 120] });
    const presenter = createBrowserPresenter(canvas);
    try {
      presenter.paint(frame);
      assert.deepEqual(calls, [[0, 15], [8.4, 15], 'rgb(50,80,120)']);
    } finally {
      presenter.dispose();
    }
  });

  for (const ratio of [1, 2]) {
    it(`paints 100 × 20 cells synchronously at DPR ${ratio}`, () => {
      const dom = installFakeDom();
      globalThis.window.devicePixelRatio = ratio;
      const handle = mountJimBrowser(dom.container, {
        echoAuthority: withEchoReceiptLog(createWebEchoHost()),
        files: {},
      });
      try {
        // Each cell background starts at its own grid origin. The full-frame clear shares (0,0).
        assert.deepEqual([dom.ctxCalls.columns.size, dom.ctxCalls.rows.size], [100, 20]);
        assert.deepEqual([dom.canvas.width, dom.canvas.height], [840 * ratio, 340 * ratio]);
      } finally {
        handle.stop();
      }
    });
  }

  it('replaces the loading placeholder and focuses the input when the canvas gains focus', () => {
    const dom = installFakeDom();
    const handle = mountJimBrowser(dom.container, {
      echoAuthority: withEchoReceiptLog(createWebEchoHost()),
      files: {},
    });
    try {
      assert.equal(dom.container.children.includes('Loading'), false);
      assert.equal(dom.container.children[0], dom.canvas);
      dom.listeners.get('focus')();
      assert.equal(dom.textarea.focused, true);
    } finally {
      handle.stop();
    }
  });

  it('can stop before the first nonzero layout and ignores queued work', () => {
    const dom = installFakeDom();
    dom.container.clientWidth = 0;
    dom.container.clientHeight = 0;
    const handle = mountJimBrowser(dom.container, {
      echoAuthority: withEchoReceiptLog(createWebEchoHost()),
      files: {},
    });
    handle.stop();
    const fills = dom.ctxCalls.fills;
    dom.container.clientWidth = 840;
    dom.container.clientHeight = 340;
    dom.observers[0].cb();
    handle.paint();
    assert.equal(dom.ctxCalls.fills, fills);
    assert.equal(dom.textarea.removed, true);
    assert.equal(dom.keys.size + dom.listeners.size, 0);
    assert.deepEqual(dom.observers[0].observing, []);
  });

  for (const [source, data] of [
    ['paste', { clipboardData: { getData: () => 'x' } }],
    ['compositionend', { data: 'x' }],
    ['input', { data: 'x', inputType: 'insertText' }],
  ]) {
    it(`does not execute a one-character ${source} as a normal-mode delete`, async () => {
      const dom = installFakeDom();
      const changes = [];
      const path = '/workspace/a.txt';
      const host = createWebEchoHost((file, content) => changes.push([file, content]));
      const handle = mountJimBrowser(dom.container, {
        echoAuthority: withEchoReceiptLog(host),
        files: { [path]: { content: 'hi' } },
        initialFile: path,
      });
      try {
        await new Promise(setImmediate);
        const { send } = dom;
        if (source === 'compositionend') send('compositionstart', {});
        send(source, data);
        await new Promise(setImmediate);
        assert.deepEqual(changes, []);
        send('keydown', { key: 'x' });
        await new Promise(setImmediate);
        assert.deepEqual(changes, [[path, 'i']]);
      } finally {
        handle.stop();
      }
    });
  }

  for (const text of ['東京', 'a\nb', 'a\tb', 'line\n']) {
    it(`opens the initial file and submits ${JSON.stringify(text)} once to Echo in insert mode`, async () => {
      const dom = installFakeDom();
      const changes = [];
      const path = '/workspace/a.txt';
      const host = createWebEchoHost((file, content) => changes.push([file, content]));
      const handle = mountJimBrowser(dom.container, {
        echoAuthority: withEchoReceiptLog(host),
        files: { [path]: { content: 'hi' } },
        initialFile: path,
      });
      try {
        await new Promise(setImmediate);
        const { send } = dom;
        send('keydown', { key: 'i' });
        if (text === '東京') {
          send('compositionstart', {});
          send('keydown', { key: 'x', isComposing: true });
          send('compositionend', { data: text });
          send('input', { data: text, inputType: 'insertCompositionText' });
        } else {
          const clipboardData = { getData: (type) => type === 'text/plain' ? text : '' };
          assert.equal(send('paste', { clipboardData }), false);
          send('input', { data: text, inputType: 'insertFromPaste' });
        }
        await new Promise(setImmediate);
        assert.deepEqual(changes, [[path, text + 'hi']]);
      } finally {
        handle.stop();
      }
    });
  }

  it('sizes from layout dimensions, follows resizes, and stop releases observation', async () => {
    const dom = installFakeDom();
    const handle = mountJimBrowser(dom.container, {
      echoAuthority: withEchoReceiptLog(createWebEchoHost()),
      files: { '/workspace/a.txt': { content: 'hi' } },
      initialFile: '/workspace/a.txt',
    });
    await new Promise((r) => setTimeout(r, 20));
    const [observer] = dom.observers;
    assert.deepEqual(observer.observing, [dom.container]);
    const before = dom.ctxCalls.fills;
    dom.container.clientWidth = 1680;
    dom.container.clientHeight = 680;
    observer.cb();
    assert.ok(dom.ctxCalls.fills > before, 'a changed layout repaints');
    const afterResize = dom.ctxCalls.fills;
    observer.cb();
    assert.ok(dom.ctxCalls.fills > afterResize, 'a same-grid resize still repaints at the new box');
    const afterRepaint = dom.ctxCalls.fills;
    handle.stop();
    assert.deepEqual(observer.observing, []);
    dom.container.clientWidth = 400;
    observer.cb();
    assert.equal(dom.ctxCalls.fills, afterRepaint, 'no updates after stop');
  });

  it('repaints at the new scale when the device-pixel ratio changes but the grid does not', async () => {
    const dom = installFakeDom();
    const queries = [];
    globalThis.window.matchMedia = (q) => {
      const entry = { q, listeners: new Set() };
      queries.push(entry);
      return {
        addEventListener: (_t, f) => entry.listeners.add(f),
        removeEventListener: (_t, f) => entry.listeners.delete(f),
      };
    };
    const handle = mountJimBrowser(dom.container, {
      echoAuthority: withEchoReceiptLog(createWebEchoHost()),
      files: { '/workspace/a.txt': { content: 'hi' } },
      initialFile: '/workspace/a.txt',
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(queries.length, 1);
    assert.match(queries[0].q, /resolution: 1dppx/);
    const before = dom.ctxCalls.fills;
    for (const f of [...queries[0].listeners]) f();
    assert.ok(dom.ctxCalls.fills > before, 'a dpr change repaints even when the grid is unchanged');
    assert.equal(queries[0].listeners.size, 0, 'the spent query is released');
    assert.equal(queries.length, 2, 'a fresh query watches the current ratio');
    const [queued] = queries[1].listeners;
    handle.stop();
    assert.equal(queries[1].listeners.size, 0, 'stop releases the watch');
    queued();
    assert.equal(queries.length, 2, 'a queued scale change cannot restart observation after stop');
  });

  it('keeps one grid record across the resize and dpr watchers', async () => {
    const dom = installFakeDom();
    const queries = [];
    globalThis.window.matchMedia = () => {
      const listeners = new Set();
      queries.push(listeners);
      return { addEventListener: (_t, f) => listeners.add(f), removeEventListener: (_t, f) => listeners.delete(f) };
    };
    const handle = mountJimBrowser(dom.container, {
      echoAuthority: withEchoReceiptLog(createWebEchoHost()),
      files: { '/workspace/a.txt': { content: 'hi' } },
      initialFile: '/workspace/a.txt',
    });
    await new Promise((r) => setTimeout(r, 20));
    const [observer] = dom.observers;
    // The dpr watcher sees a new grid first, then the box returns to the original size.
    dom.container.clientWidth = 1680;
    for (const f of [...queries[0]]) f();
    dom.container.clientWidth = 840;
    const before = dom.ctxCalls.fills;
    observer.cb();
    assert.ok(dom.ctxCalls.fills > before, 'the observer compares against the grid the dpr watcher recorded');
    assert.equal(dom.canvas.width, dom.container.clientWidth, 'the model followed the box back to the original grid');
    handle.stop();
  });

  for (const [name, keys] of [
    ['confirmed quit', [{ key: 'q' }, { key: 'y' }]],
    ['force quit', [...':q!'].map(key => ({ key })).concat({ key: 'Enter' })],
    ['Ctrl-C', [{ key: 'c', ctrlKey: true }]],
  ]) {
    it(name + ' releases the mounted browser and rejects further input', async () => {
      const dom = installFakeDom();
      const cancelled = [];
      const dprListeners = new Set();
      window.cancelAnimationFrame = id => cancelled.push(id);
      window.matchMedia = () => ({
        addEventListener: (_, fn) => dprListeners.add(fn),
        removeEventListener: (_, fn) => dprListeners.delete(fn),
      });
      const edits = [];
      const file = '/workspace/a.txt';
      const handle = mountJimBrowser(dom.container, {
        echoAuthority: withEchoReceiptLog(createWebEchoHost((_, text) => edits.push(text))),
        files: { [file]: { content: 'hi' } }, initialFile: file,
        onChange: name === 'Ctrl-C' ? () => {} : undefined,
      });
      await new Promise(setImmediate);
      assert.ok(dom.keys.size);
      assert.equal(dprListeners.size, 1);
      for (const event of keys) dom.send('keydown', event);
      dom.send('keydown', { key: 'x' });
      await new Promise(setImmediate);
      assert.deepEqual(edits, []);
      assert.equal(await handle.refreshFile(file, 'ignored'), 'stopped');
      assert.equal(dom.keys.size, 0);
      assert.equal(dom.listeners.size, 0);
      assert.equal(dom.textarea.removed, true);
      assert.deepEqual(dom.observers[0].observing, []);
      const { fills } = dom.ctxCalls;
      handle.paint();
      dom.observers[0].cb();
      assert.equal(dom.ctxCalls.fills, fills);
      handle.stop();
      assert.equal(dprListeners.size, 0);
      assert.deepEqual(cancelled, [1]);
    });
  }

  it('dismissing quit leaves the browser editable', async () => {
    const dom = installFakeDom();
    const edits = [];
    const file = '/workspace/a.txt';
    const handle = mountJimBrowser(dom.container, {
      echoAuthority: withEchoReceiptLog(createWebEchoHost((_, text) => edits.push(text))),
      files: { [file]: { content: 'hi' } }, initialFile: file,
    });
    await new Promise(setImmediate);
    for (const key of ['q', 'Escape', 'x']) dom.send('keydown', { key });
    await new Promise(setImmediate);
    assert.deepEqual(edits, ['i']);
    handle.stop();
  });

  it('leaves the canvas alone when an update does not change the model', async () => {
    const dom = installFakeDom();
    const handle = mountJimBrowser(dom.container, {
      echoAuthority: withEchoReceiptLog(createWebEchoHost()),
      files: { '/workspace/a.txt': { content: 'hi' } },
    });
    await new Promise((r) => setTimeout(r, 20));
    const press = (key) => dom.send('keydown', { key });
    const before = dom.ctxCalls.fills;
    press('F13');
    assert.equal(dom.ctxCalls.fills, before, 'an ignored key repaints nothing');
    dom.container.clientWidth = 1260;
    dom.observers[0].cb();
    assert.ok(dom.ctxCalls.fills > before, 'a changed model still draws');
    handle.stop();
  });

  it('explicit paint always draws', async () => {
    const dom = installFakeDom();
    const handle = mountJimBrowser(dom.container, {
      echoAuthority: withEchoReceiptLog(createWebEchoHost()),
      files: { '/workspace/a.txt': { content: 'hi' } },
    });
    await new Promise((r) => setTimeout(r, 20));
    const before = dom.ctxCalls.fills;
    handle.paint();
    assert.ok(dom.ctxCalls.fills > before);
    handle.stop();
  });
});
