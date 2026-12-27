import assert from "node:assert/strict";
import test from "node:test";
import { createTitleModuleLoader } from "./title-screen-helpers.mjs";

for (const failures of [0, 1, 2]) {
  test(`title setup shares success after ${failures} failures`, async () => {
    const modules = {};
    const errors = Array.from({ length: failures }, () => new Error("setup"));
    let attempts = 0;
    const load = createTitleModuleLoader(async () => {
      const error = errors[attempts++];
      if (error) throw error;
      return modules;
    });

    for (const error of errors) {
      const failed = load();
      assert.equal(load(), failed);
      await assert.rejects(failed, (reason) => reason === error);
    }

    const pending = load();
    assert.equal(load(), pending);
    assert.equal(await pending, modules);
    assert.equal(load(), pending);
    assert.equal(attempts, failures + 1);
  });
}
