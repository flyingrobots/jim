import assert from "node:assert/strict";
import test from "node:test";
import { createSpringState, springStep } from "@flyingrobots/bijou-tui";
import { importDist } from "./dist-helpers.mjs";

const FRAME_SECONDS = 1 / 60;
// Critical damping with stiffness 170 and mass 1 gives an angular frequency
// of sqrt(170) ~ 13 rad/s. Settling needs both the offset and the velocity
// under the 0.001 precision, which the analytic response reaches near 1.07 s.
const MAX_SETTLE_SECONDS = 1.2;

test("startup drawer spring declares critical damping", async () => {
  const animation = await importDist("adapters", "workspace-animation-commands.js");
  const spring = animation.STARTUP_FILE_DRAWER_SPRING;

  assert.equal(animation.STARTUP_FILE_DRAWER_DAMPING_RATIO, 1);
  assert.equal(
    spring.damping / (2 * Math.sqrt(spring.stiffness * spring.mass)),
    animation.STARTUP_FILE_DRAWER_DAMPING_RATIO,
  );
});

test("startup drawer spring opens without overshoot and settles within 1.2 seconds", async () => {
  const animation = await importDist("adapters", "workspace-animation-commands.js");
  const spring = animation.STARTUP_FILE_DRAWER_SPRING;
  let state = createSpringState(0);
  let previous = state.value;
  let elapsed = 0;
  while (!state.done && elapsed < MAX_SETTLE_SECONDS * 2) {
    state = springStep(state, 1, spring, FRAME_SECONDS);
    elapsed += FRAME_SECONDS;
    assert.ok(state.value <= 1 + spring.precision, `overshoot at ${elapsed}s: ${state.value}`);
    assert.ok(state.value >= previous, `reversed at ${elapsed}s`);
    previous = state.value;
  }

  assert.equal(state.done, true);
  assert.ok(elapsed <= MAX_SETTLE_SECONDS, `settled after ${elapsed}s`);
  assert.equal(state.value, 1);
});
