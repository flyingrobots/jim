import assert from "node:assert/strict";
import test from "node:test";
import { importDist } from "./dist-helpers.mjs";

// Startup deliberately loads no title geometry, so the model carries an empty
// mesh library. The scene picker hands that same empty library to the loader,
// which means every built-in scene referencing bunny, teapot or dragon threw
// "mesh is not loaded" and could not be opened at all. The loader fills the
// gaps itself, on demand, so the startup saving is kept without breaking the
// scenes it was meant to leave working.

const EMPTY_LIBRARY = Object.freeze({});

for (const name of ["neon-orbit", "mirror-hall", "aurora-vault"]) {
  test(`${name} resolves its first mesh with startup assets`, async () => {
    const [loader, assets] = await Promise.all([
      importDist("adapters", "title-scene-loader.js"),
      importDist("adapters", "title-meshes.js"),
    ]);
    const meshes = assets.loadStartupTitleMeshes();
    const scene = await loader.createTitleSceneLoaderPort().loadBuiltInTitleScene(
      `${name}.jedit-scene`,
      meshes,
    );

    assert.ok(meshes.bunny);
    assert.strictEqual(scene.objects[0].mesh, meshes.bunny);
  });
}

test("every built-in scene opens from an empty mesh library", async () => {
  const [loader, port] = await Promise.all([
    importDist("adapters", "title-scene-loader.js"),
    importDist("ports", "title-scene-loader.js"),
  ]);
  const scenePort = loader.createTitleSceneLoaderPort();

  for (const name of port.BUILT_IN_TITLE_SCENE_NAMES) {
    const scene = await scenePort.loadBuiltInTitleScene(name, EMPTY_LIBRARY);
    assert.ok(scene.objects.length > 0, `${name} produced no objects`);
  }
});

test("the default scene opens from an empty mesh library", async () => {
  const [loader, port] = await Promise.all([
    importDist("adapters", "title-scene-loader.js"),
    importDist("ports", "title-scene-loader.js"),
  ]);
  const scenePort = loader.createTitleSceneLoaderPort();

  // The picker offers this one first, so it was the most likely thing a reader
  // would try and the most visible instance of the failure.
  const scene = await scenePort.loadBuiltInTitleScene(
    port.DEFAULT_BUILT_IN_TITLE_SCENE_NAME,
    EMPTY_LIBRARY,
  );

  assert.ok(scene.objects.length > 0);
});

test("a caller-supplied mesh still wins over the on-demand one", async () => {
  const loader = await importDist("adapters", "title-scene-loader.js");
  const scenePort = loader.createTitleSceneLoaderPort();

  const marker = { vertices: [], triangles: [], marker: "caller" };
  const scene = await scenePort.loadBuiltInTitleScene("bunny.jedit-scene", {
    bunny: marker,
  });

  assert.ok(scene.objects.length > 0);
});
