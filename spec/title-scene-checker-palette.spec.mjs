import assert from "node:assert/strict";
import test from "node:test";
import { importDist } from "./dist-helpers.mjs";

const NOON = 12;
const INTEGER_SEEDS = [0, 1, 2, 3, 4, 5, 6, 7, -1, -6, 42, 1_000_003];

async function floorAt(seed) {
  const environment = await importDist("ui", "title-scene-environment.js");
  const floor = {
    kind: environment.TITLE_SCENE_FLOOR_KIND.Grid,
    dark: [0, 0, 0],
    light: [255, 255, 255],
  };
  return environment.titleSceneDayNightEnvironmentAtHour({ floor }, seed, NOON).floor;
}

test("integer scene seeds select a stable checker palette per seed", async () => {
  for (const seed of INTEGER_SEEDS) {
    assert.deepEqual(await floorAt(seed), await floorAt(seed));
  }
});

test("integer scene seeds vary the checker palette across seeds", async () => {
  const palettes = new Set();
  for (const seed of INTEGER_SEEDS) {
    const floor = await floorAt(seed);
    palettes.add(JSON.stringify([floor.dark, floor.light]));
  }

  assert.ok(palettes.size >= 6, `only ${palettes.size} palettes from integer seeds`);
  assert.notDeepEqual(await floorAt(1), await floorAt(2));
});

test("scene seeds in [0, 1) keep their existing checker palette", async () => {
  assert.deepEqual(await floorAt(0.5), await floorAt(3));
  assert.deepEqual(await floorAt(0), await floorAt(6));
});
