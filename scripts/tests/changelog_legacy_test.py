# SPDX-License-Identifier: Apache-2.0
# © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
"""Check synthetic historical evidence and approvals in immutable Git trees."""

import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from changelog_legacy import read_legacy

FIRST = "1" * 40
SECOND = "2" * 40
RECORD = f".changelog/legacy/{FIRST}.json"
APPROVAL = f".changelog/approvals/{FIRST}.json"
TEXT = "Synthetic evidence only. Déjà vu.\n"


def legacy_pair(
    commit: str, pr: int, text: str, provenance: str = "corroborated_recovery"
) -> dict[str, bytes]:
    """Build synthetic inputs using the public archive schema, independently of its reader."""
    approval = {
        "commit": commit,
        "pr": pr,
        "sha256": hashlib.sha256(text.encode("utf-8")).hexdigest(),
        "provenance": provenance,
        "sources": [f"fixture:event-{pr}"],
        "approval": f"fixture:review-{pr}",
    }
    return {
        f".changelog/legacy/{commit}.json": json.dumps(
            {**approval, "text": text}
        ).encode(),
        f".changelog/approvals/{commit}.json": json.dumps(approval).encode(),
    }


def change(data: bytes, **updates: object) -> bytes:
    return json.dumps({**json.loads(data), **updates}).encode()


def command(*args: str) -> str:
    env = {
        "PATH": os.environ["PATH"],
        "GIT_CONFIG_GLOBAL": os.devnull,
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_AUTHOR_NAME": "Fixture",
        "GIT_AUTHOR_EMAIL": "fixture@example.invalid",
        "GIT_AUTHOR_DATE": "2000-01-01T00:00:00Z",
        "GIT_COMMITTER_NAME": "Fixture",
        "GIT_COMMITTER_EMAIL": "fixture@example.invalid",
        "GIT_COMMITTER_DATE": "2000-01-01T00:00:00Z",
    }
    return (
        subprocess.run(
            ["git", *args],
            check=True,
            cwd=Path.cwd(),
            env=env,
            timeout=10,
            stdout=subprocess.PIPE,
        )
        .stdout.decode("ascii")
        .strip()
    )


def pin(files: dict[str, bytes]) -> str:
    for path, data in files.items():
        destination = Path(path)
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(data)
    command("add", "--", *files)
    return command("commit-tree", command("write-tree"), "-m", "Synthetic archive")


class ArchiveTest(unittest.TestCase):
    def setUp(self) -> None:
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(tempfile.mkdtemp(prefix="jim-legacy-"))
        command("init", "-q", "--object-format=sha1")
        self.files = legacy_pair(FIRST, 645, TEXT)

    def test_partial_then_mismatched_recovery_keeps_both_ranges_blocked(self) -> None:
        partial = pin(self.files)
        second = legacy_pair(SECOND, 624, "Synthetic second entry")
        second[f".changelog/approvals/{SECOND}.json"] = self.files[APPROVAL]
        mismatched = pin(second)
        for archive in (partial, mismatched):
            with self.subTest(archive=archive):
                self.assertEqual(read_legacy(archive, FIRST).pr, 645)
                with self.assertRaises(ValueError):
                    read_legacy(archive, SECOND)

    def test_archive_pin_retains_exact_text_and_provenance(self) -> None:
        for provenance in ("original_event", "corroborated_recovery"):
            with self.subTest(provenance=provenance):
                archive = pin(legacy_pair(FIRST, 645, TEXT, provenance))
                Path(RECORD).write_text("working tree", encoding="utf-8")
                result = read_legacy(archive, FIRST)
                self.assertEqual(result.text, TEXT)
                self.assertEqual(result.provenance, provenance)
                self.assertEqual(result.approval, "fixture:review-645")
                self.assertEqual(
                    result.blob, command("rev-parse", f"{archive}:{RECORD}")
                )

    def test_missing_approval_is_a_gap_even_for_original_evidence(self) -> None:
        files = legacy_pair(FIRST, 645, TEXT, "original_event")
        with self.assertRaises(ValueError):
            read_legacy(pin({RECORD: files[RECORD]}), FIRST)

    def test_each_approval_field_is_binding(self) -> None:
        for field, value in (
            ("commit", SECOND),
            ("pr", 624),
            ("sha256", "a" * 64),
            ("sources", ["fixture:different"]),
            ("approval", "fixture:different"),
            ("provenance", "original_event"),
            ("extra", "unsigned"),
        ):
            with self.subTest(field=field):
                altered = change(self.files[APPROVAL], **{field: value})
                with self.assertRaises(ValueError):
                    read_legacy(
                        pin({RECORD: self.files[RECORD], APPROVAL: altered}), FIRST
                    )

    def test_agreement_cannot_establish_invalid_records(self) -> None:
        for field, value in (
            ("commit", SECOND),
            ("pr", True),
            ("pr", 0),
            ("pr", 1.0),
            ("sources", []),
            ("sources", [" "]),
            ("sources", ["x", "x"]),
            ("approval", ""),
            ("sha256", "a" * 64),
            ("provenance", "unestablished"),
            ("extra", "unsigned"),
        ):
            with self.subTest(field=field, value=value):
                files = {k: change(v, **{field: value}) for k, v in self.files.items()}
                with self.assertRaises(ValueError):
                    read_legacy(pin(files), FIRST)

    def test_ambiguous_or_malformed_inputs_fail_closed(self) -> None:
        for name, data in self.files.items():
            for altered in (
                b'{"pr":645,' + data[1:],
                b"[]",
                b"\xff",
                b'{"pr":NaN}',
                data.replace(b'"pr": 645', b'"pr": 645.0'),
            ):
                with (
                    self.subTest(path=name, data=altered),
                    self.assertRaises(ValueError),
                ):
                    read_legacy(pin({**self.files, name: altered}), FIRST)

    def test_removing_one_lf_invalidates_the_digest(self) -> None:
        self.files[RECORD] = change(self.files[RECORD], text=TEXT.rstrip())
        with self.assertRaises(ValueError):
            read_legacy(pin(self.files), FIRST)

    def test_case_alias_cannot_shadow_evidence_in_the_archive(self) -> None:
        archive = pin(self.files)
        alias = RECORD.removesuffix(".json") + ".JSON"
        other = command("rev-parse", f"{archive}:{APPROVAL}")
        command(
            "-c",
            "core.ignoreCase=false",
            "update-index",
            "--add",
            "--cacheinfo",
            f"100644,{other},{alias}",
        )
        ambiguous = command(
            "commit-tree", command("write-tree"), "-m", "Conflicting names"
        )
        with self.assertRaises(ValueError):
            read_legacy(ambiguous, FIRST)

    def test_executable_or_symlink_mode_is_not_regular_evidence(self) -> None:
        for path in self.files:
            for mode in ("100755", "120000"):
                with self.subTest(path=path, mode=mode):
                    archive = pin(self.files)
                    oid = command("rev-parse", f"{archive}:{path}")
                    command("update-index", "--cacheinfo", f"{mode},{oid},{path}")
                    invalid = command(
                        "commit-tree", command("write-tree"), "-m", "Wrong mode"
                    )
                    with self.assertRaises(ValueError):
                        read_legacy(invalid, FIRST)


if __name__ == "__main__":
    unittest.main()
