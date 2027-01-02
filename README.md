<div align="center"><h1><code>Jim</code></h1>

<img alt="Jimlogo" src="https://github.com/user-attachments/assets/7db3d40f-e91d-4585-a43b-96d1e017f46c" />

</div>

## What is Jim?

Jim is a **_Vim_**-shaped modal editor for people and agents who are tired of pretending that mutable files are the whole story.

Run `npm run jim` or `npm start` without a filename to open the interactive
workspace. Press Ctrl+B to browse files, then Enter to open one. See the
[workspace guide](GUIDE.md#interactive-workspace) for editing and exit.

To try a recovered edit instead, give Jim a filename on the command line.
Jim reads a short file, sends a physical key to a verified program running in Echo and displays
the committed result. You can reopen the original file and see the edit
even though the file still contains its original bytes.

The native Rust API can also export a copy to a new path and recover
the saved head after later edits. See [native export](docs/design/0836-native-export.md) and
[exclusive creation](docs/design/0377-exclusive-export.md).
The native [diagnostics buffer](docs/design/0188-diagnostics.md) accepts reports from a trusted stdin checker.

## Distribution

Build from source in a trusted checkout. Jim is experimental. Use a scratch
file for your first workspace edit. Workspace writes can change files on
disk. The direct-file observer keeps its edits in a separate Echo history.

## Running Jim

```bash
npm run jim
```

Use Node.js 22.23.1, npm and Rust with Cargo. If `tsx`, `esbuild` or a direct
runtime dependency is missing, Jim runs `npm ci --include=dev` with
install scripts disabled before building Echo. This replaces `node_modules`
from the lockfile and may need network access. Subsequent launches reuse the
installed packages. `npm start -- FILE` uses the same launcher.

Jim checks for package manifests and skips version comparisons. After a
lockfile change, run `npm ci --include=dev --ignore-scripts` to refresh the
installed versions.

With no arguments the launcher opens the [workspace](GUIDE.md#interactive-workspace).
Use `npm run jim -- --help` or `npm run jim -- --version` for startup
information. To build the browser editor for a local host, see the
[browser bundle](docs/browser-bundle.md).

### Direct-file session

To try the [direct-file observer](docs/design/0301-jim-active-observer.md),
run `npm run jim -- FILE` on a short UTF-8 file (up to 4,096 bytes).
npm runs Jim from the package root, even when you launch it from a
subdirectory. Give an absolute path or a path relative to that root.
The terminal footer shows `graph rope` beside the mode after a successful open.
Press `x` to remove the first ASCII byte. If the first byte is an ASCII
letter, press `~` to switch its case. Press `.` to repeat the last successful change,
even after reopening the file. Wait for each reply. All three commands
stay at byte zero and keep the displaced byte in the register.
To record two changes in register a, press Ctrl-D for deletion, Ctrl-T for
case toggle or Ctrl-R for the resolved repeat. Wait for the reply after
each key. Press @ to play both changes on the current text. The footer
shows the number applied and the first blocked entry. The next recording
starts a new pair. Ctrl-C exits. Reopen the
unchanged source from the same package root to recover the edit. **The file on
disk stays unchanged.** Direct file mode always stores file data and
edits under `.jedit/jim` in the process working directory. For this npm
command, that means the package root. Use a trusted checkout.
This path accepts one key at a time. It rejects bracketed paste, ambiguous
input, unsupported commands and edits at a non-ASCII character.
An unmarked pasted character can act as a key, including `x`, `~` or `.`.

To try cursor motion, use a separate file that starts with two ASCII
characters. Press `l` as the first command in a fresh session to move to
byte one. That position survives a restart. Further movement and editing
from byte one are unsupported.

**Earlier recovery logs require the original Jim release.** This build
refuses them. Keep the original checkout, recovery directory and source
file intact. To try this release, use a fresh checkout and a copy of the
input file. There is no migration or export command in the direct-file terminal.

The direct-file adapter uses the package’s native executable with `--jim`.
If the host cannot start, Jim reports an obstruction. A failed open or
unsupported key never switches you into the workspace.

For a machine-readable list of direct-file commands, run
`node scripts/jedit-command-catalog-witness.mts --json` after `npm ci`.
It needs no terminal, file or native build. The output lists startup
arguments, local controls and editor key forms.

For a [buffer and mode report](docs/design/0186-buffer-mode-reports.md),
run `node scripts/jedit-buffer-mode-witness.mts --json notes < replies.jsonl`
after `npm ci`. Supply one recorded Jim open reply followed by zero or more
key replies, one JSON object per line, starting at request 1. Each successful
key reply must advance the sequence by one and change the basis. Exact key
retries return the previous projection, so the report rejects them even with
a new request ID. Range queries are outside this format. Replace `notes` with a buffer label you choose.
The label identifies the recording and carries no authority over a file.

The witness prints the latest basis, retained evidence and obstruction code.
A failed open leaves the mode null. A later obstruction preserves the last
reading. Null dirty state, export target, mode pack and providers mean the
reading supplies no such information. The command delta compares startup
with the active terminal session. Enabled commands belong to that scope.
A key can still fail, for example when repeat has no previous change.

## Documentation

- [Guide](GUIDE.md) covers the workspace and a repeatable direct-file session.
- [Advanced guide](ADVANCED_GUIDE.md) traces workspace rendering and direct-file recovery.
- [Browser bundle](docs/browser-bundle.md) explains how to embed the editor locally.
- [Command catalog design](docs/design/0183-command-catalog.md) defines the command discovery boundary.
- [Architecture](ARCHITECTURE.md) defines the layer boundaries.
- [Component ownership](docs/jim-component-ownership.md) assigns responsibility for command semantics and settlement.
- [Direct-file scale design](docs/design/DX-951.md) specifies the planned path from two leaves through 1 GiB.
- [Terminal qualification protocol](scripts/jim-metrics/README.md#judge-the-frozen-qualification) defines the guarded reference run and deterministic verdict.
- [End-to-end checks](docs/jedit-echo-end-to-end.md) cover the host, compiler and replay.
- [Restart witness](docs/design/0251-restart-witness.md) covers native recovery with and without export.
- [Key redelivery](docs/design/0086-key-redelivery.md) describes retries after writer termination.
- [CI](docs/method/ci.md) explains the evidence required before merge.

## Current posture

Jim completed the [Jim.edict cutover](https://github.com/flyingrobots/jim/issues/295)
for [direct-file sessions](#direct-file-session). With a file argument, the
[launcher](src/main.ts) opens the [terminal adapter](src/adapters/jim-terminal.ts),
which accepts one UTF-8 leaf of up to 4,096 bytes. Jim’s verified packages
interpret physical input. Echo settles each change and returns evidence.
Reopening the unchanged source with the same release and recovery log
restores the projection and receipt. Edits leave the source file untouched.

Without a file, the launcher opens the
[workspace](docs/jim-component-ownership.md#workspace-and-browser-sessions).
[DX-934](docs/design/DX-934.md) superseded the workspace removal in
[DX-0298](docs/design/0298-observer-cutover.md) and restored the TypeScript
command planner and native Echo contract dispatcher. The two sessions keep
separate recovery logs. The jim-warpspace project stays retired.

The [native session](docs/echo-application-hosting-guide.md#toggle-two-selected-letters)
can toggle two selected ASCII letters in one reading. Interactive
selection remains outside the direct-file terminal protocol.

[Native two-leaf tests](native/jedit-echo-host/tests/jim_branch.rs) read
across a leaf boundary and recover one initial `l` motion. They also show
that Jim refuses a second step and a two-leaf `x` deletion. The terminal
still limits imports to one leaf.

`npm run build:web` builds a local browser module. The public site build
still produces a static notice.

### Roadmap

Today the direct-file terminal supports one initial `l` step and edits at
byte zero with `x`, `~` and `.`. Ctrl-D, Ctrl-T and Ctrl-R record a pair of
changes for replay with `@`.

The [large-file milestone](https://github.com/flyingrobots/jim/issues/987)
requires [#920](https://github.com/flyingrobots/jim/issues/920) to prove
native two-leaf editing through a restart. Then
[#252](https://github.com/flyingrobots/jim/issues/252) must prove navigation,
editing and recovery on a 1 GiB file in the real terminal. Export and
provenance against retained history remain separate goals.

### Hard gates

- Do not reintroduce an in-process text authority to make the TUI usable.
- Do not mutate visible text before an Echo-backed observation returns.
- Do not call local file writes a save when no Echo basis was exported.
- Do not manufacture Echo receipts, ticks, admissions, anchors, or identities.
- Do not make the UI claim causal evidence that Echo cannot return.
- Do not treat a cache, WAL mirror, queue, map, or materialization as semantic authority beside Echo history.
- Keep workspace requests out of the direct-file observer. Never retry a
  refused observer event through the workspace dispatcher.
- Do not put `ReplaceRange`, rope operations, `Buffer`, or `TextWindow` semantics in Echo production code.
- Do not let TypeScript map commands to operations in final production composition.

_There is no file. Only witnessed causal history and lawful, bounded optics._

## Where Jim is going

Jim must earn this promise: a modal editor for people and agents who need edits to be explainable, recoverable, and reviewable. The editing surface stays quiet while runtime truth becomes causally explicit, so every meaningful edit, read, projection, and future undo path can be explained by deterministic runtime evidence.

The user should experience a fast keyboard-first editor, clean text and Markdown workflows, minimal chrome, strong Vim-shaped editing semantics, structural intelligence when it helps, and reliable answers to "what am I seeing?" and "why did this edit happen?"

The stack should provide contract-shaped edits, deterministic admission, evidence-bearing readings, bounded observation apertures, reproducible transport boundaries, undo as authored counter-history rather than deletion, and debug surfaces that can explain the causal path. Users still experience ordinary undo semantics: the causal model exists to preserve explainability and replayability below the product boundary, not to make editing feel like operating a ledger.

Jim's owned lane is accountable editing: edits that can be inspected, replayed, explained, previewed, and safely admitted. Its signature product loop is:

```text
explain -> preview -> admit -> recover
```

### Product pressure

Product pressure determines architecture truth. The stack advances only when a real editor constraint forces a seam to become honest, and new runtime abstractions emerge from witnessed editor requirements, not speculative protocol expansion. That is why the first serious proof was small (`createBuffer -> replaceRange("hello") -> textWindow(0..5)`): one witnessed editor story is worth more than a generalized protocol that no product path has forced into existence.

### Boundary doctrine

Jim is the consumer, not the substrate. App-facing code never knows worldline ids, basis refs, ticks, strands, scheduler mechanics, Echo root derivation, or other runtime-internal coordinates; those stay below the production text session and the native host boundary. It may know buffers, ranges, selections, modes, panes, panels, lenses, product-shaped readings such as `TextWindowReading`, and opaque head identities returned by Jim, carried as a reading's basis. App code replays an opaque head identity; it never derives, inspects, or mints one.

Echo owns causal substrate truth. Jim submits intent and observes readings without reaching around Echo into runtime internals, and the Echo boundary should eventually feel boring: a versioned package, a documented byte ABI, explicit scheduler, materialization, and session-bootstrap behavior, and a named basis on every reading.

Jim's application law is authored in Ambyte and compiled through Ambyte's public build into verified generic Echo packages, replacing the Wesley compatibility package operation by operation. Jim does not invent protocol shapes beside either, because doing so makes drift invisible.

Graft provides structural intelligence, not editing truth: syntax spans, outlines, fold regions, structural selection, diagnostics, rename previews, structural diffs, and semantic summaries. Jim owns the editing experience that composes those engines into a coherent product.

### Product goalposts

Product work is ordered by these goalposts:

1. **Editor Trust Gate**: prove open, edit, save, quit, search, dirty-state, and disk-output behavior before leaning on causal UI.
2. **Command Provenance And `:why`**: expose why representative Vim edits changed text, which basis they used, which range they touched, and what receipt or result reading proves the outcome.
3. **Historical Basis Preview**: preview history through a bounded basis view while clearly preserving the current head.
4. **Search Sets And Substitute Strand Preview**: let search create basis-bound result sets, let `:%s` preview proposal strands, and let `:admit` admit all or selected rows.
5. **Historical Yank And Register Provenance**: reuse retained historical material without moving the current head.
6. **Vim Power Core**: deepen Vim parity through the causal system, prioritizing visual mode, registers, semantic repeat, macros, marks, structural text objects, and range commands.
7. **Agent-Safe Editing**: require agent edits to arrive as accountable proposal strands with basis, range, rationale, evidence, and admission paths.

### Non-goals

- No full editor feature set before the causal seam is real.
- Echo does not learn Jim product nouns, and Jim does not learn Echo substrate coordinates.
- No packages published just because the witness ritual works, and no public editor release until the product has a credible demo path for accountable editing.
- No hand-authored protocol shapes beside the generated contract or the Ambyte packages.
- No Continuum to bless an unproven boundary; it comes in only after the local Jim/Echo boundary is proven enough to publish without speculative ontology.
- No collaboration before one local causal file history is honest.
- Not a CRDT research toy, a blockchain editor, an IDE framework, a protocol-first product, or a distributed-systems demo pretending to be an editor.

A Jim reading is legitimate when the app can show useful text and the stack can explain the basis, law, aperture, and evidence that made the reading true. Plainly: the user sees text, and the runtime can explain why that text is the right text to show.

## Copying

Jim is currently under active development. See `LICENSE` for the current terms.

## Contributing

Contributions are welcome, but this is not a “throw code at it until destiny reveals itself” project.

Jim follows a _strict_ design-cycle process with executable specs, quality gates, and release witnesses. Read `AGENTS.md`, `docs/method/process.md`, and the active design-cycle documents before making substantial changes.

Git hooks are plain shell scripts in `scripts/hooks/`. Hook installation is local, so merging the hooks does not install them. Enable them once per clone; linked worktrees share them. The installer writes small launchers into the repository's own hooks directory, which moves with the clone, leaves `core.hooksPath` unset, and refuses if any `core.hooksPath` setting would override that directory, if a registered worktree is unavailable to check, or if a hook slot holds anything it did not install, including a symbolic link. It puts the launchers in place before removing a legacy `core.hooksPath`, and restores that setting if any later step fails. Each launcher decides from the commit being recorded or the commits being pushed, not from the worktree's files: a hook the recorded tree or a pushed tip contains must run, from this worktree's copy, and must be recorded as an executable file (mode `100755`); a missing one is skipped only when that full history never had it, and a shallow clone, which cannot show that, is refused. So a branch cannot skip its hooks through a sparse checkout, by deleting or unstaging them, by dropping their executable mode, or by merging them away:

```bash
scripts/install-hooks.sh
```

Each hook checks exactly what Git is about to record, in a temporary detached worktree that Git checks out itself. `scripts/hooks/pre-commit` checks out the tree `git write-tree` builds for this commit (including for `git commit -a` and `git commit <paths>`) and runs the quality gate and a TypeScript typecheck there, so unstaged edits, untracked and intent-to-add files, and files recreated after `git rm` can neither help nor hurt, skip-worktree files are present, and modes, symlinks, and attributes come from the staged tree. `scripts/hooks/pre-push` runs the same two checks once per distinct commit a pushed ref will point to, whatever the checkout contains and whichever branch is checked out; intermediate commits of a pushed range are not tested separately, so a passing push says nothing about whether every commit builds on its own (bisectability), and deleting a remote branch runs nothing. It covers merge commits, which never meet `pre-commit`. Neither hook runs tests: CI does, choosing them as [ci.md](docs/method/ci.md) describes. A pass is evidence about the tested commit in this machine's environment, not about every environment it may run in. The temporary worktree ignores the caller's sparse checkout and any local replacement objects. Every temporary worktree installs its own dependencies with `npm ci` (a few seconds from the npm cache), which refuses a `package.json` that disagrees with its `package-lock.json`; it never borrows the checkout's `node_modules`. The Rust build cache is shared. Both call `enter_repository` from `scripts/hooks/lib/enter-repository.sh`, which clears the repository-local variables Git exports into hooks so tools that ask Git about the repository get the right answer in linked worktrees. `spec/git-hook-entrypoints.spec.mjs` runs the real hooks with `npm` and `npx` stubbed.

Bug reports, design feedback, and causal UX ideas are welcome through GitHub issues and Discussions.

## Information

Latest news, design notes, and witness surfaces live in the repository. For deeper dives into provenance, worldlines, history, Echo hosting, and command explanation, start in `docs/design/` and `docs/jim-component-ownership.md`.

### Useful entry points

- `npm run witness:echo` checks direct-file recovery and workspace isolation.
- `node scripts/ci/native-proof.ts` runs [Gate E](docs/method/ci.md#reproduce-gate-e).
- `npm run test:edict-rope` exercises the independent rope proof.

If something goes wrong, read the relevant design docs, run the nearest witness, and then open an issue.

This is the early README for Jim: Jedit Is Modal.

---

From the mind of: `flyingrobots`.
