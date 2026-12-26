import assert from "node:assert/strict";
import test from "node:test";
import { importDist } from "./dist-helpers.mjs";

const REPRESENTATIVE_RGB = [
  [0, 0, 0],
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [255, 255, 255],
  [18, 52, 86],
];

test("logo ink cache key names an 8-bit red, green, blue channel layout", async () => {
  const palette = await importDist("ui", "jim-logo-palette.js");

  assert.deepEqual(palette.JIM_LOGO_INK_KEY_LAYOUT, {
    channelBits: 8,
    redShift: 16,
    greenShift: 8,
    blueShift: 0,
  });
  assert.equal(palette.jimLogoInkCacheKey([0x12, 0x34, 0x56]), 0x123456);
  assert.equal(palette.jimLogoInkCacheKey([255, 255, 255]), 0xffffff);
});

test("logo ink cache keys stay distinct and the cache keeps per-colour rendering", async () => {
  const palette = await importDist("ui", "jim-logo-palette.js");
  const themes = await importDist("ui", "jedit-themes.js");
  const theme = themes.availableJeditThemes()[0];
  const keys = REPRESENTATIVE_RGB.map((rgb) => palette.jimLogoInkCacheKey(rgb));
  assert.equal(new Set(keys).size, REPRESENTATIVE_RGB.length);

  const cachedInk = palette.themeLogoInk(theme);
  for (const rgb of REPRESENTATIVE_RGB) {
    const uncached = palette.themeLogoInk(theme)(rgb);
    assert.deepEqual(cachedInk(rgb), uncached);
    assert.deepEqual(cachedInk(rgb), uncached);
  }
});
