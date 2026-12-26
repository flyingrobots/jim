import assert from "node:assert/strict";
import test from "node:test";
import { importDist } from "./dist-helpers.mjs";

const BACKGROUND = [0, 0, 0];
const FLOOR_COLOR = [200, 100, 40];
const FADE_DISTANCE = 4;
// The camera sits 2 units above the floor and looks straight down, so the
// floor hit is at distance 2. The documented fade is (1 - d / fade)^2, which
// is (1 - 2 / 4)^2 = 0.25 here: partial visibility.
const ORIGIN = [0, 2, 0];
const DOWN = [0, -1, 0];
const EXPECTED_VISIBILITY = 0.25;
const SINGLE_FADE = FLOOR_COLOR.map((channel) => Math.round(channel * EXPECTED_VISIBILITY));
const NEUTRAL_EFFECTS = {
  shadowMultiplier: 1,
  contactShadowMultiplier: 1,
  causticStrength: 0,
};
const NO_CAUSTIC = [0, 0, 0];

async function partialFloorFixture() {
  const environmentModule = await importDist("ui", "title-scene-environment.js");
  const environment = {
    background: BACKGROUND,
    floor: {
      kind: environmentModule.TITLE_SCENE_FLOOR_KIND.Solid,
      light: FLOOR_COLOR,
      fadeDistance: FADE_DISTANCE,
    },
  };
  const colors = { surface: BACKGROUND, floorDark: BACKGROUND, floorLight: FLOOR_COLOR };
  const hit = environmentModule.nearestTitleEnvironmentSurfaceHit(ORIGIN, DOWN, environment, colors);
  return { environment, hit };
}

test("floor hits carry the unfaded floor colour and their visibility", async () => {
  const { hit } = await partialFloorFixture();

  assert.ok(hit != null);
  assert.equal(hit.visibility, EXPECTED_VISIBILITY);
  assert.deepEqual(hit.color, FLOOR_COLOR);
});

test("environment shading applies the floor fade exactly once", async () => {
  const shading = await importDist("ui", "title-environment-shading.js");
  const { hit } = await partialFloorFixture();

  assert.deepEqual(
    shading.titleEnvironmentLitColor(BACKGROUND, hit, NEUTRAL_EFFECTS, NO_CAUSTIC),
    SINGLE_FADE,
  );
});

test("floor reflections apply the floor fade exactly once", async () => {
  const optics = await importDist("ui", "title-screen-optics.js");
  const { environment } = await partialFloorFixture();
  const colors = {
    accent: [0, 0, 0],
    info: [0, 0, 0],
    success: [0, 0, 0],
    ink: [0, 0, 0],
    muted: [0, 0, 0],
    surface: BACKGROUND,
    floorDark: BACKGROUND,
    floorLight: FLOOR_COLOR,
    spotlight: [0, 0, 0],
  };
  const reflected = optics.reflectedEnvironmentColor({
    point: ORIGIN,
    ray: DOWN,
    colors,
    objects: [],
    time: 0,
    environment,
    lightDirection: [0, 1, 0],
    spotlight: optics.titleSceneSpotlightAt([0, 4, 2], [0, 0, 0], colors.spotlight),
  });
  const surfaceReflectionTint = 0.72;

  assert.deepEqual(
    reflected,
    SINGLE_FADE.map((channel) => Math.round(channel * surfaceReflectionTint)),
  );
});
