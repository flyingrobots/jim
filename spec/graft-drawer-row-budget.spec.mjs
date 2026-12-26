import assert from 'node:assert/strict';
import test from 'node:test';
import { importDist } from './dist-helpers.mjs';

function baseDrawerModel(graftInfo) {
  return { editor: {}, graftInfo, graftLoading: false, graftSelectedIndex: 0 };
}

test('Graft drawer never returns more lines than its row budget', async () => {
  const { renderGraftDrawerLines } = await importDist('ui', 'graft-drawer.js');
  const info = {
    path: '/repo/a.txt',
    relativePath: 'a.txt',
    projectionSource: 'live-buffer',
    projectionPosture: 'current',
    outlineItems: Array.from({ length: 10 }, (_e, i) => ({ kind: 'function', name: `item${i}`, startLine: i })),
    changeLines: ['one', 'two', 'three'],
  };
  const views = {
    loaded: baseDrawerModel(info),
    loading: { ...baseDrawerModel(undefined), graftLoading: true },
    empty: { ...baseDrawerModel(undefined), editor: undefined },
  };
  for (const [name, model] of Object.entries(views)) {
    for (const height of [0, 1, 2, 3, 5]) {
      const lines = renderGraftDrawerLines(model, 40, height);
      assert.ok(lines.length <= height, `${name} at height ${height} returned ${lines.length} lines`);
    }
  }
  assert.ok(renderGraftDrawerLines(views.loaded, 40, 30).some((line) => line.includes('item0')));
});
