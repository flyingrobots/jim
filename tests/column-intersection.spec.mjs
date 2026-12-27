import assert from 'node:assert/strict';
import test from 'node:test';
import { importDist } from '../spec/dist-helpers.mjs';

const titleScene = await importDist('ui', 'title-scene.js');

test('column top cap intersection', () => {

  const column = {
    kind: 'column',
    position: [0, 1, 0], // y is height/2
    radius: 1,
    footprintRadius: 1,
    height: 2,
    color: [255, 255, 255],
    reflectivity: 0.5,
  };

  // Look straight down at the top cap
  const origin = [0, 5, 0];
  const ray = [0, -1, 0];

  const hit = titleScene.nearestTitleSceneObjectHit(origin, ray, [column]);

  assert.ok(hit != null, 'Ray should hit the column top cap');
  assert.equal(hit.object, column);
  // The distance should be from y=5 to y=2, so distance=3
  assert.equal(hit.distance, 3);
  assert.deepEqual(hit.normal, [0, 1, 0], 'Normal should point straight up');
});

test('column bottom cap intersection', () => {

  const column = {
    kind: 'column',
    position: [0, 1, 0],
    radius: 1,
    footprintRadius: 1,
    height: 2,
    color: [255, 255, 255],
    reflectivity: 0.5,
  };

  // Look straight up at the bottom cap
  const origin = [0, -1, 0];
  const ray = [0, 1, 0];

  const hit = titleScene.nearestTitleSceneObjectHit(origin, ray, [column]);

  assert.ok(hit != null, 'Ray should hit the column bottom cap');
  assert.equal(hit.object, column);
  // The distance should be from y=-1 to y=0, so distance=1
  assert.equal(hit.distance, 1);
  assert.deepEqual(hit.normal, [0, -1, 0], 'Normal should point straight down');
});

test('column cap intersections are anchored to object vertical position', () => {
  const column = {
    kind: 'column',
    position: [0, 10, 0],
    radius: 1,
    footprintRadius: 1,
    height: 2,
    color: [255, 255, 255],
    reflectivity: 0.5,
  };

  const topHit = titleScene.nearestTitleSceneObjectHit([0, 13, 0], [0, -1, 0], [column]);
  const bottomHit = titleScene.nearestTitleSceneObjectHit([0, 7, 0], [0, 1, 0], [column]);

  assert.ok(topHit != null);
  assert.equal(topHit.distance, 2);
  assert.deepEqual(topHit.normal, [0, 1, 0]);
  assert.ok(bottomHit != null);
  assert.equal(bottomHit.distance, 2);
  assert.deepEqual(bottomHit.normal, [0, -1, 0]);
});

test('column side intersections respect object vertical range', () => {
  const column = {
    kind: 'column',
    position: [0, 10, 0],
    radius: 1,
    footprintRadius: 1,
    height: 2,
    color: [255, 255, 255],
    reflectivity: 0.5,
  };

  const hit = titleScene.nearestTitleSceneObjectHit([2, 10, 0], [-1, 0, 0], [column]);

  assert.ok(hit != null);
  assert.equal(hit.distance, 1);
  assert.deepEqual(hit.normal, [1, 0, 0]);
});
