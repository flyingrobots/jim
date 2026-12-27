import assert from "node:assert/strict";
import { runBoundedNode } from "./bounded-child.mjs";
import test from "node:test";
import { ensureDistBuiltSync, REPO_ROOT } from "./dist-helpers.mjs";

const PROFILE_SCRIPT = "scripts/title-scene-profile.mjs";
const SPHERE_SCENE = "sphere.jedit-scene";
const PROFILE_WIDTH = "24";
const PROFILE_HEIGHT = "10";
const PROFILE_FRAMES = "2";
const PREBUILT_DIST_ENV = "JEDIT_DIST_PREBUILT";
const PREBUILT_DIST_ENABLED = "1";
// A profile run takes a few seconds; the deadline leaves room for slow CI
// runners while still failing well before the surrounding job's timeout.
const PROFILE_TIMEOUT_MS = 120_000;

test("profile defaults to Continuum Gate without an explicit scene", () => {
  ensureDistBuiltSync();
  const result = runProfile([
    "--json",
    "--width",
    PROFILE_WIDTH,
    "--height",
    PROFILE_HEIGHT,
    "--frames",
    "1",
    "--warmup",
    "0",
  ]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).scene.name, "continuum-gate.jedit-scene");
});

test("title-scene profile CLI emits JSON timing and sample facts", () => {
  ensureDistBuiltSync();
  const result = runProfile([
    "--json",
    "--scene",
    SPHERE_SCENE,
    "--theme",
    "graphite",
    "--render-mode",
    "ascii",
    "--width",
    PROFILE_WIDTH,
    "--height",
    PROFILE_HEIGHT,
    "--frames",
    PROFILE_FRAMES,
    "--warmup",
    "0",
  ]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);

  assert.equal(report.scene.name, SPHERE_SCENE);
  assert.equal(report.scene.objects, 1);
  assert.equal(report.render.mode, "ascii");
  assert.equal(report.render.width, Number(PROFILE_WIDTH));
  assert.equal(report.render.height, Number(PROFILE_HEIGHT));
  assert.equal(report.render.frames, Number(PROFILE_FRAMES));
  assert.equal(report.render.primarySamplesPerFrame, 960);
  assert.equal(report.render.totalPrimarySamples, 1920);
  assert.ok(report.timing.avgMs >= 0);
  assert.ok(report.timing.maxMs >= report.timing.minMs);
  assert.ok(report.checksum > 0);
});

test("title-scene profile CLI emits a plain report", () => {
  ensureDistBuiltSync();
  const result = runProfile([
    "--scene",
    SPHERE_SCENE,
    "--width",
    PROFILE_WIDTH,
    "--height",
    PROFILE_HEIGHT,
    "--frames",
    "1",
    "--warmup",
    "0",
  ]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /jedit title scene profile/);
  assert.match(result.stdout, /scene sphere\.jedit-scene/);
  assert.match(result.stdout, /samples\/frame/);
});

test("title-scene profile CLI reports temporal Braille sampling facts", () => {
  ensureDistBuiltSync();
  const result = runProfile([
    "--json",
    "--scene",
    SPHERE_SCENE,
    "--theme",
    "graphite",
    "--render-mode",
    "braille",
    "--width",
    PROFILE_WIDTH,
    "--height",
    PROFILE_HEIGHT,
    "--frames",
    PROFILE_FRAMES,
    "--warmup",
    "1",
    "--braille-phase-count",
    "8",
  ]);

  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);

  assert.equal(report.sampling.braillePhaseCount, 8);
  assert.equal(report.sampling.tracedSamplesPerFrame, 240);
  assert.equal(report.sampling.reusedSamplesPerFrame, 1680);
  assert.equal(report.sampling.coldMissSamples, 0);
  assert.ok(report.sampling.rayCount > 0);
  assert.ok(report.sampling.rayIntersectionCount >= 0);
  assert.ok(report.sampling.rayPressureRatio >= 0);
  assert.equal(report.allocation.posture, "unmeasured");
  assert.match(report.allocation.notes.join("\n"), /--expose-gc/);
});

test("title-scene profile CLI witnesses allocation posture with exposed GC", () => {
  ensureDistBuiltSync();
  const result = runProfile([
    "--json",
    "--theme",
    "graphite",
    "--render-mode",
    "braille",
    "--width",
    "16",
    "--height",
    "6",
    "--frames",
    "1",
    "--warmup",
    "1",
  ], { exposeGc: true });

  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);

  assert.equal(report.scene.name, "continuum-gate.jedit-scene");
  assert.equal(report.allocation.renderer, "title-braille-full");
  assert.equal(report.allocation.width, 16);
  assert.equal(report.allocation.height, 6);
  assert.equal(report.allocation.renderMode, "braille");
  assert.equal(report.allocation.warmupFrames, 1);
  assert.equal(report.allocation.measuredFrames, 1);
  assert.ok(["allocating", "unmeasured"].includes(
    report.allocation.posture,
  ));
  assert.notEqual(report.allocation.posture, "bounded-after-warmup");
  assert.equal(typeof report.allocation.retainedHeapDeltaBytes, "number");
  assert.equal(report.allocation.allocatedBytes, undefined);
  assert.equal(report.allocation.allocationEvents, undefined);
  assert.match(report.allocation.notes.join("\n"), /forced GC/);
});

test("title allocation witness does not promote zero retained heap delta", async () => {
  ensureDistBuiltSync();
  const witness = await import("../scripts/title-scene-allocation-witness.mjs");

  const runtime = fakeAllocationRuntime([1000, 1000]);
  const measurement = witness.startTitleAllocationMeasurement(runtime);
  const facts = witness.finishTitleAllocationMeasurement(
    allocationWitnessOptions(),
    measurement,
    runtime,
  );

  assert.equal(facts.posture, "unmeasured");
  assert.equal(facts.retainedHeapDeltaBytes, 0);
  assert.equal(facts.allocatedBytes, undefined);
  assert.equal(facts.allocationEvents, undefined);
  assert.match(facts.notes.join("\n"), /allocation events remain unmeasured/);
});

test("title allocation witness reports retained heap growth as allocating", async () => {
  ensureDistBuiltSync();
  const witness = await import("../scripts/title-scene-allocation-witness.mjs");

  const runtime = fakeAllocationRuntime([1000, 1250]);
  const measurement = witness.startTitleAllocationMeasurement(runtime);
  const facts = witness.finishTitleAllocationMeasurement(
    allocationWitnessOptions(),
    measurement,
    runtime,
  );

  assert.equal(facts.posture, "allocating");
  assert.equal(facts.retainedHeapDeltaBytes, 250);
  assert.equal(facts.allocatedBytes, undefined);
  assert.equal(facts.allocationEvents, undefined);
});

function runProfile(args, options = {}) {
  const nodeArgs = options.exposeGc
    ? ["--expose-gc", PROFILE_SCRIPT, ...args]
    : [PROFILE_SCRIPT, ...args];
  return runBoundedNode(nodeArgs, {
    timeoutMs: PROFILE_TIMEOUT_MS,
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      [PREBUILT_DIST_ENV]: PREBUILT_DIST_ENABLED,
    },
  });
}

function allocationWitnessOptions() {
  return {
    sceneName: SPHERE_SCENE,
    sceneSource: "built-in",
    width: 16,
    height: 6,
    renderMode: "braille",
    warmupFrames: 1,
    frames: 1,
  };
}

function fakeAllocationRuntime(heapValues) {
  let heapIndex = 0;
  return {
    collectGarbage() {},
    heapUsed() {
      const value = heapValues[heapIndex] ?? heapValues.at(-1);
      heapIndex += 1;
      return value;
    },
  };
}

for (const exposeGc of [false, true]) {
  for (const [scene, source, name] of [
    [undefined, "built-in", "continuum-gate.jedit-scene"],
    [SPHERE_SCENE, "built-in", SPHERE_SCENE],
    ["scenes/sphere.jedit-scene", "file", SPHERE_SCENE],
  ]) {
    for (const phases of [undefined, 1, 2, 4, 8]) {
      test(`allocation for ${scene ?? "default"} phases=${phases ?? "default"} GC=${exposeGc}`, () => {
        ensureDistBuiltSync();
        const result = runProfile([
          "--json", "--render-mode", "braille",
          "--width", PROFILE_WIDTH, "--height", PROFILE_HEIGHT,
          "--warmup", "1", "--frames", PROFILE_FRAMES,
          ...(scene ? ["--scene", scene] : []),
          ...(phases ? ["--braille-phase-count", String(phases)] : []),
        ], { exposeGc });
        assert.equal(result.status, 0, result.stderr);
        const { allocation, sampling, timing, render } = JSON.parse(result.stdout);
        assert.ok(timing.avgMs >= 0);
        assert.equal(allocation.sceneName, name);
        assert.equal(allocation.sceneSource, source);
        assert.equal(allocation.braillePhaseCount, phases ?? 1);
        assert.equal(typeof allocation.retainedHeapDeltaBytes === "number", exposeGc);
        const reused = sampling?.reusedSamplesPerFrame ?? 0;
        assert.equal(reused, render.primarySamplesPerFrame * (1 - 1 / (phases ?? 1)));
        assert.equal(allocation.renderer, reused ? "title-braille-sampled" : "title-braille-full");
      });
    }
  }
}
