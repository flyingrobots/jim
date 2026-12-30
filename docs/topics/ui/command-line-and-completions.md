# Command Line And Completions

Jim's command line is the Normal-mode `:` surface. It is the main path for Vim-shaped commands, command discovery and opening files by name.

<img src="./command-line-and-completions.svg" alt="Command line and completion layout across wide, narrow, and xs terminal profiles." />

## How To Access It

Press `:` in Normal mode, or on the title screen before any file is open. The footer becomes a command input row. `:` does not open it in the Markdown preview, in a drawer, or while a dialog is open.

The command line belongs to the workspace, not to the open file. While it is open, it receives keys before the editor and drawers do.

| Key | Effect |
| --- | --- |
| `Esc` | Close the command line without running anything. |
| `Enter` | Run the command if its name is a single letter such as `:w`, if there is nothing to complete, or if the input already matches the selected completion (ignoring case for command names). Otherwise accept the completion. A command that takes an argument, such as `:e`, is completed first when typed without one. |
| `Tab` | Accept the selected completion and keep typing. |
| Up, Down | Select another completion. |
| Left, Right, Backspace | Edit the input. |

Input that matches no command is shown as an error, with a hint to type `:help`. It does nothing when run.

## Completion Behavior

As the user types, Jim shows a completion popup near the command line. The popup:

- stays anchored to the command cursor;
- flips above the footer if there is not enough room below;
- shows command details when available;
- keeps the typed prefix when completing arguments.

Completions are not a separate mode. They are part of command-line input.

Commands, command arguments and files all fill the same popup. Each source supplies plain completion items, so the popup knows nothing about the file system. The code also has a source for symbols inside the editor, backed by Graft, but the running editor does not use it yet.

## Commands

Command names ignore case. Completing or displaying a command is separate from running it.

| Command | What it does |
| --- | --- |
| `:edit <path>`, `:e` | Open a file by path or by its name in the current directory. This is the same open as the file drawer's. A path that does not exist opens as an empty file. |
| `:write`, `:w` | Save the current file to disk. |
| `:quit`, `:q` | Ask for confirmation, then quit. |
| `:quit!`, `:q!` | Quit at once, without confirmation. Completions do not list it. |
| `:wq`, `:x` | Save, then ask for confirmation to quit once the save has finished. If an edit is still waiting for its result, Jim neither saves nor quits. |
| `:why` | Explain the last meaningful edit, or the text at the cursor. |
| `:help [command]` | Show help for a command. With no command typed, `Enter` completes to `:help edit` instead of showing the full list. |
| `:about`, `:docs`, `:github` | Show or open Jim's links. |
| `:receipts` | List recent receipts and refusals, and who issued each. |
| `:try-stale`, `:try-unknown` | Ask for a reading at an old or unknown head, to see who refuses it. |
| `:strand`, `:braid`, `:ttd` | Unavailable. Each reports "Echo operation unavailable" until Echo installs the operations it needs. |

## File Completion

`:edit <path>` uses file completion. Selecting a file and pressing `Enter` completes its name; `Enter` again opens it. Pressing `Enter` on a directory goes into it and keeps the command line open, so the user can choose a child entry.

This works the same from the title screen and from an open file.

To browse instead of typing a name, use the file drawer (`Ctrl+B`).

## Help Inline With Input

When the selected command has required arguments or important variants, Jim shows help close to the completion list.

## Implementation Map

| File | Responsibility |
| --- | --- |
| [`src/app/workspace/command-line.ts`](../../../src/app/workspace/command-line.ts) | Command-line state and input editing. |
| [`src/app/workspace/command-line-key-bindings.ts`](../../../src/app/workspace/command-line-key-bindings.ts) | Keys while the command line is open. |
| [`src/app/workspace/workspace-command-catalog.ts`](../../../src/app/workspace/workspace-command-catalog.ts) | The commands, their aliases, arguments and help. |
| [`src/app/workspace/command-line-validation.ts`](../../../src/app/workspace/command-line-validation.ts) | Whether the input can still become a command. |
| [`src/app/workspace/command-line-dispatch.ts`](../../../src/app/workspace/command-line-dispatch.ts) | Running a command. |
| [`src/app/workspace/command-completion.ts`](../../../src/app/workspace/command-completion.ts) | Command, argument and file completion. |
| [`src/app/workspace/editor-completion.ts`](../../../src/app/workspace/editor-completion.ts) | The interface for completion sources inside the editor, not in use yet. |
| [`src/ui/inline-completion-popup.ts`](../../../src/ui/inline-completion-popup.ts) | Completion popup rendering. |
| [`src/ui/inline-completion-popup-geometry.ts`](../../../src/ui/inline-completion-popup-geometry.ts) | Popup placement and flipping. |
| [`src/ui/workspace-command-line-footer.ts`](../../../src/ui/workspace-command-line-footer.ts) | The input row and its error state. |
| [`src/app/workspace/file-tree.ts`](../../../src/app/workspace/file-tree.ts) | Shared file opening and directory browsing. |
