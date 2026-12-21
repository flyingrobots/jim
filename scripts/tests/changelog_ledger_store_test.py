#!/usr/bin/env python3
"""Check scripts/ci/changelog-ledger-store.sh against a fake `gh` that records its calls."""
import base64
import os
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/ci/changelog-ledger-store.sh"
SHA = "d" * 40
ENTRY_TEXT = '{"x": 1}\n'
ENTRY_BYTES = ENTRY_TEXT.encode()
FAKE_GH = """#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
case "$*" in
  *"git/ref/heads/"*) [[ ${FAKE_REF_EXISTS:-} == 1 || -e "$FAKE_LOG.raced" ]] || exit 1 ;;
  *"git/refs"*) if [[ ${FAKE_BRANCH_RACE:-} == 1 ]]; then : > "$FAKE_LOG.raced"; exit 1; fi ;;
  *"git/trees"*) echo treesha ;;
  *"git/commits"*) echo commitsha ;;
  *"--method PUT"*) [[ ${FAKE_PUT_FAILS:-} == 1 ]] && exit 1 ;;
  *"contents/entries/"*)
    [[ ${FAKE_ENTRY_EXISTS:-} == 1 ]] && exit 0
    [[ ${FAKE_LOOKUP_ERROR:-} == 1 ]] && { echo "HTTP 502: Bad Gateway" >&2; exit 1; }
    echo "gh: Not Found (HTTP 404)" >&2; exit 1 ;;
esac
exit 0
"""


def run_store(**fake):
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        gh = tmp / "gh"
        gh.write_text(FAKE_GH)
        gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
        entry = tmp / "entry.json"
        entry.write_text(ENTRY_TEXT)
        log = tmp / "log"
        env = {**os.environ, "PATH": f"{tmp}:{os.environ['PATH']}", "FAKE_LOG": str(log), "GH_TOKEN": "t",
               "GITHUB_REPOSITORY": "o/r", "LEDGER_RETRY_DELAY_SECONDS": "0", "MERGE_SHA": SHA, "PR_NUMBER": "7",
               **{k: str(v) for k, v in fake.items()}}
        done = subprocess.run([str(SCRIPT), str(entry)], capture_output=True, text=True, env=env)
        calls = log.read_text().splitlines() if log.exists() else []
        return done, calls


def puts(calls):
    return [c for c in calls if "--method PUT" in c]


class Store(unittest.TestCase):
    def test_first_entry_creates_the_branch_then_writes_the_entry(self):
        done, calls = run_store()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertTrue(any("git/refs" in c and "refs/heads/changelog-ledger" in c for c in calls))
        (put,) = puts(calls)
        self.assertIn(f"repos/o/r/contents/entries/{SHA}.json", put)
        self.assertIn("content=" + base64.b64encode(ENTRY_BYTES).decode(), put)
        self.assertIn("branch=changelog-ledger", put)

    def test_existing_branch_is_not_recreated(self):
        done, calls = run_store(FAKE_REF_EXISTS=1)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertFalse(any("git/refs" in c for c in calls))
        self.assertEqual(len(puts(calls)), 1)

    def test_existing_entry_is_never_overwritten(self):
        done, calls = run_store(FAKE_REF_EXISTS=1, FAKE_ENTRY_EXISTS=1)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(puts(calls), [])
        self.assertIn("already exists", done.stdout)

    def test_a_write_that_keeps_failing_fails_the_run_after_three_attempts(self):
        done, calls = run_store(FAKE_REF_EXISTS=1, FAKE_PUT_FAILS=1)
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual(len(puts(calls)), 3)

    def test_a_failed_lookup_is_retried_and_never_treated_as_absent(self):
        done, calls = run_store(FAKE_REF_EXISTS=1, FAKE_LOOKUP_ERROR=1)
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual(puts(calls), [])
        self.assertEqual(len([c for c in calls if "contents/entries/" in c]), 3)

    def test_losing_the_branch_creation_race_is_not_an_error(self):
        done, calls = run_store(FAKE_BRANCH_RACE=1)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(len(puts(calls)), 1)

    def test_nothing_is_ever_written_to_the_default_branch(self):
        _, calls = run_store()
        self.assertFalse(any("heads/main" in c or "branch=main" in c for c in calls))

    def test_malformed_merge_sha_is_refused_before_any_call(self):
        done, calls = run_store(MERGE_SHA="abc")
        self.assertEqual(done.returncode, 2)
        self.assertEqual(calls, [])


if __name__ == "__main__":
    unittest.main()
