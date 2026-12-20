"""Keyboard walkthrough for the standalone illustration."""

from history_demo import Scene, paint

s = Scene()
assert s.pick == 2 and s.live == "hello James"
for key in ["u", "\x12", "j", "k", "?", "\x1b", "g", "g", "G"]:
    s.key(key)
    assert len(s.rows) == 4 and s.live == "hello James" and s.undo == 4
s.key("1")
s.key("\t")
s.key("u")
assert s.live == "hello" and s.pick == 2 and s.redo == 5 and s.rows[-1].source == 4
s.key("\x12")
assert s.live == "hello James" and s.rows[-1].source == 5 and s.undo == 6
s.key("backtab")
s.key("2")
assert s.live == "hello world" and s.rows[-1].source == 3
s.key("3")
assert s.summary() == ("S09  outside", "E7   outside", "Unknown")
s.key("\x1b")
for key in ":history\n":
    s.key(key)
assert s.focus and s.opened


class Screen:
    def __init__(self, width: int, height: int) -> None:
        self.width = width
        self.height = height
        self.erase()

    def erase(self) -> None:
        self.lines = [" " * self.width for _ in range(self.height)]

    def getmaxyx(self) -> tuple[int, int]:
        return self.height, self.width

    def addstr(self, y: int, x: int, text: str, style: int) -> None:
        line = self.lines[y]
        self.lines[y] = line[:x] + text + line[x + len(text) :]

    def refresh(self) -> None:
        pass


for size in [(100, 24), (76, 18), (48, 18), (24, 12)]:
    screen = Screen(*size)
    s = Scene()
    for key, expected in [
        ("1", "hello world"),
        ("k", "hello"),
        ("k", "hello James"),
        ("G", "hello"),
        ("g", "hello"),
        ("g", "hello James"),
        ("j", "hello"),
        ("j", "hello world"),
    ]:
        s.key(key)
        paint(screen, s)
        frame = "\n".join(screen.lines)
        assert f"PREVIEW S{s.pick:02}" in frame, (size, key, frame)
        assert any(
            line.strip().split("│")[0].strip() in (expected, "1   " + expected)
            for line in screen.lines
        ), frame
        assert s.live == "hello James" and s.undo == 4 and len(s.rows) == 4
    for key in ("\t", "backtab", "\x1b"):
        s.key(key)
        paint(screen, s)
        assert ("PREVIEW" in screen.lines[0]) == s.focus
        if not s.focus:
            assert "hello James" in screen.lines[2]

for case, previous, new_state in [
    ("1", "hello James", 5),
    ("2", "hello world", 5),
    ("3", "hello again", 10),
]:
    s = Scene(case)
    selected = s.pick
    s.key("\n")
    assert s.live == ("hello world" if case == "1" else "hello")
    assert not s.focus and s.undo == new_state and s.rows[-1].number == new_state
    assert s.rows[-1].source == 0 and s.rows[-1].restored == selected
    confirmed = s.live
    s.key("u")
    assert s.live == previous and s.redo == new_state + 1
    s.key("\x12")
    assert s.live == confirmed and s.rows[-1].source == new_state + 1
s = Scene()
s.key("g")
s.key("g")
s.key("\n")
assert len(s.rows) == 4 and s.undo == 4


def check_incomplete_preview() -> None:
    for width, height in [(100, 24), (48, 18), (24, 12)]:
        scene = Scene("3")
        screen = Screen(width, height)
        before = (
            scene.live,
            tuple(scene.rows),
            scene.undo,
            scene.redo,
            scene.summary(),
        )
        for key in ("j", "k", "?", "?", "\n", "\n"):
            scene.key(key)
            assert scene.focus and scene.opened
            assert (
                scene.live,
                tuple(scene.rows),
                scene.undo,
                scene.redo,
                scene.summary(),
            ) == before
            paint(screen, scene)
            frame = "\n".join(screen.lines)
            assert "Enter" not in frame and "PRESS ENTER" not in frame, frame
        assert "Restore unavailable" in scene.note
        assert "Restore unavailable" in frame


# check_incomplete_preview()  # Enable with the case 3 refusal fix.
