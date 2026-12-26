import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createSurface, isPackedSurface } from '@flyingrobots/bijou';
import { createBrowserPresenter } from '../dist/web/bijou-presenter.js';

function canvasTrace(clientWidth, clientHeight) {
  const fills = [];
  let scale = 1;
  const ctx = {
    setTransform(x) { scale = x; },
    fillRect(x, y, w, h) {
      fills.push([x * scale, y * scale, w * scale, h * scale, this.fillStyle]);
    },
  };
  const canvas = { parentElement: { clientWidth, clientHeight }, style: {}, getContext: () => ctx };
  function colorAt(x, y) {
    const fill = fills.findLast(([left, top, w, h]) => x >= left && y >= top && x < left + w && y < top + h);
    return fill?.[4];
  }
  return { canvas, colorAt };
}

for (const dpr of [1, 2]) {
  for (const [width, height] of [[840, 356], [848, 340]]) {
    it(`covers the ${width} × ${height} frame behind the packed grid at DPR ${dpr}`, () => {
      const previous = globalThis.window;
      globalThis.window = { devicePixelRatio: dpr };
      try {
        const surface = createSurface(100, 20);
        assert.ok(isPackedSurface(surface));
        surface.set(0, 0, { char: ' ', bgRGB: [1, 2, 3] });
        const { canvas, colorAt } = canvasTrace(width, height);
        const presenter = createBrowserPresenter(canvas);
        presenter.paint(surface);
        presenter.dispose();
        assert.deepEqual([canvas.width, canvas.height], [width * dpr, height * dpr]);
        assert.equal(colorAt(canvas.width - 1, canvas.height - 1), '#070a12');
        assert.equal(colorAt(0, 0), 'rgb(1,2,3)');
      } finally {
        if (previous === undefined) delete globalThis.window;
        else globalThis.window = previous;
      }
    });
  }
}
