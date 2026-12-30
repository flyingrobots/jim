# Help And Discovery

Jim should teach available actions at the point where the user needs them.
Help should be specific enough for dogfooding, but not so large that it hides
the editor.

<img src="./help-and-discovery.svg" alt="Help and discovery layout across wide, narrow, and xs terminal profiles." />

## Help Surfaces

Jim uses several help surfaces:

| Surface | Purpose |
| --- | --- |
| Footer | The focused surface, its mode and any pending operator. It lists no keys, except while Settings waits for a new Leader key. |
| Command completions | Command names, aliases, and one-line descriptions. |
| Inline command help | Argument shape and focused-command details. |
| `:help` | Browseable help for commands and concepts. |
| `:why` | Causal explanation of the last command. Range explanation currently returns a typed obstruction. |
| Settings descriptions | Short explanations for preferences. |

## `:help`

`:help` should open help rather than only appearing as a completion item. The
help surface should be keyboard navigable and should include at least:

- command list;
- command argument syntax;
- common key bindings;
- settings overview;
- explanation of causal concepts such as tick, strand, braid, admit, and why.

For command-line use, `:help <command>` should eventually jump to the command's
help entry.

## Footer

The footer says where you are; it does not teach keys. Its focused row names the surface that owns focus:

```text
NORMAL /repo/notes.md                  1:1
INSERT modified /repo/notes.md         1:2
SETTINGS Language         < English > 1/21
```

A pending operator such as `d` shows beside the mode until it completes or Escape cancels it. While Settings waits for a new Leader key, the footer shows how to cancel. Use `:help` for key bindings. [Editor Chrome](editor-chrome.md#footer) describes the footer's rows and layouts.

## Command Details

Command suggestions should include enough detail to run the command correctly.
For commands with arguments, show the argument shape near the suggestion:

```text
edit     cmd  Open a file
         args: <path>
strand   cmd  Create, switch, or list copy-on-write strands
         args: list | switch <name> | new <name>
```

The exact command grammar belongs in implementation and tests. This page
records the UI expectation: do not make the user discover arguments by trial
and error.

## Implementation Map

| File | Responsibility |
| --- | --- |
| [`src/ui/help.ts`](../../../src/ui/help.ts) | Help surface rendering. |
| [`src/app/workspace/command-completion.ts`](../../../src/app/workspace/command-completion.ts) | Command completion and details. |
| [`src/ui/footer-layout-view.ts`](../../../src/ui/footer-layout-view.ts) | Footer rendering. |
| [`src/ui/why-inline-panel.ts`](../../../src/ui/why-inline-panel.ts) | Causal explanation panel rendering. |
