import assert from "node:assert/strict";
import test from "node:test";
import { runBoundedNode } from "./bounded-child.mjs";

const SHORT_TIMEOUT_MS = 300;
const HANG_FOREVER = "setInterval(() => {}, 1000);";

test("bounded node child reports its deadline when it stalls", () => {
  const started = Date.now();
  assert.throws(
    () => runBoundedNode(["-e", HANG_FOREVER], { timeoutMs: SHORT_TIMEOUT_MS }),
    /child process timed out after 300 ms/,
  );
  assert.ok(Date.now() - started < SHORT_TIMEOUT_MS * 20);
});

test("bounded node child returns a completed child's output", () => {
  const result = runBoundedNode(["-e", "process.stdout.write('done')"], {
    timeoutMs: SHORT_TIMEOUT_MS * 10,
  });

  assert.equal(result.status, 0);
  assert.equal(result.stdout, "done");
});
