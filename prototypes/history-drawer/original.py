"""Read-only design exercise with reversible, synthetic greeting examples."""

from __future__ import annotations

import curses as c
from dataclasses import dataclass

ESC = "\x1b"
REDO = "\x12"
NEW_EDIT, REDO_EXAMPLE, PARTIAL_HISTORY = range(1, 4)
SCENARIO_KEYS = {"1": NEW_EDIT, "2": REDO_EXAMPLE, "3": PARTIAL_HISTORY}
HELP = (
    "j/k   Older / newer",
    "gg/G  First / last row",
    "Tab   Switch focus",
    "Esc   Back / close",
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
        self.note = "Try u here, then Tab and u."

    @property
    def live(self) -> str:
        return (
            "hello again" if self.scenario == PARTIAL_HISTORY else self.rows[-1].after
        )

    def summary(self) -> tuple[str, str, str]:
        if self.scenario == PARTIAL_HISTORY:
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
        if self.scenario != NEW_EDIT:
            self.note = "Use 1 for undo demo."
            return
        source = self.undo if key == "u" else self.redo
        if not source:
            self.note = "Nothing to undo" if key == "u" else "Nothing to redo"
            return
        target = self.rows[source - 1]
        number = len(self.rows) + 1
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
                    self.note = "Inspect only"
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
            self.note = {
                NEW_EDIT: "Try u here, then Tab and u.",
                REDO_EXAMPLE: "E4 reverses the undo.",
                PARTIAL_HISTORY: "Only E2 to E4 loaded.",
            }[scenario]
        elif key == "?":
            self.help = True
        elif key == ":":
            self.cmd = ":"
        elif key == ESC:
            self.opened = self.focus = False
            self.note = ":history to reopen"
        elif key in ("\t", "backtab") and self.opened:
            self.focus = not self.focus
            self.note = "Inspect only" if self.focus else "Editor has focus."
        elif key in ("u", REDO):
            self.reverse(key)
        elif self.focus:
            if key == "G":
                self.pick = self.rows[0].number
            elif twice:
                self.pick = self.rows[-1].number
            elif key in ("j", "k"):
                self.pick = min(
                    self.rows[-1].number,
                    max(self.rows[0].number, self.pick + (1 if key == "k" else -1)),
                )
            self.note = "Preview reserved" if key == "\n" else "Inspection only"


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
    if not s.focus or wide:
        put(
            0,
            pad,
            " LIVE EDITOR " if not s.focus else " EDITOR ",
            mark if not s.focus else bold,
        )
        put(0, pad + 15, "greeting.txt", quiet)
        put(2, pad, "  1   " + s.live, bold, end - pad - 1)
        if not s.focus:
            put(2, pad + 6 + len(s.live), " ", mark)
        for y in range(3, h - 4):
            put(y, pad, "  ~", quiet)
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
        put(0, x, " HISTORY ", mark if s.focus else bold)
        put(0, x + 10, f"DEMO {s.scenario}", quiet)
        if width > 32:
            put(0, w - 14, f"{len(s.rows):>4} loaded", quiet)
        for y, (label, value) in enumerate(
            zip(("Live", "Undo", "Redo"), s.summary()), 1
        ):
            put(y, x, label, bold)
            put(y, x + 6, value)
        details = 5 if h >= 18 else 2
        start = 5 if h >= 15 else 4
        bottom = h - 3 - details
        if start == 5:
            put(4, x, "─" * width, quiet)
        slots = bottom - start
        index = s.rows[-1].number - s.pick
        offset = max(0, min(index - slots // 2, len(s.rows) - slots))
        for y, row in enumerate(s.rows[::-1][offset : offset + slots], start):
            selected = row.number == s.pick
            line = f"{'›' if selected else ' '} E{row.number}  {row.title}"
            label = f"S{row.number:02}"
            line = line[: width - 5].ljust(width - 4) + label
            put(y, x, line, mark if selected and s.focus else (bold if selected else 0))
        selected_row = s.rows[s.pick - s.rows[0].number]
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
    put(h - 2, pad, s.cmd or s.note, bold)
    hint = (
        "j/k Move  Tab Focus  Esc Close"
        if s.focus
        else "u Undo  ^R Redo  Tab Focus"
        if s.opened
        else ":history  Open"
    )
    if w < 48:
        hint = "Esc Close" if s.focus else "u  ^R"
    put(h - 1, pad, f"{hint}  ? Help  q Quit", quiet)
    if s.help:
        win.erase()
        for y, line in enumerate(HELP):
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
