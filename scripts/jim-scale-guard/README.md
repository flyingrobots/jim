# Run a guarded Jim scale witness

A measurement driver freezes a manifest before each trial, including tiny product controls. The macOS adapter returns a JSON receipt with the manifest digest, initial and final byte readings, elapsed monotonic time, child exit status and confirmed process-group quiescence. Product qualification belongs to the [scale design](../../docs/design/DX-951.md).

## Prepare the measurement worker

1. Acquire the exclusive `host/services/jim-scale-measurement/` key in the workstation git-locks store. Pass the job and acquisition IDs in `plan.lease`. Allow more than 30 minutes plus cleanup in the lease. After verifying this lease, the runner atomically claims the machine-wide directory /private/tmp/flyingrobots-jim-scale-active-trial. Concurrent calls sharing a lease contend for the same slot. The runner releases its own slot after a pre-launch denial or confirmed group quiescence, and retains it when exit is uncertain. The caller retains custody through confirmed quiescence and final accounting.
2. Enumerate **all** project build caches, generated data, log directories and retained evidence in the four corresponding `inventory` arrays. Use disjoint canonical absolute roots on an exclusively coordinated worker. An empty directory represents an account with zero use. Include backing filesystem paths for every worker involved. The adapter also measures every inventoried filesystem, the host and the verified image backing file.
3. Provision a dedicated mounted, fixed-size UDRW HFS+ image. Supply its canonical mountpoint as `writableVolume` and its regular file as `backingImage`. Set `cwd` inside the volume. Keep this image outside the other four accounts. The adapter charges its allocated blocks once and reserves the unallocated portion for pending writes. It also reserves a full backing-file rewrite against the free-space floor. It verifies the mount, device, image and capacity and refuses nested mounts.
4. Assign every active file writer to the bounded volume, including fixture generation, WAL, scratch, temporary files and cold-reopen state. Build ahead of admission. Send diagnostics to stdout/stderr. Parent callbacks are trusted, in-memory observation and input adapters. Persist witness artifacts through a guarded writer on the volume. The receipt reserves an additional 64 KiB of evidence. Keep the supplied environment and argv free of secrets because they identify the exact local invocation in the receipt.
5. Set `version` and `ceilings` to the exported guard version and byte limits, `profile` to the workload name, `lease.mode` to `product`, `argv` to the absolute executable plus arguments, `env` to workload variables, and `terminal` to `pipe` or `pty`. Set `streamBytes` to the aggregate diagnostic ceiling for this trial. The build, generated-data and log ceilings are 20 GiB, 4 GiB and 128 MiB. Logs are included in generated data. Each backing filesystem must retain at least 50 GiB after pending writes.

On the calibration Mac, the 8 MiB UDIF creation below produced a fixed read/write image. The adapter verified that hdiutil imageinfo -format returned UDRW. Its provisioning commands are shown below with shell variables for the caller's private paths. Create the mountpoint first.

```sh
hdiutil create -size 8m -layout NONE -fs HFS+ -type UDIF -volname JimGuard "$image"
hdiutil attach -nobrowse -mountpoint "$mountpoint" "$image"
```

## Freeze and run

For example, a local product trial can use this complete manifest shape. Replace the illustrative paths, job and acquisition with the provisioned worker and live lease values. The executable here simply exits successfully.

```json
{
  "version": "jim-scale-guard/1",
  "ceilings": { "build": 21474836480, "data": 4294967296, "logs": 134217728, "free": 53687091200, "durationMs": 1800000, "freshnessMs": 5000 },
  "lease": { "mode": "product", "job": "trial-1", "acquisition": "replace-with-live-acquisition", "key": "host/services/jim-scale-measurement/" },
  "inventory": { "build": ["/worker/cache"], "data": ["/worker/data"], "logs": ["/worker/logs"], "evidence": ["/worker/receipts"], "backing": ["/worker"] },
  "cwd": "/worker/mount", "writableVolume": "/worker/mount", "backingImage": "/worker/image.dmg",
  "streamBytes": 4096, "argv": ["/usr/bin/true"], "env": {}, "profile": "admission-control", "terminal": "pipe"
}
```

The CLI reads the `Plan` JSON shape in [manifest.ts](manifest.ts). Retain the digest from the freeze step with the trial schedule. Supply that independent value at launch.

```sh
node scripts/jim-scale-guard/run.ts freeze trial.json
node scripts/jim-scale-guard/run.ts run trial.json "$frozen_digest"
```

Embedding drivers use `await freezeMacTrial(plan)` for writable mounts. This pins the inspected image identity and capacity, the mount device and the actual confinement profile. Admission compares the live mount to the frozen binding. Read-only private controls can use synchronous `freezeTrial(plan)`. Import these functions and `guardMacTrial` from [macos.ts](macos.ts). Pass `{ signal, onStarted, onBytes }` as the second argument to `guardMacTrial`. The start callback receives the workload PID, `write(Uint8Array)` and `end()`. The byte callback receives bounded, incremental stdout and stderr. PTY mode opens a real controlling terminal through the system script utility. Its pre-exec handshake identifies the terminal process group before allowing the workload to start. The supervisor owns the bridge and terminal groups. The Darwin confinement profile restricts descendants' filesystem writes and process-group changes. Drive the timeout and cancellation through the supplied signal.

Host reads older than five seconds, an unsupported operating system, a missing project account, insufficient headroom, an unbounded mount, clock expiry, malformed output, lost custody, failure to stop every process group, a nonzero child exit or missing final usage prevent a successful result. Monitoring scans project totals at admission, at two-second intervals during a live run and after child exit. Kernel enforcement and the stream cap cover the interval between reads. Cancellation and the independent deadline signal stop the process groups while an asynchronous measurement is in progress.

`privateControl(cwd, argv)` uses an exclusive directory lease in a private evidence directory for disposable calibration. The fixed profile is `disposable-control`. This mode permits read-only children or an image of at most 8 MiB. It supplies no product qualification.

After a receipt confirms every writer has stopped, the custodian may detach its own volume and retain or remove its owned evidence according to the trial plan.

```sh
hdiutil detach "$mountpoint"
```
