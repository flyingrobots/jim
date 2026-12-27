import assert from "node:assert/strict";
import test from "node:test";
import { importDist } from "./dist-helpers.mjs";

test("title allocation facts contract accepts a Braille posture report", async () => {
  const factsModule = await importDist("ui", "title-allocation-facts.js");
  const titleModule = await importDist("ui", "title-screen.js");

  const facts = factsModule.createTitleRayAllocationFacts({
    sceneName: "sphere.jedit-scene",
    sceneSource: "built-in",
    braillePhaseCount: 1,
    width: 24,
    height: 10,
    renderMode: titleModule.TITLE_RENDER_MODE.Braille,
    warmupFrames: 2,
    measuredFrames: 4,
    posture: factsModule.TITLE_RAY_ALLOCATION_POSTURE.Unmeasured,
    retainedHeapDeltaBytes: 0,
    notes: ["instrumentation unavailable"],
  });

  assert.deepEqual(facts, {
    renderer: "title-braille-full",
    sceneName: "sphere.jedit-scene",
    sceneSource: "built-in",
    braillePhaseCount: 1,
    width: 24,
    height: 10,
    renderMode: titleModule.TITLE_RENDER_MODE.Braille,
    warmupFrames: 2,
    measuredFrames: 4,
    posture: factsModule.TITLE_RAY_ALLOCATION_POSTURE.Unmeasured,
    retainedHeapDeltaBytes: 0,
    notes: ["instrumentation unavailable"],
  });
});

test("title allocation facts contract rejects impossible dimensions and frames", async () => {
  const factsModule = await importDist("ui", "title-allocation-facts.js");
  const titleModule = await importDist("ui", "title-screen.js");

  assert.throws(
    () =>
      factsModule.createTitleRayAllocationFacts({
        width: 0,
        height: 10,
        renderMode: titleModule.TITLE_RENDER_MODE.Braille,
        warmupFrames: 0,
        measuredFrames: 1,
        posture: factsModule.TITLE_RAY_ALLOCATION_POSTURE.Unmeasured,
      }),
    /width must be a positive integer/,
  );
  assert.throws(
    () =>
      factsModule.createTitleRayAllocationFacts({
        width: 10,
        height: 10,
        renderMode: titleModule.TITLE_RENDER_MODE.Braille,
        warmupFrames: 0,
        measuredFrames: 0,
        posture: factsModule.TITLE_RAY_ALLOCATION_POSTURE.Unmeasured,
      }),
    /measuredFrames must be a positive integer/,
  );
  assert.throws(
    () =>
      factsModule.createTitleRayAllocationFacts({
        width: 10,
        height: 10,
        renderMode: titleModule.TITLE_RENDER_MODE.Ascii,
        warmupFrames: 0,
        measuredFrames: 1,
        posture: factsModule.TITLE_RAY_ALLOCATION_POSTURE.Unmeasured,
      }),
    /only support Braille mode/,
  );
});

async function postureFacts(posture, measurements = {}) {
  const factsModule = await importDist("ui", "title-allocation-facts.js");
  return factsModule.createTitleRayAllocationFacts({
    sceneName: "sphere.jedit-scene",
    sceneSource: "built-in",
    braillePhaseCount: 1,
    width: 16,
    height: 6,
    renderMode: "braille",
    warmupFrames: 1,
    measuredFrames: 2,
    posture: factsModule.TITLE_RAY_ALLOCATION_POSTURE[posture],
    ...measurements,
  });
}

test("title allocation facts reject postures their measurements do not support", async () => {
  const unsupported = [
    ["Unmeasured", { allocatedBytes: 0 }],
    ["Unmeasured", { allocationEvents: 0 }],
    ["Unmeasured", { retainedHeapDeltaBytes: 64 }],
    ["Allocating", {}],
    ["Allocating", { retainedHeapDeltaBytes: 0 }],
    ["BoundedAfterWarmup", {}],
    ["BoundedAfterWarmup", { retainedHeapDeltaBytes: 0 }],
    ["BoundedAfterWarmup", { retainedHeapDeltaBytes: 0, allocatedBytes: 512 }],
    ["BoundedAfterWarmup", { retainedHeapDeltaBytes: 64, allocatedBytes: 512, allocationEvents: 4 }],
    ["ZeroHotLoop", {}],
    ["ZeroHotLoop", { retainedHeapDeltaBytes: 0 }],
    ["ZeroHotLoop", { allocatedBytes: 0 }],
    ["ZeroHotLoop", { allocatedBytes: 0, allocationEvents: 1 }],
    ["ZeroHotLoop", { allocatedBytes: 8, allocationEvents: 0 }],
  ];
  for (const [posture, measurements] of unsupported) {
    await assert.rejects(
      postureFacts(posture, measurements),
      /title allocation posture .* is not supported by its measurements/,
      `${posture} ${JSON.stringify(measurements)}`,
    );
  }
});

test("title allocation facts transport each supported posture as its documented JSON value", async () => {
  const supported = [
    ["Unmeasured", {}, "unmeasured"],
    ["Unmeasured", { retainedHeapDeltaBytes: 0 }, "unmeasured"],
    ["Allocating", { retainedHeapDeltaBytes: 64 }, "allocating"],
    ["Allocating", { allocatedBytes: 512, allocationEvents: 4 }, "allocating"],
    [
      "BoundedAfterWarmup",
      { retainedHeapDeltaBytes: 0, allocatedBytes: 512, allocationEvents: 4 },
      "bounded-after-warmup",
    ],
    ["ZeroHotLoop", { allocatedBytes: 0, allocationEvents: 0 }, "zero-hot-loop"],
  ];
  for (const [posture, measurements, wireValue] of supported) {
    const facts = await postureFacts(posture, measurements);
    const transported = JSON.parse(JSON.stringify(facts));

    assert.equal(transported.posture, wireValue);
    assert.deepEqual(transported, facts);
  }
});

test("allocation facts require an identified workload", async () => {
  for (const invalid of [
    { sceneName: undefined },
    { sceneName: " " },
    { sceneSource: "other" },
    { braillePhaseCount: undefined },
    { braillePhaseCount: 3 },
  ]) {
    await assert.rejects(postureFacts("Unmeasured", invalid), RangeError);
  }
});
