import assert from "node:assert/strict";
import test from "node:test";
import { importDist } from "./dist-helpers.mjs";

const UNIT_RAY = [0, 0, -1];
const SCALED_RAY = [0, 0, -2];
const HIT_TOLERANCE = 1e-12;

async function sphereFixture() {
  const loader = await importDist("adapters", "title-scene-loader.js");
  const titleScene = await importDist("ui", "title-scene.js");
  const hit = await importDist("ui", "title-scene-hit.js");
  const scene = loader.parseTitleSceneJson(
    {
      objects: [
        {
          kind: titleScene.TITLE_SCENE_SHAPE_KIND.Sphere,
          position: [0, 0, 0],
          radius: 1,
          color: [120, 220, 255],
          reflectivity: 0,
        },
      ],
    },
    {},
  );
  return { hit, sphere: scene.objects[0] };
}

function pointAt(origin, ray, distance) {
  return origin.map((value, axis) => value + ray[axis] * distance);
}

function assertNearPoint(actual, expected) {
  actual.forEach((value, axis) => {
    assert.ok(
      Math.abs(value - expected[axis]) <= HIT_TOLERANCE,
      `axis ${axis}: ${value} != ${expected[axis]}`,
    );
  });
}

test("unit and scaled title rays hit a sphere at the same world point", async () => {
  const { hit, sphere } = await sphereFixture();
  const origin = [0, 0, 5];
  const unit = hit.titleSceneObjectHit(origin, UNIT_RAY, sphere);
  const scaled = hit.titleSceneObjectHit(origin, SCALED_RAY, sphere);

  assert.ok(unit != null && scaled != null);
  assert.equal(unit.distance, 4);
  assert.equal(scaled.distance, 2);
  assertNearPoint(pointAt(origin, UNIT_RAY, unit.distance), [0, 0, 1]);
  assertNearPoint(pointAt(origin, SCALED_RAY, scaled.distance), [0, 0, 1]);
});

test("scaled title rays from inside a sphere hit its far side", async () => {
  const { hit, sphere } = await sphereFixture();
  const origin = [0, 0, 0];
  const scaled = hit.titleSceneObjectHit(origin, SCALED_RAY, sphere);

  assert.ok(scaled != null);
  assert.equal(scaled.distance, 0.5);
  assertNearPoint(pointAt(origin, SCALED_RAY, scaled.distance), [0, 0, -1]);
});

test("scaled title rays that pass beside a sphere miss it", async () => {
  const { hit, sphere } = await sphereFixture();

  assert.equal(hit.titleSceneObjectHit([0, 5, 5], SCALED_RAY, sphere), undefined);
});
