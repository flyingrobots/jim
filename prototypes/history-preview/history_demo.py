"""In-memory design exercise with reversible, synthetic greeting examples."""

from __future__ import annotations

import curses as c
from dataclasses import dataclass

ESC = "\x1b"
REDO = "\x12"
NEW_EDIT, REDO_EXAMPLE, PARTIAL_HISTORY = range(1, 4)
SCENARIO_KEYS = {"1": NEW_EDIT, "2": REDO_EXAMPLE, "3": PARTIAL_HISTORY}
RESTORE_HELP = "Enter Restore as new"
INCOMPLETE = "Restore unavailable. Live text incomplete."
PREVIEW = "Preview only. Enter restores as a new change."
HELP = (
    "j/k   Preview older/newer",
    "gg/G  First / last row",
    "Tab   Live / preview",
    RESTORE_HELP,
    ":history   Reopen",
    "u     Undo in editor",
    "^R    Redo in editor",
    "1     New edit",
    "2     Redo example",
    "3     Partial history",
    "q     Quit demo",
)


@dataclass(frozen=True)
class Change:
    number: int
    title: str
    before: str
    after: str
    source: int = 0
    restored: int = 0


class Scene:
    """All example facts live in this object. No editor or filesystem access."""

    def __init__(self) -> None:
        self._load(NEW_EDIT)

    def _load(self, scenario: int) -> None:
        self.scenario = scenario
        self.rows = [
            Change(1, 'Insert "hello"', "", "hello"),
            Change(2, 'Append " world"', "hello", "hello world"),
            Change(3, "Undo E2", "hello world", "hello", 2),
            Change(4, 'Append " James"', "hello", "hello James"),
        ]
        self.undo = 4
        self.redo = 0
        self.pick = 2
        if scenario == REDO_EXAMPLE:
            self.rows[-1] = Change(4, "Redo E3", "hello", "hello world", 3)
            self.pick = 3
            self.undo = 0
        elif scenario == PARTIAL_HISTORY:
            self.rows = self.rows[1:]
            self.pick = 3
            self.undo = 0
        self.opened = True
        self.focus = True
        self.help = False
        self.prefix = False
        self.cmd = ""
        self.note = self.preview_note

    @property
    def preview_note(self) -> str:
        if self.partial:
            return INCOMPLETE
        if self.selected.after == self.live:
            return "Same text as live. No change needed."
        return PREVIEW

    @property
    def live(self) -> str:
        return "hello again" if self.partial else self.rows[-1].after

    @property
    def partial(self) -> bool:
        # Case 3 has only a placeholder for the live document.
        return self.scenario == PARTIAL_HISTORY

    def event(self, number: int) -> Change:
        return next(row for row in self.rows if row.number == number)

    @property
    def selected(self) -> Change:
        return self.event(self.pick)

    def confirm(self) -> None:
        if self.partial:
            self.note = INCOMPLETE
            return
        chosen = self.selected
        if self.live == chosen.after:
            self.note = "Same text. No change."
            return
        number = self.rows[-1].number + 1
        self.rows.append(
            Change(
                number,
                f"Restore S{self.pick:02}",
                self.live,
                chosen.after,
                restored=self.pick,
            )
        )
        self.undo, self.redo = number, 0
        self.focus = False
        self.note = f"Restored S{self.pick:02} as S{number:02}. Press u to undo."

    def summary(self) -> tuple[str, str, str]:
        if self.partial:
            return ("S09  outside", "E7   outside", "Unknown")
        return (
            f"S{self.rows[-1].number:02}  {self.live}",
            f"E{self.undo}"
            if self.undo
            else ("Unknown" if self.scenario == REDO_EXAMPLE else "Nothing to undo"),
            f"E{self.redo}" if self.redo else "Nothing to redo",
        )

    def reverse(self, key: str) -> None:
        if self.focus:
            self.note = "No change. Tab to editor."
            return
        if self.scenario != NEW_EDIT and not (self.undo or self.redo):
            self.note = "Use 1 for undo demo."
            return
        source = self.undo if key == "u" else self.redo
        if not source:
            self.note = "Nothing to undo" if key == "u" else "Nothing to redo"
            return
        target = self.event(source)
        number = self.rows[-1].number + 1
        title = ("Undo" if key == "u" else "Redo") + f" E{source}"
        self.rows.append(Change(number, title, self.live, target.before, source))
        self.undo, self.redo = (0, number) if key == "u" else (number, 0)
        self.note = f"{title} created S{number:02}."

    def key(self, key: str) -> None:
        if self.cmd:
            if key == ESC:
                self.cmd = ""
            elif key == "\n":
                if self.cmd == ":history":
                    self.opened = self.focus = True
                    self.note = self.preview_note
                else:
                    self.note = "Try :history"
                self.cmd = ""
            elif key in ("\b", "\x7f"):
                self.cmd = self.cmd[:-1]
            elif key.isalpha() and len(self.cmd) < 16:
                self.cmd += key
            return
        if self.help:
            if key in (ESC, "?"):
                self.help = False
            return
        twice = self.prefix and key == "g"
        self.prefix = key == "g" and not twice and self.focus
        if (scenario := SCENARIO_KEYS.get(key)) is not None:
            self._load(scenario)
            if scenario == REDO_EXAMPLE:
                self.note = "E4 reverses the undo."
        elif key == "?":
            self.help = True
        elif key == ":":
            self.cmd = ":"
        elif key == ESC:
            self.opened = self.focus = False
            self.note = ":history to reopen"
        elif key in ("\t", "backtab") and self.opened:
            self.focus = not self.focus
            self.note = self.preview_note if self.focus else "Editor has focus."
        elif key in ("u", REDO):
            self.reverse(key)
        elif self.focus:
            if key == "\n":
                self.confirm()
                return
            if key == "G":
                self.pick = self.rows[0].number
            elif twice:
                self.pick = self.rows[-1].number
            elif key in ("j", "k"):
                position = self.rows.index(self.selected)
                step = 1 if key == "k" else -1
                self.pick = self.rows[
                    min(len(self.rows) - 1, max(0, position + step))
                ].number
            self.note = self.preview_note


def paint(win: c.window, s: Scene) -> None:
    h, w = win.getmaxyx()
    win.erase()
    bold = c.A_BOLD
    mark = c.A_REVERSE | bold
    quiet = c.A_DIM

    def put(y: int, x: int, msg: str, style: int = 0, limit: int = 999) -> None:
        room = min(w - x - 1, limit)
        if 0 <= y < h and room > 0:
            win.addstr(y, x, msg[:room], style)

    if w < 24 or h < 12:
        put(0, 0, "Resize to 24 x 12")
        put(1, 0, "q  Quit")
        return
    pad = 2 if w >= 54 else 0
    wide = w >= 76
    split = w - max(39, min(56, w // 2))
    pane = s.opened and (wide or s.focus)
    end = split if wide and pane else w
    preview = f"PREVIEW S{s.pick:02}"
    shown = s.selected.after if s.focus else s.live
    if not s.focus or wide:
        put(
            0,
            pad,
            " LIVE EDITOR " if not s.focus else f" {preview} ",
            mark if not s.focus else bold,
        )
        put(0, pad + 15, "greeting.txt", quiet)
        put(2, pad, "  1   " + shown, bold, end - pad - 1)
        if not s.focus:
            put(2, pad + 6 + len(s.live), " ", mark)
        for y in range(3, h - 4):
            put(y, pad, "  ~", quiet)
        if s.focus and h >= 15 and not s.partial:
            put(5, pad, "IF YOU PRESS ENTER", quiet)
            if s.live == shown:
                put(6, pad, "No text change", bold)
            else:
                put(6, pad, "− " + s.live, quiet)
                put(7, pad, "+ " + shown, bold)
        if h >= 18 and end >= 35:
            put(h - 8, pad, "JIM   /   HISTORY LAB", bold)
            put(h - 7, pad, "Sample data only. No file writes.", quiet)
            put(h - 5, pad, "1  Reset    2  Redo    3  Partial", 0, end - pad - 1)
        if wide and pane:
            for y in range(h - 3):
                put(y, split - 1, "│", quiet)
    if pane:
        x = split + 1 if wide else pad
        width = w - x - 1
        if wide:
            put(0, x, " HISTORY ", mark if s.focus else bold)
            put(0, x + 10, f"DEMO {s.scenario}", quiet)
        else:
            put(0, x, preview, mark)
            put(0, x + 13, f"DEMO {s.scenario}", quiet)
            put(1, x, shown, bold)
        if width > 32:
            put(0, w - 14, f"{len(s.rows):>4} loaded", quiet)
        for y, (label, value) in enumerate(
            zip(("Live", "Undo", "Redo"), s.summary()), 1 if wide else 2
        ):
            put(y, x, label, bold)
            put(y, x + 6, value)
        details = 5 if h >= 18 else 2
        start = (5 if h >= 15 else 4) + int(not wide)
        bottom = h - 3 - details
        if h >= 15:
            put(start - 1, x, "─" * width, quiet)
        slots = bottom - start
        index = len(s.rows) - 1 - s.rows.index(s.selected)
        offset = max(0, min(index - slots // 2, len(s.rows) - slots))
        for y, row in enumerate(s.rows[::-1][offset : offset + slots], start):
            selected = row.number == s.pick
            line = f"{'›' if selected else ' '} E{row.number}  {row.title}"
            label = f"S{row.number:02}"
            line = line[: width - 5].ljust(width - 4) + label
            put(y, x, line, mark if selected and s.focus else (bold if selected else 0))
        selected_row = s.selected
        reverse = next((e.number for e in s.rows if e.source == s.pick), None)
        relation = f"Reverses E{selected_row.source}" if selected_row.source else ""
        if reverse:
            relation += ("  " if relation else "") + f"Reversed by E{reverse}"
        if details == 5:
            put(bottom, x, "─" * width, quiet)
            put(bottom + 1, x, f"Inspecting E{s.pick}", bold)
            put(bottom + 2, x, "Before   " + (selected_row.before or "(empty)"))
            put(bottom + 3, x, "After    " + selected_row.after)
        else:
            put(bottom, x, f"Inspecting E{s.pick}", bold)
        put(h - 4, x, relation or selected_row.title)
    put(h - 3, 0, "─" * (w - 1), quiet)
    note = s.note
    if w < 48 and note == PREVIEW:
        note = "Enter restores as new"
    put(h - 2, pad, s.cmd or note, bold)
    hint = (
        "j/k Preview  Enter Restore  Tab Live  Esc Cancel"
        if s.focus
        else "u Undo  ^R Redo  Tab Focus"
        if s.opened
        else ":history  Open"
    )
    if s.focus and s.partial:
        hint = "j/k Preview  Tab Live  Esc Cancel"
    if w < 68:
        hint = "j/k   Esc" if s.focus else "u  ^R"
    put(
        h - 1,
        pad,
        f"{hint}  ? Help  q Quit" if w >= 28 else f"{hint}  ? Help  q",
        quiet,
    )
    if s.help:
        win.erase()
        for y, line in enumerate(HELP):
            if s.partial and line == RESTORE_HELP:
                line = INCOMPLETE
            put(y, pad, line, bold if y == 0 else 0)
        put(h - 1, pad, "Esc  Back", mark)
    win.refresh()


def main(win: c.window) -> None:
    c.curs_set(0)
    win.keypad(True)
    s = Scene()
    keys = {
        c.KEY_DOWN: "j",
        c.KEY_UP: "k",
        c.KEY_BTAB: "backtab",
        c.KEY_BACKSPACE: "\b",
        c.KEY_ENTER: "\n",
    }
    while True:
        paint(win, s)
        raw = win.getch()
        if raw == ord("q") and not s.cmd:
            return
        if raw in keys:
            s.key(keys[raw])
        elif 0 <= raw < 128:
            s.key(chr(raw))


if __name__ == "__main__":
    c.wrapper(main)
