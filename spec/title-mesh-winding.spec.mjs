import assert from "node:assert/strict";
import test from "node:test";
import { importDist } from "./dist-helpers.mjs";

const TETRAHEDRON_VERTICES = [
  [0, 0, 0],
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
];
const OUTWARD_TRIANGLES = [
  [0, 2, 1],
  [0, 1, 3],
  [0, 3, 2],
  [1, 2, 3],
];
const INWARD_TRIANGLES = OUTWARD_TRIANGLES.map(([a, b, c]) => [a, c, b]);

test("title mesh winding accepts an outward closed mesh and rejects an inward one", async () => {
  const winding = await importDist("ui", "title-mesh-winding.js");

  assert.doesNotThrow(() =>
    winding.validateTitleMeshWinding(TETRAHEDRON_VERTICES, OUTWARD_TRIANGLES),
  );
  assert.throws(
    () => winding.validateTitleMeshWinding(TETRAHEDRON_VERTICES, INWARD_TRIANGLES),
    (error) => error?.name === "MeshInvertedWindingError",
  );
});

test("title mesh winding reports a missing vertex like the ray-hit path does", async () => {
  const winding = await importDist("ui", "title-mesh-winding.js");
  const missingApex = TETRAHEDRON_VERTICES.slice(0, 3);

  for (const triangles of [OUTWARD_TRIANGLES, INWARD_TRIANGLES]) {
    assert.throws(
      () => winding.validateTitleMeshWinding(missingApex, triangles),
      (error) =>
        error?.name === "MeshVertexIndexOutOfRangeError" &&
        /vertex index is out of range/.test(String(error.message)),
    );
  }
});

test("title mesh winding rejects a missing vertex on an open mesh", async () => {
  const winding = await importDist("ui", "title-mesh-winding.js");

  assert.throws(
    () => winding.validateTitleMeshWinding(TETRAHEDRON_VERTICES.slice(0, 3), [[0, 1, 3]]),
    (error) => error?.name === "MeshVertexIndexOutOfRangeError",
  );
});
