# SPDX-License-Identifier: Apache-2.0
"""Black-box release and check probes on independent, disposable Git histories."""

import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

CLI = Path(__file__).resolve().parents[1] / "changelog_sections.py"
MARKER = ".changelog/format-v1"
FIRST = ".changelog/fragments/771.md"


class History(unittest.TestCase):
    def setUp(self) -> None:
        self.root = Path(tempfile.mkdtemp(prefix="jim-fragments-"))
        self.env = {
            "PATH": os.environ["PATH"],
            "HOME": str(self.root),
            "GIT_CONFIG_NOSYSTEM": "1",
            "PR_BODY": "## Changelog\nPretend valid",
            "GIT_ALLOW_PROTOCOL": "",
            "LC_ALL": "C",
        }
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.invalid")
        self.base = self.commit({"CHANGELOG.md": "# Notes\n\n## Unreleased\n"})
        self.pin = self.commit({MARKER: "1\n", FIRST: "A new start."})

    def git(self, *args: str) -> str:
        return (
            subprocess.check_output(
                ["git", *args], cwd=self.root, env=self.env, timeout=10
            )
            .decode()
            .strip()
        )

    def commit(self, files: dict[str, str]) -> str:
        for name, value in files.items():
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(value, encoding="utf-8")
        self.git("add", "-A")
        self.git("commit", "--allow-empty", "-qm", "untitled")
        return self.git("rev-parse", "HEAD")

    def call(self, *args: str, ok: bool = True) -> subprocess.CompletedProcess[str]:
        result = subprocess.run(
            [sys.executable, "-B", str(CLI), *args],
            cwd=self.root,
            env=self.env,
            check=False,
            capture_output=True,
            text=True,
            timeout=20,
        )
        self.assertNotIn("Traceback", result.stderr)
        if ok:
            self.assertEqual(result.returncode, 0, result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(result.stdout, "")
        return result

    def release(self, start: str, end: str, *options: str, ok: bool = True):
        return self.call(
            "release",
            start,
            end,
            "1.0.0",
            "--date",
            "2026-12-20",
            "--cutover",
            self.pin,
            *options,
            ok=ok,
        )

    def check(self, candidate: str, pr: str, *flags: str, ok: bool = False):
        return self.call(
            "check",
            "--base",
            self.pin,
            "--candidate",
            candidate,
            "--pr",
            pr,
            "--head-ref",
            "release/1.0.0",
            *flags,
            ok=ok,
        )

    def test_offline_range_and_repeated_write(self) -> None:
        end = self.commit({".changelog/fragments/9.md": "none: Fixture only"})
        self.check(end, "9", ok=True)
        self.check(end, "8")
        self.check(self.commit({".changelog/fragments/9.md": "none:"}), "9")
        a = self.release(self.base, end)
        self.env["PR_BODY"] = "Edited after merge"
        b = self.release(self.base, end)
        self.assertEqual((a.stdout, a.stderr), (b.stdout, b.stderr))
        self.assertIn("(#771) A new start.", a.stdout)
        self.assertNotIn("Fixture", a.stdout)
        self.assertEqual(
            [row["pr"] for row in json.loads(a.stderr)["coverage"]], [771, 9]
        )
        self.assertNotIn("A new start.", self.release(self.pin, end).stdout)
        for _ in range(2):
            self.release(self.base, end, "--write")
        self.assertEqual(
            (self.root / "CHANGELOG.md").read_text().count("A new start."), 1
        )

    def test_missing_or_restored_evidence_never_writes(self) -> None:
        self.commit({FIRST: "Edited"})
        end = self.commit({FIRST: "A new start."})
        for options in [(), ("--allow-missing",)]:
            self.release(self.base, end, "--write", *options, ok=False)
        self.release(self.pin, self.commit({}), "--write", ok=False)
        self.assertEqual(
            (self.root / "CHANGELOG.md").read_text(), "# Notes\n\n## Unreleased\n"
        )

    def test_bad_file_types_and_aliases(self) -> None:
        for name, content in [
            ("09", "bad"),
            ("9", " "),
            ("9", "<!-- hidden -->"),
            ("9", "none: "),
            ("9", "none: no\n- Also"),
            ("9", "## Heading"),
            ("9", "none: no\nnone: twice"),
            ("9", "bad\x00text"),
            ("9", "none: x\n\nmore"),
        ]:
            with self.subTest(name=name, content=content):
                self.git("switch", "-q", "--detach", self.pin)
                self.check(
                    self.commit({f".changelog/fragments/{name}.md": content}), "9"
                )
        for kind in ["link", "mode", "bytes", "two", "rename", "delete", "case"]:
            with self.subTest(kind=kind):
                self.git("switch", "-q", "--detach", self.pin)
                path = self.root / ".changelog/fragments/9.md"
                if kind == "link":
                    path.symlink_to("771.md")
                elif kind == "rename":
                    (self.root / FIRST).rename(path)
                else:
                    path.write_bytes(b"\xff" if kind == "bytes" else b"valid")
                    if kind == "mode":
                        path.chmod(0o755)
                    if kind == "two":
                        path.with_name("10.md").write_text("extra")
                    if kind == "case":
                        path.with_name("11.MD").write_text("invalid")
                    if kind == "delete":
                        (self.root / FIRST).unlink()
                self.check(self.commit({}), "9")

    def test_fork_cannot_write_the_changelog(self) -> None:
        end = self.commit(
            {".changelog/fragments/9.md": "none: release", "CHANGELOG.md": "new"}
        )
        self.check(end, "9")
        self.check(end, "9", "--same-repo", ok=True)

    def test_merge_counts_only_the_integration_and_revert_has_own_note(self) -> None:
        self.git("switch", "-c", "topic")
        topic = self.commit({"feature": "enabled"})
        self.commit({".changelog/fragments/42.md": "Feature."})
        self.git("switch", "main")
        self.git("merge", "--no-ff", "-qm", "many commits", "topic")
        end = self.commit(
            {".changelog/fragments/43.md": "Reverts #42.", "feature": "disabled"}
        )
        self.release(topic, end, ok=False)
        result = self.release(self.pin, end)
        self.assertEqual(
            [r["pr"] for r in json.loads(result.stderr)["coverage"]], [42, 43]
        )
        self.assertEqual(result.stdout.count("Feature."), 1)

    def test_missing_marker_wrong_pin_and_changes_fail(self) -> None:
        end = self.commit({MARKER: "2\n", ".changelog/fragments/42.md": "Entry"})
        self.release(self.pin, end, ok=False)
        self.pin = self.base
        self.release(self.base, end, ok=False)

    def test_crossing_requires_each_approval_and_unique_numbers(self):
        from changelog_legacy_test import legacy_pair

        self.git("switch", "-q", "--detach", self.base)
        first = self.commit({"old": "one"})
        second = self.commit({"old": "two"})
        self.pin = self.commit({MARKER: "1\n", FIRST: "Start."})

        def archive(files):
            return self.commit({name: data.decode() for name, data in files.items()})

        a = archive(legacy_pair(first, 645, "First."))
        self.release(self.base, self.pin, "--archive", a, ok=False)
        files = legacy_pair(second, 624, "Second.")
        other = legacy_pair(second, 624, "Changed.")
        approval = f".changelog/approvals/{second}.json"
        b = archive({**files, approval: other[approval]})
        self.release(self.base, self.pin, "--archive", b, ok=False)
        c = archive(files)
        before = self.release(self.base, second, "--archive", c)
        self.assertIn("Reconstructed", before.stdout)
        self.assertNotIn("Start.", before.stdout)
        across = self.release(self.base, self.pin, "--archive", c)
        self.assertEqual(
            [row["pr"] for row in json.loads(across.stderr)["coverage"]],
            [645, 624, 771],
        )
        d = archive(legacy_pair(second, 771, "Duplicate."))
        self.release(self.base, self.pin, "--archive", d, ok=False)

    def test_fenced_list_is_literal_across_writes(self):
        text = "- Example\n```md\n## Demo\n- foo\n```"
        end = self.commit({".changelog/fragments/7.md": text})
        self.release(self.pin, end, "--write")
        changelog = self.root / "CHANGELOG.md"
        initial = changelog.read_bytes()
        self.release(self.pin, end, "--write")
        self.assertEqual(changelog.read_bytes(), initial)
        self.assertIn("## Demo\n- foo\n", initial.decode())

    def test_nested_fences_preserve_prior_release_and_repeated_write(self):
        file = self.root / "CHANGELOG.md"
        original = "## Unreleased\n\n## [1] - 2026-12-19\n\n- (#6) note\n"
        for fence in ("```", "~~~"):
            for width in (1, 2, 3):
                with self.subTest(fence=fence, width=width):
                    self.git("switch", "-q", "--detach", self.pin)
                    text = f"Example\n\n{' ' * width}{fence}md\ncode\n{fence}\n\n- More\n{fence}\n## Demo\n{fence}"
                    end = self.commit({".changelog/fragments/7.md": text})
                    file.write_text(original)
                    self.release(self.pin, end, "--write")
                    initial = file.read_bytes()
                    self.release(self.pin, end, "--write")
                    repeated = file.read_bytes()
                    file.write_text("# Notes\n\n## Unreleased\n")
                    self.assertEqual(repeated, initial)
                    self.assertTrue(
                        initial.endswith(original.partition("\n\n")[2].encode())
                    )

    def test_indented_literal_delimiter_inside_fence(self):
        for fence in ("```", "~~~"):
            for intro in ("- More\n", "Example\n\n"):
                with self.subTest(fence=fence, intro=intro):
                    self.git("switch", "-q", "--detach", self.pin)
                    text = f"{intro}{fence}md\n    {fence}\nsample\n{fence}"
                    end = self.commit({".changelog/fragments/7.md": text})
                    file = self.root / "CHANGELOG.md"
                    original = file.read_bytes()
                    try:
                        self.release(self.pin, end, "--write")
                        initial = file.read_bytes()
                        self.release(self.pin, end, "--write")
                        self.assertEqual(file.read_bytes(), initial)
                    finally:
                        file.write_bytes(original)

    def test_relative_code_indentation_survives_list_rendering(self):
        text = "Example\n\n  ~~~py\n  print(1)\n    print(2)\n  ~~~"
        end = self.commit({".changelog/fragments/7.md": text})
        output = self.release(self.pin, end).stdout
        self.assertIn("    ~~~py\n    print(1)\n      print(2)\n", output)
        self.release(self.pin, end, "--write")
        file = self.root / "CHANGELOG.md"
        initial = file.read_bytes()
        self.release(self.pin, end, "--write")
        self.assertEqual(file.read_bytes(), initial)

    def test_list_fences_accept_matching_indented_closers(self):
        for width in (4, 5):
            with self.subTest(width=width):
                self.git("switch", "-q", "--detach", self.pin)
                text = (
                    "- Example\n"
                    + " " * width
                    + "~~~py\n    print(1)\n"
                    + " " * width
                    + "~~~"
                )
                end = self.commit({".changelog/fragments/7.md": text})
                file = self.root / "CHANGELOG.md"
                original = file.read_bytes()
                try:
                    self.check(end, "7", ok=True)
                    self.release(self.pin, end, "--write")
                    expected = file.read_bytes()
                    self.release(self.pin, end, "--write")
                    self.assertEqual(file.read_bytes(), expected)
                finally:
                    file.write_bytes(original)

    def test_blank_line_does_not_double_indent_a_list_fence(self):
        text = "- Item\n\n    ~~~py\n    print(1)\n    ~~~"
        end = self.commit({".changelog/fragments/7.md": text})
        self.assertIn("\n    ~~~py\n    print(1)", self.release(self.pin, end).stdout)
        self.release(self.pin, end, "--write")
        self.release(self.pin, end, "--write")

    def test_orders_and_equal_prose(self):
        for order in [(4, 7), (7, 4)]:
            self.git("switch", "-q", "--detach", self.pin)
            for number in order:
                end = self.commit({f".changelog/fragments/{number}.md": "Same."})
            result = self.release(self.pin, end)
            self.assertEqual(result.stdout.count("Same."), 2)
            self.assertLess(
                result.stdout.index(f"#{order[0]}"), result.stdout.index(f"#{order[1]}")
            )

    def test_transition_missing_commit_and_shallow_history(self):
        args = (
            "check",
            "--base",
            self.base,
            "--candidate",
            self.pin,
            "--pr",
            "771",
            "--head-ref",
            "topic",
        )
        self.call(*args, ok=False)
        self.call(*args, "--bootstrap")
        empty = self.commit({})
        self.check(empty, "42")
        self.release(self.pin, empty, ok=False)
        (self.root / ".git/shallow").write_text(self.base + "\n")
        self.release(self.base, self.pin, ok=False)

    def test_removal_is_detected_even_after_restore(self):
        for change in ("delete", "rename", "edit", "marker"):
            self.git("switch", "-q", "--detach", self.pin)
            old = self.root / FIRST
            renamed = self.root / ".changelog/fragments/99.md"
            if change == "delete":
                old.unlink()
            elif change == "rename":
                old.rename(renamed)
            elif change == "marker":
                (self.root / MARKER).unlink()
            else:
                old.write_text("Changed")
            self.commit({".changelog/fragments/7.md": "New"})
            if renamed.exists():
                renamed.unlink()
            end = self.commit(
                {
                    FIRST: "A new start.",
                    MARKER: "1\n",
                    ".changelog/fragments/8.md": "Other",
                }
            )
            self.release(self.pin, end, ok=False)


if __name__ == "__main__":
    unittest.main()
