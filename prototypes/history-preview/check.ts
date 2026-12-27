import assert from 'node:assert/strict';
import { Scene, instant, drawer } from './scene.ts';
import { frame } from './frame.ts';
import { press } from './terminal.ts';

const sizes = [[100, 24], [76, 18], [48, 18], [24, 12]];
const trace: [string, number, string][] = [
  ['1', 2, 'hello world'], ['k', 3, 'hello'], ['k', 4, 'hello James'],
  ['G', 1, 'hello'], ['g', 1, 'hello'], ['g', 4, 'hello James'],
  ['j', 3, 'hello'], ['j', 2, 'hello world'],
];

function inspect(scene: Scene, width: number, height: number) {
  for (const [key, id, text] of trace) {
    press(scene, key);
    const lines = frame(scene, width, height);
    const screen = lines.join('\n');
    assert.equal(scene.pick, id);
    assert.equal(scene.live, 'hello James');
    assert.equal(scene.undo, 4);
    assert.equal(scene.rows.length, 4);
    assert.ok(screen.includes('› E' + id), screen);
    if (scene.preview) {
      assert.ok(screen.includes('PREVIEW S0' + id), screen);
      assert.ok(lines.some(line => line.split('│').shift()?.trim() ===
        (width >= 76 ? '1   ' : '') + text), screen);
    } else {
      assert.ok(!screen.includes('PREVIEW'));
      if (width >= 76) assert.ok(lines[2]?.includes('hello James'));
    }
  }
}

function cancel(scene: Scene, width: number, height: number) {
  for (const key of ['\t', '\x1b[Z', '\x1b']) {
    press(scene, key);
    const lines = frame(scene, width, height);
    assert.equal(scene.focus, key === '\x1b[Z');
    assert.equal(lines[0]?.includes('PREVIEW'), scene.focus && scene.preview);
    if (!scene.focus) assert.ok(lines[2]?.includes('hello James'));
  }
  assert.ok(!scene.opened);
  for (const key of ':history\r') press(scene, key);
  assert.ok(scene.opened && scene.focus);
}

function incomplete(width: number, height: number) {
  const scene = new Scene(instant);
  press(scene, '3');
  assert.deepEqual(scene.summary(), ['S09  outside', 'E7   outside', 'Unknown']);
  const before = structuredClone(scene.rows);
  for (const key of 'jk??\r\r') {
    press(scene, key);
    assert.ok(scene.focus && scene.opened);
    assert.deepEqual(scene.rows, before);
    assert.deepEqual([scene.live, scene.undo, scene.redo], ['hello again', 0, 0]);
    const screen = frame(scene, width, height).join('\n');
    assert.doesNotMatch(screen, /enter/i);
    assert.match(screen, /Restore unavailable/);
  }
}

for (const [width = 0, height = 0] of sizes) {
  for (const preview of [false, true]) {
    const scene = new Scene(preview ? instant : drawer);
    inspect(scene, width, height);
    cancel(scene, width, height);
  }
  incomplete(width, height);
}

for (const scenario of ['1', '2']) {
  const scene = new Scene(instant);
  press(scene, scenario);
  const previous = scenario === '1' ? 'hello James' : 'hello world';
  assert.equal(scene.live, previous);
  if (scenario === '2') assert.equal(scene.last.source, 3);
  const chosen = scene.pick;
  press(scene, '\r');
  const restored = scenario === '1' ? 'hello world' : 'hello';
  assert.equal(scene.live, restored);
  assert.deepEqual([scene.focus, scene.undo, scene.last.number, scene.last.source, scene.last.restored],
    [false, 5, 5, 0, chosen]);
  press(scene, 'u');
  assert.deepEqual([scene.live, scene.redo], [previous, 6]);
  press(scene, '\x12');
  assert.deepEqual([scene.live, scene.last.source], [restored, 6]);
}

for (const preview of [false, true]) {
  const scene = new Scene(preview ? instant : drawer);
  for (const key of 'u\x12jk?\x1bggG') {
    press(scene, key);
    assert.deepEqual([scene.rows.length, scene.live, scene.undo], [4, 'hello James', 4]);
  }
  for (const key of '1gg\r') press(scene, key);
  assert.deepEqual([scene.rows.length, scene.undo], [4, 4]);
  if (!preview) {
    press(scene, 'j');
    press(scene, '\r');
    assert.equal(scene.note, 'Preview reserved');
    assert.equal(scene.live, 'hello James');
  }
  for (const key of '1\tu') press(scene, key);
  assert.deepEqual([scene.live, scene.pick, scene.redo, scene.last.source], ['hello', 2, 5, 4]);
  press(scene, '\x12');
  assert.deepEqual([scene.live, scene.last.source, scene.undo], ['hello James', 5, 6]);
}
