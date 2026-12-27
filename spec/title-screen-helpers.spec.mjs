import assert from "node:assert/strict";
import test from "node:test";
import { createDistBuilder } from "./dist-helpers.mjs";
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

for (const titleFirst of [true, false]) {
  const first = titleFirst ? "title" : "build";
  test(`title retries a shared compiler failure with ${first} first`, async () => {
    const failure = new Error("compiler unavailable");
    let attempts = 0;
    const { build } = createDistBuilder(() => {
      if (++attempts === 1) throw failure;
    });
    const load = createTitleModuleLoader(build);
    const callers = titleFirst ? [load, build] : [build, load];

    const pending = callers.map((request) => request());
    for (const request of pending) {
      await assert.rejects(request, (reason) => reason === failure);
    }
    assert.equal(attempts, 1);

    const retry = load();
    assert.equal(load(), retry);
    await Promise.all([retry, build()]);
    assert.equal(load(), retry);
    await build();
    assert.equal(attempts, 2);
  });
}

test("late compiler rejection preserves a newer synchronous build", async () => {
  const failure = new Error("async attempt failed");
  let attempts = 0;
  const { build, buildSync } = createDistBuilder(() => {
    if (++attempts === 2) throw failure;
  });

  const pending = build();
  buildSync();
  await assert.rejects(pending, (reason) => reason === failure);
  await build();
  assert.equal(attempts, 2);
});
