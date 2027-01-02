# Measure a guarded terminal session

A witness driver calls `measureTerminal` with a frozen PTY trial, a run description, a deadline signal and its frame oracle. The result sink receives one JSON-compatible `jim-terminal-metrics/1` record, including on refusal. The default sink in the calibration test keeps the record in memory. Persist evidence only through a guard-accounted writer. See the [guard setup](../jim-scale-guard/README.md).

## Drive the terminal

1. Declare every expected phase in execution order, including opening, warmups and positioning. Pass the plan through `withMetricSchedule(plan, phases)` before freezing it. An absent, additional, reordered or missed event prevents a valid report. Create one clock with `monotonic()` and pass its `now` to the sampler. The epoch is the decimal value from `process.hrtime.bigint()`. Every timestamp in the session is an integer nanosecond offset from that epoch.
2. Supply the independent, complete first frame to `driver.opening` and select cold import or reopen. Timing starts immediately before the guard releases its PTY exec gate. Record the actual OS cache state, whether the process is fresh and whether the Jim cache is empty.
3. In `onFrame`, call `session.submit({phase, input, frame}, intendedNs)`. An `OracleFrame` takes the exact success bytes and an optional complete refusal response. Include terminal line endings and applicable status or mode bytes. A partial prefix remains pending. Unexpected bytes, surplus output and a refused frame stop the positive session. A gesture submitted while another is pending records a missed slot. A false Node stream return records backpressure on the accepted write. Call `session.done()` only after the last expected frame. Use the shutdown phase for the terminal's final marker and check the guard's separate quiescent exit.
4. A driver that needs a second bounded in-memory observer can use `inspectBytes(bytes, observedNs)`. It receives a copy at the PTY boundary. Derive counts or compare evidence in the callback. Terminal bytes stay out of the timing ledger. Native protocol replies that the CLI does not render need an independent observer.
5. For a reopen, provide independently witnessed source-read start and end times from the same clock and the bytes verified. Both timestamps must fall within the restart interval. Missing coverage invalidates the session. The output retains the full wall time through the verified frame.

The ledger preserves all attempts in intended order, the physical dispatch, completion, disposition and scheduling delay. Per-phase distributions use nearest rank over successful events. `calibrate` checks a fixed sample count and the slowest intended-to-frame time in each declared calibration class. Product policy consumes the raw series and applies its own frozen requirements.

## Account for Darwin RSS

`DarwinSampler` reads the owned PTY process group at the requested interval. Its series contains the beginning and end of each process-table sweep and the per-PID bytes. Darwin reports these resident sizes in KiB. A sweep across multiple processes has skew. Its sum is descriptive. The lower bound uses individual observed peaks and validated simultaneous samples. The one-process case is simultaneous by construction.

The exit-time adapter supports an audited Node CLI that spawns one native, non-forking host through Node's asynchronous child-process API. Verify this topology for the exact CLI, imported code and native release before using it. Stage the complete audited application in dedicated runtime directories outside the writable volume. Include imported modules, package resolution metadata, dependencies, measurement entry and native host. Use canonical paths and real copies. The adapter rejects symlinks, multiply linked files and overlapping roots. A standalone native executable may be an additional file root. Keep the staged files in exclusive custody. The audited source must resolve all application imports inside these roots. The system libraries and Node installation are part of the reference toolchain.

Record the reviewed `runtimeDigest` returned by `sealRuntime(runtimeRoots)` (the `digest` field). In a fresh directory on the guarded volume call `DarwinWaitFiles.fresh(directory, {cliPath, cliSha256, hostPath, hostSha256, runtimeRoots, runtimeDigest})`. The adapter checks the two file hashes and recursive content digest. It binds file identities and the observer preload to the manifest, rechecks them under guard before releasing the process, and rechecks after exit before certifying the memory ledger. Call `instrument([process.execPath, cliPath, ...args])` and include its argv and environment in the manifest **before freezing**. Pass the same accounting instance to `DarwinSampler`.

Darwin's time utility waits for the CLI to exit and reports its maximum RSS in bytes. A Node preload observes child lifecycle events, checks the exact host path and successful exit, and reads `getrusage(RUSAGE_CHILDREN)` on the CLI's exit. On Darwin arm64, this counter is the maximum RSS in bytes for the single waited host. The time wrapper and harness are outside the workload. Node loads the observer into the measured CLI, so its overhead is included. The existing native binary executes at its original path. The two private files contain PID and kernel usage records. Each run needs new paths.

An additional child, missing wait, absent or changed artifact, unsupported FFI, incomplete census or contradictory sample prevents a passing upper bound. For other topologies, supply independent complete lifecycle accounting or use `noLifetimes()` and retain an unqualified upper bound. Polling alone cannot detect a descendant that lives entirely between sweeps. The sum of the complete high-water marks may exceed the simultaneous peak. A lower bound above 512 MiB fails. A straddling interval is unqualified. The reported scratch and log peaks are the maxima observed by the guard. Scratch counts non-log generated bytes, including retained evidence and allocated image blocks.

## Reproduce the controls

Run `node --test spec/jim-metrics.spec.mjs`. The portable cases use deterministic clocks. Darwin also runs a read-only delayed-byte PTY control. For the additional kernel exit controls, create a private directory with an empty `evidence` directory, a mounted 8 MiB HFS+ image at `mount`, and its UDRW backing file at `control.dmg`, using the guard setup above. Run the suite with `JIM_METRICS_CALIBRATION_ROOT` set to the canonical path of that private directory. The positive control executes one native cat child. The negative adds a short-lived child and requires an unqualified result. Retain the reported bounds and guard digest, then detach your quiescent image.

For example, run the read-only smoke with `node --test --test-name-pattern='guarded raw PTY' spec/jim-metrics.spec.mjs`. With the private calibration image mounted, run the positive, extra-child and changed-runtime cases together:

```sh
JIM_METRICS_CALIBRATION_ROOT="$calibration_root" node --test --test-name-pattern='guarded two-process' spec/jim-metrics.spec.mjs
```

In one two-process control, dispatch occurred at 175,365,583 ns and the delayed final byte arrived at 237,449,666 ns. The toggle took 62,084,083 ns. The same receipt supplied these fields.

```json
{
  "version": "jim-terminal-metrics/1",
  "digest": "c760d0dc83f8f7099aed6ffb396795257d623926a13a1cfad11fe39b9628343f",
  "expectedPhases": ["cold-import", "toggle"],
  "valid": true,
  "memory": {
    "lowerBytes": 65126400,
    "upperBytes": 66715648,
    "coverage": "within"
  }
}
```

These are selected fields from a disposable calibration. Replacing the transitive delay module before admission denied the run with zero frames. Changing the module at exit preserved the frame observations and left the memory upper bound unqualified.

A separate control observed 1,654,784 resident bytes for host PID 55299. The exit counter for that same sole waited child reported 1,589,248 bytes. Its upper bound is `null` and its coverage is `incomplete`. The process table records a PID's lifetime across exec. This trace does not identify which executable image owned the pages at sampling time. Preserve such runs when reporting calibration results.
