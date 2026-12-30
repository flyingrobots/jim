# Editor Chrome

Editor chrome is the persistent frame around the current buffer: source
viewport, gutter, header title, footer, dirty markers, and coordinate
readouts.

<img src="./editor-chrome.svg" alt="Editor chrome layout across wide, narrow, and xs terminal profiles." />

## How To Reach It

Open a file from the title screen, files drawer, or command line:

```text
:edit README.md
```

The editor surface becomes active when Jim has a text buffer projection for the
opened file.

## Source Viewport

The source viewport paints the current buffer projection. Jim owns cursoring,
scrolling, text layout, gutter layout, and theme application. Graft can provide
syntax spans, but Graft does not own the buffer.

Expected behavior:

- source text stays aligned when Unicode text is present;
- syntax spans are ignored when stale or unavailable;
- cursor position remains visible in Normal and Insert modes;
- source painting continues when optional Graft highlighting fails; text edits
  fail closed when the Echo operation corridor is unavailable.

## Gutter

The gutter is the left-side margin next to source text. It shows absolute or
relative line numbers and basis-pinned causal change markers.

Line number modes:

| Mode | Meaning |
| --- | --- |
| `Absolute` | Show the source line number from the top of the file. |
| `Relative` | Show line distance from the current cursor line for Vim motions. |

Marker lanes are separate so a deletion can compose with the status of the
surviving line at the same boundary:

| Glyph | Meaning |
| --- | --- |
| `+` | The current line was inserted after the selected comparison head, backed by retained tick-receipt evidence. |
| `~` | The current line was touched by retained tick-receipt, rewrite, and diff evidence. |
| `-` | One or more lines were deleted at this boundary, backed by retained tick-receipt evidence. |
| `?` | Jim has a local app proposal for this line; it is not yet causal history. |
| `!` | The proposal is blocked, obstructed, superseded, or abandoned; it carries no fabricated Echo identity. |

Applied and deleted markers are derived from retained graph-rope tick-receipt,
rewrite, and diff facts. They do not consult Git status, the generic dirty flag,
or a process-local changed-line set. The comparison basis can be the last save
or import head. A same-text causal
reversion can therefore remain marked when the retained touch history says the
line changed.

In production today the causal line-diff observation returns a typed
obstruction, so the `+`, `~`, and `-` markers are not shown; they become
available when that observation is Echo-owned.

`?` and `!` are app-owned execution posture, not Echo facts. While optimistic
text is visible, Jim withholds admitted markers whose old line coordinates no
longer match the rendered projection. After settlement and a basis-matched
bounded reading, the transient marker disappears and receipt-backed markers
become eligible. Jim also withholds transient posture when no planned command
evidence identifies a line instead of guessing from the current cursor. Use
`:why` for detailed provenance; the gutter remains a
compact signal rather than a receipt dump.

Every gutter cell uses a dedicated semantic theme token with an explicit
`surface` background. The normal and dimmed token sets both cover background,
ordinary/current line numbers, rule, inserted, modified, deleted, pending, and
obstructed roles. The `Dim gutter` setting selects a complete token set; source
rendering does not hard-code colors or borrow syntax-highlighting tokens.

## Footer

The focused row shows the active mode or surface, a pending `c`, `d`, `y` or `g`, `modified` and `read-only` flags, the path, and the `line:col` cursor position. When Settings or another surface owns focus, the row describes that surface instead of the hidden editor cursor. A path that does not fit loses its beginning, behind `…`.

The global row shows the wordmark, the text authority badge, position, encoding, language, authority state and workspace path, then the modified, pending and open buffer counts. When they do not all fit, the status segments before the path are dropped from the end, whole, so the path stays complete for as long as it can.

The `Footer` setting shows or hides the footer. The `Footer layout` setting chooses the layout:

| Layout | Rows |
| --- | --- |
| Focused | One row for the surface with focus, then the global row. |
| Per pane | One segment for each visible pane, then the global row. |
| Compact | One row: the focused surface and the modified and pending counts. |

An active `:` command line or Files filter takes the first row. A hidden footer comes back as one row while either is active.

The footer does not report causal, exported-file, Git or remote state. Use `:why` for causal evidence.

## Implementation Map

| File | Responsibility |
| --- | --- |
| [`src/ui/workspace-chrome.ts`](../../../src/ui/workspace-chrome.ts) | Header and footer rows. |
| [`src/ui/source-viewer.ts`](../../../src/ui/source-viewer.ts) | Source viewport rendering. |
| [`src/ui/jedit-theme.ts`](../../../src/ui/jedit-theme.ts) | Semantic gutter token contract. |
| [`src/ui/jedit-themes.ts`](../../../src/ui/jedit-themes.ts) | Built-in gutter palettes and contrast policy. |
| [`src/app/workspace/workspace-source-projection.ts`](../../../src/app/workspace/workspace-source-projection.ts) | Basis-matched applied and transient execution readings. |
| [`src/app/workspace/production-text-causal-line-diff.ts`](../../../src/app/workspace/production-text-causal-line-diff.ts) | Bounded causal-line observation request and result contract. |
| [`src/ui/source-highlight.ts`](../../../src/ui/source-highlight.ts) | Highlight span painting. |
| [`src/app/settings-session.ts`](../../../src/app/settings-session.ts) | Line-number setting rows and mode labels. |
| [`src/app/workspace/editor-session.ts`](../../../src/app/workspace/editor-session.ts) | Editor projection and cursor session state. |
