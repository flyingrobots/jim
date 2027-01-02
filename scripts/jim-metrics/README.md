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

## Judge the frozen qualification

Use `new Qualification(source).judge()` from [qualification.ts](qualification.ts)
with a typed `QualificationSource` from the terminal witness. Provide
`productGuard` from [run.ts](run.ts) for product evidence. It recognizes
the exact live report emitted by `measureTerminal` with a validated frozen
product grant and audited CLI/native exit accounting. It checks that the
report remains unchanged and binds it to the frozen phase schedule,
runtime, and guard receipt. Treat the guard and witness adapters as trusted
inputs. A copied or decoded report is available for inspection and fixture
analysis. The `jim-terminal-qualification/1` JSON record retains the evidence,
trial and class distributions, refusals, and failure codes with their
locations. Keep raw records in guarded storage. Publish the redacted timings,
hashes, counts and outcomes after removing local paths and lease details.
The gate consumes timestamped frames and audited observations. A favorable
`valid` bit or precomputed percentile cannot release a trial.

### Freeze the reference and admit the runs

1. Verify the reference Apple M5 Pro Mac has 18 CPU cores, 64 GiB RAM and
   macOS 27.0.1 arm64. Use AC power with low-power mode off, Node 26.15.1
   and Rust 1.96.0. Assign one redacted machine ID and record the exact Jim
   revision, Echo pin, release, CLI and native host SHA-256 hashes and
   staged runtime digest. Evidence from a different configuration belongs
   in a separate control.
2. Build the locked native host with Cargo's standard release profile.
   Stage the verified binary at the unmodified CLI's expected path in an
   isolated run tree. Use the audited exit-time adapter above. Record the
   product grant, plan digest and artifact audit for each guarded launch.
   Take `beginNs` and `endNs` around each launch, including guard settlement,
   on the same machine monotonic clock as `monotonic()`. Freeze the policy
   and reference manifest before the first launch using the same clock.
   Keep the actual elapsed guard duration and explicit deadline outcome.
   Use one `runOrder` ordinal per size run, or 1 for the legacy control.
3. Use seed 951 and the streaming source oracle. Capture exact logical
   length, allocated bytes, regular-file status, generator version and
   distinct block count. Require a majority of blocks to be distinct and
   allocated bytes to cover the source length. Verify the original source
   digest after editing. Run the matched 64 MiB then 1 GiB in trials 1 and
   3, and 1 GiB then 64 MiB in trial 2. In each size run, finish the mixed
   session and reopen, the toggle history, the motion history, and the
   cadence session, reopen and overload control in that order. Use a new
   realm for each workload. Only that realm's cold checks reopen it.
4. Recheck the guard before every launch. Keep the default OS cache state
   and leave caches unflushed. Use a fresh terminal process at each reopen
   and time through the independently verified frame. Preserve the
   source-verification interval and bytes read inside the restart time.
   Measure corpus creation and oracle setup outside the key timings.

### Execute and score the fixed schedules

- **Mixed.** Use a fresh realm and five warm-up `l/h` pairs. Seek to the
  midpoint (original `N/2`), byte zero, original byte 8,191 adjusted for
  earlier deletions, and current length minus 128, in that order. At each
  anchor type the full `:byte <live-offset>` plus CR, verify the marker
  against the independent oracle, then submit 25 `~`, one `l`, 25 `x` and
  12 `l/h` pairs. Finish with Shift-G, Ctrl-B, Ctrl-F and `h`. Capture one
  row for each of the 318 commands and count the seek keystrokes and draft
  frames individually. Record the physical key count, input byte count,
  host invocation count and invocation bytes separately. Every accepted
  command needs one Tick and a distinct receipt. The three timed classes
  have exactly 100 successful commands each. Warm-ups, seeks and final
  moves have separate distributions.
- **Histories.** Run the toggle and unchanged-head `l/h` workloads
  independently on the fixed-size source. Preserve each realm through
  10, 100, 300 and 318 accepted commands, verifying the same retained
  prefix at each cold restart. Save the first, 100th, 300th and last
  latency, each checkpoint's overall and early/late ten-command
  distributions, per-command invocation bytes, WAL image length,
  cumulative logical writes, observed replayed records and source-derived
  Genesis executions. A refusal or timeout retains its raw outcome and
  the ordered WAL record stamps bound to accepted terminal receipts.
  Independently reread those stamps after each cold reopen and compare
  their complete order, including unchanged-head motions. After a refusal
  or interrupted prefix, put the separate guarded, no-command cold reopen
  in `failureRecovery`. This reports `missing`, `unqualified` or
  `proven` for the exact verified prefix. For example a refusal at 312
  requires recovery of 311, even though the last regular checkpoint was
  300. Keep the same realm throughout.
- **Cadence.** In an independent realm schedule 75 `~/l/~/h` cycles at
  absolute 100 ms intervals within a 30 s window. Record the intended
  slot, scheduler wake, physical dispatch and completed frame. Permit
  one outstanding request and at most one waiting input. Require all
  300 outcomes, no dropped or coalesced inputs, no unmatched frames, and
  an empty queue after drain. Cold-recover the verified state. A separate
  fixed four-key overload control records three accepted keys and one
  visible `cadence-overflow` refusal. Schedule a genuine delay so the
  fourth wake overlaps a dispatched request and one waiting key. Record
  the local refusal with its intended, wake and visible timestamps, zero
  host invocations and zero Ticks. Let all accepted keys complete and
  drain the queue. The refusal stays outside the three accepted PTY timing
  rows. The verdict reconstructs the paced queue peak from wake and
  dispatch timestamps.

The frozen ceilings are 512 MiB combined CLI and native host peak RSS,
100 ms p95 by timed class and in each history checkpoint including its
last ten commands, 120 s cold import and 30 s cold-process reopen.
Cadence applies the 100 ms p95 ceiling to intended dispatch through
completion. It reports scheduling and queue delays separately. Compare
the matched mixed p95s with a strict 25% regression flag. Every trial and
required control must pass its budgets. A straddling or unsupported RSS
bound, missing phase, missing source I/O, timeout or unexpected refusal
leaves the result unqualified. Preserve each trial and its raw evidence.

### Run the deterministic controls

```sh
node --test spec/jim-policy.spec.mjs
```

The fixture source supplies a complete synthetic series and rejection
cases. A passing series returns `fixture-passed`. The suite also exercises
`judgeLegacyHistory(evidence)` with a two-byte `aA` control. The legacy
adapter keeps one initial import and four cold reopens in the same realm,
with the final reopen containing zero more edits. Pass the live guard port
as the second argument for product evidence. A complete reference run can return `legacy-passed` for that early feasibility gate.
The tiny series cannot satisfy the full qualification. Product
measurements and independent operator review remain pending.

### Reconcile the pinned Echo history

For a disposable control, prepare the fixed 8 MiB HFS+ image and build the
audited release host first. Under the canonical control root, use
`ledger.dmg`, its mounted `mount` directory and a separate private
`evidence` directory. Give the run a fresh empty directory under `mount`.
Supply the exact executable hash, Echo pin from the verified build and Jim
release identity established independently on the same fixture.

```sh
node scripts/jim-metrics/calibrate-ledger.ts "$root" "$host" "$host_sha256" "$echo_pin" "$release_id" "$realm_name"
```

The control submits two fresh toggles to the release host on `aA`, closes it
and opens the same realm under a new guarded process. Each checked reply
provides a frame barrier. The synthetic and disposable controls agree on
invocations of 1,217 and 1,285 bytes, sealed images of 72, 1,406 and 2,808
bytes and 4,286 cumulative logical bytes including genesis. Cold recovery
validates both records. Each proposal's 117 framing bytes include an
85-byte metadata prefix and a 32-byte record stamp. The replacement's final
32-byte seal appears once in each logical write. Device writes, filesystem
metadata and process timings fall outside these counts.

For the guarded history witness, construct a `WalDirectory` with the
canonical fresh realm directory. Construct one `HistoryLedger` before
the first open with that source, the verified Echo pin, independently
frozen release and writer PID from the guard. Retain this ledger for
the entire run. At each independently checked complete reply:

1. Pass the genesis projection's sequence, basis and null terminal to
   `open`. Any pre-existing image refuses fresh accounting and reports its
   byte length.
2. Submit exactly one fresh attempt. After its successful frame, call
   `accept(launch, frame)` before the next input. Supply the checked
   sequence and basis and the live edit or motion terminal's order,
   release, attempt and receipt. Match the request and projection in the
   driver. Store the returned `recordId`, `accounting` and invocation
   size beside that command.
3. At a checkpoint, quiesce the current guarded process. Reopen the same
   realm through a freshly admitted Echo process. Only after Echo returns
   its authenticated cold projection, pass its new launch and frame to
   `reopen`. The result contains `accounting`, independently reread
   ordered `recordIds`, `replayedRecords` and `derivedGenesisExecutions`.
4. On a refusal, cancellation, timeout or missing frame, call `stop()`.
   Quiesce and cold-check the last accepted prefix. Any mismatch prevents
   certification. A stopped ledger can check a cold prefix but cannot
   admit more commands.

The observer uses positional metadata reads of at most 85 bytes per call.
Echo owns verification of the complete record, stamps and image seal at
cold open. The guard owns process custody. Keep the realm exclusive to
that guarded writer between barriers. The ledger checks pin, release,
writer, ordinal, fence epoch, attempt, receipt and ordered record
metadata. Its output contains byte counts and opaque stamp identities.
`sourceDerived` counts calls to `Genesis::execute` under the pinned
prepare, settlement and replay paths. For record `n`, each live evaluation
visits the stored parent prefix and its new invocation. Cold recovery
visits that prefix once per record. At 300 records, the nth command,
session and cold recovery therefore account for 600, 90,300 and 45,150
executions. The observer checks these formulas against record parent
positions. On the two-toggle control, the execution model independently
enumerates every action identity visited during prepare, settle and replay
using the live and cold stamp sequences. Its report records that source
basis, each ordered pass and the resulting tally. The control compares
the tally with the derived counts. Internal host calls are modeled.

At a live barrier, each replacement image has new storage. The observer
walks the retained metadata from the fixed header and checks each length
before reading its stamp or the next record. This takes linear metadata
reads per barrier and skips all invocation payloads. Run the deterministic boundary cases with
`node --test spec/jim-ledger.spec.mjs`.
