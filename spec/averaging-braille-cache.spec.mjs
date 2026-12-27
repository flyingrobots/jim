import assert from "node:assert/strict";
import test from "node:test";
import { importDist } from "./dist-helpers.mjs";

test("Braille sample cache reuses inactive temporal phase samples", async () => {
  const brailleCanvas = await importDist("ui", "averaging-braille-canvas.js");
  const cache = brailleCanvas.createBrailleSampleCache(1, 1);

  brailleCanvas.averagingBrailleCanvas(1, 1, litSample, 0, {
    sampleCache: cache,
  });

  const stats = brailleCanvas.createBrailleSampleFrameStats();
  const shaderCalls = { count: 0 };
  const surface = brailleCanvas.averagingBrailleCanvas(
    1,
    1,
    () => {
      shaderCalls.count += 1;
      return litSample();
    },
    0,
    {
      sampleCache: cache,
      stats,
      traceBudget: {
        phase: 0,
        phaseCount: 2,
      },
    },
  );

  assert.equal(shaderCalls.count, 4);
  assert.equal(stats.totalSamples, 8);
  assert.equal(stats.tracedSamples, 4);
  assert.equal(stats.reusedSamples, 4);
  assert.equal(stats.activeSamples, 8);
  assert.equal(surface.get(0, 0).char, String.fromCodePoint(0x28ff));
});

test("Braille temporal phase count four traces two dots after cache warmup", async () => {
  const brailleCanvas = await importDist("ui", "averaging-braille-canvas.js");
  const cache = brailleCanvas.createBrailleSampleCache(1, 1);

  brailleCanvas.averagingBrailleCanvas(1, 1, litSample, 0, {
    sampleCache: cache,
  });

  const stats = brailleCanvas.createBrailleSampleFrameStats();
  const shaderCalls = { count: 0 };
  brailleCanvas.averagingBrailleCanvas(
    1,
    1,
    () => {
      shaderCalls.count += 1;
      return litSample();
    },
    0,
    {
      sampleCache: cache,
      stats,
      traceBudget: {
        phase: 1,
        phaseCount: 4,
      },
    },
  );

  assert.equal(shaderCalls.count, 2);
  assert.equal(stats.tracedSamples, 2);
  assert.equal(stats.reusedSamples, 6);
});

test("Braille temporal phase count eight traces one dot after cache warmup", async () => {
  const brailleCanvas = await importDist("ui", "averaging-braille-canvas.js");
  const cache = brailleCanvas.createBrailleSampleCache(1, 1);

  brailleCanvas.averagingBrailleCanvas(1, 1, litSample, 0, {
    sampleCache: cache,
  });

  const stats = brailleCanvas.createBrailleSampleFrameStats();
  const shaderCalls = { count: 0 };
  brailleCanvas.averagingBrailleCanvas(
    1,
    1,
    () => {
      shaderCalls.count += 1;
      return litSample();
    },
    0,
    {
      sampleCache: cache,
      stats,
      traceBudget: {
        phase: 1,
        phaseCount: 8,
      },
    },
  );

  assert.equal(shaderCalls.count, 1);
  assert.equal(stats.tracedSamples, 1);
  assert.equal(stats.reusedSamples, 7);
});

test("Braille sample cache resets when render dimensions change", async () => {
  const brailleCanvas = await importDist("ui", "averaging-braille-canvas.js");
  const cache = brailleCanvas.createBrailleSampleCache(1, 1);

  brailleCanvas.averagingBrailleCanvas(1, 1, litSample, 0, {
    sampleCache: cache,
  });

  const stats = brailleCanvas.createBrailleSampleFrameStats();
  const shaderCalls = { count: 0 };
  brailleCanvas.averagingBrailleCanvas(
    2,
    1,
    () => {
      shaderCalls.count += 1;
      return litSample();
    },
    0,
    {
      sampleCache: cache,
      stats,
      traceBudget: {
        phase: 0,
        phaseCount: 2,
      },
    },
  );

  assert.equal(shaderCalls.count, 16);
  assert.equal(stats.totalSamples, 16);
  assert.equal(stats.tracedSamples, 16);
  assert.equal(stats.reusedSamples, 0);
});

test("Braille sample stats include ray pressure from traced and reused samples", async () => {
  const brailleCanvas = await importDist("ui", "averaging-braille-canvas.js");
  const cache = brailleCanvas.createBrailleSampleCache(1, 1);

  brailleCanvas.averagingBrailleCanvas(1, 1, pressureSample, 0, {
    sampleCache: cache,
  });

  const stats = brailleCanvas.createBrailleSampleFrameStats();
  brailleCanvas.averagingBrailleCanvas(1, 1, pressureSample, 0, {
    sampleCache: cache,
    stats,
    traceBudget: {
      phase: 0,
      phaseCount: 2,
    },
  });

  assert.equal(stats.rayCount, 16);
  assert.equal(stats.rayIntersectionCount, 8);
  assert.equal(brailleCanvas.brailleSampleRayPressureRatio(stats), 0.5);
});

function litSample() {
  return {
    on: true,
    fgRGB: [200, 210, 220],
    bgRGB: [0, 0, 0],
  };
}

function pressureSample() {
  return {
    ...litSample(),
    rayCount: 2,
    rayIntersectionCount: 1,
  };
}

const invalidCacheSizes = [
  [-1, -1],
  [-1, 0],
  [1, -1],
  [0.5, 1],
  [1, 0.1],
  [NaN, 1],
  [1, Infinity],
  [Number.MAX_SAFE_INTEGER, 1],
];
const cacheError = { name: "RangeError", message: /Braille cache/ };

for (const [width, height] of invalidCacheSizes) {
  const size = `${width} by ${height}`;

  test(`Braille cache rejects creation at ${size}`, async () => {
    const api = await importDist("ui", "averaging-braille-canvas.js");
    assert.throws(() => api.createBrailleSampleCache(width, height), cacheError);
  });

  test(`Braille cache preserves warm samples on rejected resize to ${size}`, async () => {
    const api = await importDist("ui", "averaging-braille-canvas.js");
    const sampleCache = api.createBrailleSampleCache(1, 1);
    api.averagingBrailleCanvas(1, 1, litSample, 0, { sampleCache });
    const { samples } = sampleCache;

    assert.throws(
      () => api.averagingBrailleCanvas(width, height, litSample, 0, { sampleCache }),
      cacheError,
    );
    assert.equal(sampleCache.width, 1);
    assert.equal(sampleCache.height, 1);
    assert.equal(sampleCache.samples, samples);
    assert.deepEqual(samples[0], litSample());
  });
}

test("Braille cache rejects the first cell count requiring 2^32 samples", async () => {
  const api = await importDist("ui", "averaging-braille-canvas.js");
  assert.throws(() => api.createBrailleSampleCache(2 ** 29, 1), cacheError);
});

test("Braille cache empties on a zero axis and repopulates on resize", async () => {
  const api = await importDist("ui", "averaging-braille-canvas.js");
  const sampleCache = api.createBrailleSampleCache(0, 2);
  assert.equal(sampleCache.samples.length, 0);
  api.averagingBrailleCanvas(1, 1, litSample, 0, { sampleCache });
  assert.equal(sampleCache.samples.length, 8);
  api.averagingBrailleCanvas(2, 0, litSample, 0, { sampleCache });
  assert.deepEqual(sampleCache, { width: 2, height: 0, samples: [] });
  api.averagingBrailleCanvas(2, 1, litSample, 0, { sampleCache });
  assert.equal(sampleCache.samples.length, 16);
  assert.deepEqual(sampleCache.samples[15], litSample());
});

for (const [width, height] of [[1.5, 1], [1, 1.5], [-1, -1], [0, -1]]) {
  test(`Braille canvas rejects invalid ${width} by ${height} even when cache dimensions match`, async () => {
    const api = await importDist("ui", "averaging-braille-canvas.js");
    const sampleCache = { width, height, samples: [] };
    const shader = () => assert.fail("invalid cache dimensions reached the shader");
    assert.throws(
      () => api.averagingBrailleCanvas(width, height, shader, 0, { sampleCache }),
      cacheError,
    );
  });
}
