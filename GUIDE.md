# Run Jim

Use a trusted checkout with Node 22.23.1, npm and the [pinned Rust toolchain](edict/replace-range/edict.toolchain-lock.json).
The [launcher](README.md#running-jim) checks dependencies and builds the native host.

## Interactive workspace

Run either command without a filename in a terminal.

```sh
npm run jim
npm start
```

The [title screen](docs/topics/ui/title-screen.md) appears before any file is open.
Press Ctrl+B for Files. Select a scratch file and press Enter. Press `i` to
insert text and Esc to return to normal mode. Workspace writes can change
the selected file. To save a deliberate edit, type `:w` and press Enter.
Wait for the write result before typing `:q` and pressing Enter. Confirm
quit when prompted. On the title screen, `q` opens quit confirmation.

Redirecting workspace output prints one initial frame and exits with status
0. No file is opened, so this also works when the compiled entry point runs
without a built Echo host. In a normal interactive terminal, `NO_COLOR=1`
keeps the workspace interactive. Press `q`, then `y` to exit from the title screen.

Use a scratch file. While an insert is pending, Jim queues further typing
and applies it in order against each new observation. A refusal cancels
the dependent input and any queued save. Check the buffer before retrying.
After a save, reopening the same path in the workspace can report a conflict
because the original import still names the older bytes ([#357](https://github.com/flyingrobots/jim/issues/357)).
Check the saved file on disk before retrying. The refusal preserves both copies.

### Files explorer

Ctrl+B opens Files in navigation mode. Click a folder or press Enter to expand
or collapse it inline. Right/l expands a folder or selects its first visible
child; on a file it opens the file, like Enter. Left/h collapses a folder or
selects its parent and does nothing at the top level. Backspace and Alt+Up move
the root upward from any row. Enter or Right/l do so only on `..`; clicking `..`
only selects it. Refresh with r or Ctrl+R reloads the root and collapses
expanded branches.

Click a file to select it and preview its contents in the main viewer. Enter
opens that file for editing. Previews use Graft syntax colors, show unsaved
open-buffer text, and remain read-only. When a modified buffer's text is not
loaded from the top of the file, the preview shows an unsaved-changes notice
instead of the saved file. A dirty editor projection over a clean authority,
or a pending edit, also shows this notice even at the file head.
Unsupported syntax or a parser failure leaves a
readable plain-text preview.

Press / to filter known visible paths; matching children retain their folder
ancestors, and the matching file stays selected. Esc/Enter exits filter editing
and keeps the query, Ctrl+U clears it, and Ctrl+G leaves the prompt for Graft.
While the prompt is open, Backspace edits the query instead of moving the root.
Closed directories are loaded only when expanded.

## Direct-file session

Jim stores imported data and edits under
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

The direct-file session has no save command. The temporary file and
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
