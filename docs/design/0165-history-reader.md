# History reader exercise

Imagine you are editing a greeting. These are sample screens for a proposed feature. In this exercise the editor supports undo and redo. Work through the screens in order. Say what you expect before trying the next step. If you cannot tell, say what you were looking for.

## A greeting

The editor is on the left. Keyboard focus is in History.

```text
 PREVIEW S02   greeting.txt   │ HISTORY                 4 changes
                              │ Live S04   hello James
   1  hello world             │ Undo E4    Append " James"
                              │ Redo       Nothing to redo
                              │ ─────────────────────────────────
 If you press Enter           │   E4  Append " James"         S04
 − hello James                │   E3  Undo E2                 S03
 + hello world                │ > E2  Append " world"         S02
                              │   E1  Insert "hello"          S01
                              │ ─────────────────────────────────
                              │ Inspecting E2         Reversed by E3
                              │ Before    hello
                              │ After     hello world
                              │
 j/k Preview   Enter Restore   Tab Live   Esc Cancel   ? Help
```

_Figure 1. The list has focus and the right-hand details area is visible._

1. What text is visible in the editor? Which text is live? What change are you inspecting? Which change would the editor undo next? What could it redo?
2. Predict what happens if you press `u` right now. Start again from this screen, press Tab to focus the live editor, then press `u`. What happens this time? What text would you expect in each case?
3. Start from the opening screen for each choice. What would Esc do? What would Enter do? If Enter succeeds, what happens when you undo in the editor? Which states would you expect to see in History?

## Two identical greetings

Read the four recorded changes in order from the bottom up.

```text
 PREVIEW S03    greeting.txt
 hello
 Live S04   hello world
 Undo       Unknown
 Redo       Nothing to redo
 ────────────────────────────────
   E4  Redo E3       hello world
 > E3  Undo E2       hello
   E2  Append        hello world
   E1  Insert        hello   S01
 ────────────────────────────────
 Inspecting E3       State S03
 Reverses E2         Reversed by E4
 j/k Preview  Enter Restore  Esc Cancel
```

_Figure 2. This session ends with a redo._

4. When the user undid E2, did they return to the original historical state or create a new one? What tells you?
5. Which change did E4 reverse? What can you conclude about the next undo?

## A smaller window

Only part of the list fits. The top two lines show the selected result.

```text
 PREVIEW S03
 hello
 Live S09   outside
 Undo E7    outside
 Redo       Unknown
 ──────────────────────
   E4  Edit        S04
 > E3  Undo E2     S03
   E2  Edit        S02
 ──────────────────────
 Reverses E2
 Esc Cancel      ? Help
```

_Figure 3. The summary remains visible as the list scrolls._

6. Which state is live? Which change are you inspecting? Which change would undo target? Does this screen establish that redo is impossible?
7. What would you do if you needed more context? Which label or action, if any, was ambiguous?
