import { spawnSync } from "node:child_process";

const TIMEOUT_ERROR_CODE = "ETIMEDOUT";
const TIMEOUT_KILL_SIGNAL = "SIGKILL";

// Runs a Node child with a hard deadline. A stalled child is killed at the
// deadline and the caller's test fails with the deadline in its message,
// instead of waiting for the surrounding job to time out.
export function runBoundedNode(nodeArgs, { timeoutMs, ...options }) {
  const result = spawnSync(process.execPath, nodeArgs, {
    encoding: "utf8",
    ...options,
    timeout: timeoutMs,
    killSignal: TIMEOUT_KILL_SIGNAL,
  });
  if (result.error?.code === TIMEOUT_ERROR_CODE) {
    throw new Error(
      `child process timed out after ${timeoutMs} ms: node ${nodeArgs.join(" ")}`,
    );
  }
  return result;
}
