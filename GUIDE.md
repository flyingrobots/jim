# Try a recovered edit

Use Node 22.23.1 and the [pinned Rust toolchain](edict/replace-range/edict.toolchain-lock.json).
Work in a trusted checkout. Jim stores imported data and edits under
`.jedit/jim` at the package root. Choose a fresh temporary file so a
previous experiment cannot affect your starting state.

```sh
npm ci
sample=$(mktemp)
printf 'amuse' > "$sample"
npm run jim -- "$sample"
```

Wait for `amuse`. Press `x` once and wait for `muse`. The register now
contains `a`. Press Ctrl-C. Then run the following in the same shell.

```sh
cat "$sample"
npm run jim -- "$sample"
```

The file still says `amuse`. Jim shows `muse` and register `a` again.
Press `~` once. Jim shows `Muse` and register `m`. Press Ctrl-C to exit.
Reopen the same file and press `.` once. Jim toggles the current letter
back to `m` and the register holds `M`. Press `x`, wait for `use`, then
press `.` again. This time Jim removes `u`, leaving `se`. A dot before
the first successful change or at an invalid target produces a refusal.

The [repeat explanation](docs/design/0136-repeat-explanation.md) shows the
intent and the input basis. A successful dot reports the byte range on
that basis. A blocked dot keeps the host code. With piped output, look
under `why` for the full basis and original source receipt. An empty
buffer and missing history are visible from the previous projection.
Other key refusals with a source report `target-unresolved`.

There is no save command. The temporary file and
the recovery data have separate lifetimes.

**Use the original release to reopen older logs.** Jim refuses a recovery
directory created with an incompatible observer. The original checkout,
source file and recovery directory must stay together.

Jim accepts one regular UTF-8 file of at most 4,096 bytes. It refuses
to edit a non-ASCII first character. Only ASCII letters can change case.
Wait for a response before sending
another key. Avoid pasting because a single unmarked byte can act as a
keystroke. With piped output each reply is a JSON line.

Use `npm run jim -- --help` for usage. If the host is missing, rebuild
with `npm run build`. Keep the original file and recovery directory intact
when investigating an obstruction. See the [proof guide](docs/jedit-echo-end-to-end.md).
