#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
"""Check the PR `## Changelog` extractor, the PR-body check and the release renderer."""
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "scripts/tests/fixtures/changelog"
_spec = importlib.util.spec_from_file_location("changelog_sections", ROOT / "scripts/changelog_sections.py")
cs = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(cs)


def fixture(name):
    return (FIXTURES / name).read_text()


class Extract(unittest.TestCase):
    def test_missing_section_is_refused(self):
        section = cs.extract(fixture("missing.md"))
        self.assertEqual(section.kind, cs.MISSING)
        self.assertIn("missing", cs.check_message(section))

    def test_section_with_only_template_comment_is_empty(self):
        section = cs.extract(fixture("empty.md"))
        self.assertEqual(section.kind, cs.EMPTY)
        self.assertIn("empty", cs.check_message(section))

    def test_none_with_reason_is_accepted_and_keeps_reason(self):
        section = cs.extract(fixture("none.md"))
        self.assertEqual(section.kind, cs.NONE)
        self.assertEqual(section.text, "CI configuration only, no shipped behaviour changes.")
        self.assertIsNone(cs.check_message(section))

    def test_none_without_reason_is_refused(self):
        section = cs.extract(fixture("none-without-reason.md"))
        self.assertEqual(section.kind, cs.EMPTY)
        self.assertIsNotNone(cs.check_message(section))

    def test_multiple_paragraphs_are_kept_up_to_the_next_heading(self):
        section = cs.extract(fixture("paragraphs.md"))
        self.assertEqual(section.kind, cs.ENTRY)
        self.assertEqual(
            section.text,
            "The reader accepts empty ropes.\n\nAn empty rope now reads back as zero\nbytes instead of failing.",
        )
        self.assertIsNone(cs.check_message(section))

    def test_markdown_list_is_kept_verbatim(self):
        section = cs.extract(fixture("list.md"))
        self.assertEqual(section.kind, cs.ENTRY)
        self.assertEqual(
            section.text,
            "- Added `jim-cli verify`.\n- Removed the `--legacy` flag;\n  use `--strict` instead.\n  - nested detail",
        )

    def test_fenced_code_does_not_end_the_section(self):
        section = cs.extract(fixture("fenced.md"))
        self.assertEqual(section.kind, cs.ENTRY)
        self.assertEqual(
            section.text,
            "Added the `--trace` flag:\n\n```sh\n# run it\n\njim-cli --trace\n```",
        )

    def test_longer_fence_is_closed_only_by_an_equal_or_longer_bare_fence(self):
        body = "## Changelog\n\nText.\n\n````\n```bash\n## Other\n```\n````\n\n## Tests\n"
        section = cs.extract(body)
        self.assertEqual(section.text, "Text.\n\n````\n```bash\n## Other\n```\n````")

    def test_fence_with_info_string_does_not_close(self):
        body = "## Changelog\n\nText.\n\n```\n```bash\n## Other\n```\n"
        self.assertEqual(cs.extract(body).text, "Text.\n\n```\n```bash\n## Other\n```")

    def test_unterminated_comment_is_malformed(self):
        section = cs.extract("## Changelog\n\nReal text.\n<!-- unfinished\n")
        self.assertEqual(section.kind, cs.MALFORMED)
        self.assertIsNotNone(cs.check_message(section))

    def test_none_followed_by_entries_is_malformed(self):
        section = cs.extract("## Changelog\n\nnone: x\n- real entry\n")
        self.assertEqual(section.kind, cs.MALFORMED)
        self.assertIsNotNone(cs.check_message(section))

    def test_unclosed_fence_is_malformed(self):
        section = cs.extract("## Changelog\n\n- item\n\n```rust\nfn x(){}\n")
        self.assertEqual(section.kind, cs.MALFORMED)
        self.assertIsNotNone(cs.check_message(section))

    def test_heading_inside_the_section_is_malformed(self):
        section = cs.extract("## Changelog\n\n### Added\n\n- x\n")
        self.assertEqual(section.kind, cs.MALFORMED)

    def test_none_reason_may_wrap_lines(self):
        section = cs.extract("## Changelog\n\nnone: CI only,\nno shipped change.\n")
        self.assertEqual((section.kind, section.text), (cs.NONE, "CI only,\nno shipped change."))

    def test_heading_inside_a_fence_is_not_the_section(self):
        self.assertEqual(cs.extract(fixture("heading-in-fence.md")).kind, cs.MISSING)


CUTOFF = "2026-12-06T00:00:00Z"

class ChangelogEdits(unittest.TestCase):
    def test_pr_touching_changelog_fails_and_points_to_the_section(self):
        message = cs.edit_message(["src/lib.rs", "CHANGELOG.md"], "feat/x", "2026-12-07T10:00:00Z", CUTOFF)
        self.assertIsNotNone(message)
        self.assertIn("## Changelog", message)

    def test_release_branch_pr_may_touch_changelog(self):
        self.assertIsNone(
            cs.edit_message(["CHANGELOG.md"], "release/0.2.0", "2026-12-07T10:00:00Z", CUTOFF, same_repo=True)
        )

    def test_release_branch_from_a_fork_may_not_touch_changelog(self):
        self.assertIsNotNone(
            cs.edit_message(["CHANGELOG.md"], "release/0.2.0", "2026-12-07T10:00:00Z", CUTOFF, same_repo=False)
        )

    def test_pr_without_changelog_edit_passes(self):
        self.assertIsNone(cs.edit_message(["src/lib.rs"], "feat/x", "2026-12-07T10:00:00Z", CUTOFF))

    def test_pr_opened_before_cutoff_keeps_its_changelog_edit(self):
        self.assertIsNone(cs.edit_message(["CHANGELOG.md"], "feat/x", "2026-12-05T10:00:00Z", CUTOFF))

    def test_edit_cutoff_is_a_utc_timestamp_to_the_second(self):
        # The merger sets EDIT_CUTOFF to this PR's merge time; string comparison with
        # GitHub's created_at needs exactly this form.
        self.assertRegex(cs.EDIT_CUTOFF, r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$")

    def test_missing_creation_time_is_not_exempt(self):
        self.assertIsNotNone(cs.edit_message(["CHANGELOG.md"], "feat/x", "", CUTOFF))

    def test_nested_changelog_files_are_not_the_root_changelog(self):
        self.assertIsNone(cs.edit_message(["crates/a/CHANGELOG.md"], "feat/x", "2026-12-07T10:00:00Z", CUTOFF))


class PullRequestSubjects(unittest.TestCase):
    def test_merge_and_squash_subjects_name_their_pr(self):
        self.assertEqual(cs.subject_pr_number("Merge pull request #1399 from flyingrobots/fix/x"), 1399)
        self.assertEqual(cs.subject_pr_number("ci: select the merged Jedit commit (#412)"), 412)
        self.assertIsNone(cs.subject_pr_number("docs: a direct commit with no PR"))


SHA_A = "a" * 40
SHA_B = "b" * 40
SHA_C = "c" * 40
ACCEPTED = "## Summary\n\nx\n\n## Changelog\n\n- Accepted entry.\n"
EDITED_LATER = "## Summary\n\nx\n\n## Changelog\n\n- Rewritten after the merge.\n"


def record(body, sha=SHA_A, number=7):
    return cs.build_record(body, number, sha, "2026-12-07T10:00:00Z", "main")


class Ledger(unittest.TestCase):
    def test_record_holds_the_accepted_body_its_digest_and_the_classified_section(self):
        entry = json.loads(record(ACCEPTED))
        self.assertEqual(entry["schema"], cs.LEDGER_SCHEMA)
        self.assertEqual((entry["merge_sha"], entry["pr"], entry["base_ref"]), (SHA_A, 7, "main"))
        self.assertEqual((entry["section_kind"], entry["section"]), (cs.ENTRY, "- Accepted entry."))
        self.assertEqual(entry["body_sha256"], hashlib.sha256(ACCEPTED.encode()).hexdigest())
        self.assertEqual(entry["body"], ACCEPTED)

    def test_record_of_a_body_without_a_section_says_so(self):
        entry = json.loads(record("no section here"))
        self.assertEqual(entry["section_kind"], cs.MISSING)

    def test_parse_round_trips_the_recorded_pr(self):
        self.assertEqual(cs.parse_record(record(ACCEPTED), SHA_A), cs.MergedPr(7, ACCEPTED))

    def test_entry_for_another_commit_is_refused(self):
        self.assertIsNone(cs.parse_record(record(ACCEPTED, sha=SHA_B), SHA_A))

    def test_altered_body_fails_its_digest(self):
        entry = json.loads(record(ACCEPTED))
        entry["body"] = EDITED_LATER
        self.assertIsNone(cs.parse_record(json.dumps(entry), SHA_A))

    def test_garbage_and_wrong_schema_are_refused(self):
        entry = json.loads(record(ACCEPTED))
        entry["schema"] = "other/1"
        for text in ("", "not json", "[]", "{}", json.dumps(entry)):
            self.assertIsNone(cs.parse_record(text, SHA_A), text)

    def test_release_reads_the_ledger_not_the_live_body(self):
        # The PR description was edited after the merge; only the recorded body can reach the notes.
        ledger = {SHA_A: record(ACCEPTED)}
        prs, unrecorded = cs.release_prs([cs.Commit(SHA_A, "Merge pull request #7 from x/y")], ledger.get)
        self.assertEqual(unrecorded, [])
        rendered, missing = cs.render_release("0.2.0", "2026-12-07", prs)
        self.assertEqual(missing, [])
        self.assertIn("Accepted entry.", rendered)
        self.assertNotIn("Rewritten after the merge.", rendered)

    def test_pr_commit_without_an_entry_is_reported(self):
        prs, unrecorded = cs.release_prs([cs.Commit(SHA_B, "feat: thing (#9)")], {}.get)
        self.assertEqual((prs, unrecorded), ([cs.MergedPr(9, None)], [9]))
        _, missing = cs.render_release("0.2.0", "2026-12-07", prs)
        self.assertEqual(missing, [9])

    def test_commit_with_no_entry_and_no_pr_subject_is_not_a_pr(self):
        prs, unrecorded = cs.release_prs([cs.Commit(SHA_C, "release: 0.2.0")], {}.get)
        self.assertEqual((prs, unrecorded), ([], []))

    def test_cli_record_and_release_end_to_end_in_a_git_repository(self):
        script = ROOT / "scripts/changelog_sections.py"
        with tempfile.TemporaryDirectory() as tmp:
            def git(*args):
                out = subprocess.run(
                    ["git", "-C", tmp, "-c", "user.name=t", "-c", "user.email=t@example.com", *args],
                    check=True, capture_output=True, text=True,
                )
                return out.stdout.strip()

            git("init", "-q", "-b", "main")
            (Path(tmp) / "f").write_text("1")
            git("add", "f")
            git("commit", "-q", "-m", "base")
            base = git("rev-parse", "HEAD")
            (Path(tmp) / "f").write_text("2")
            git("commit", "-q", "-am", "feat: thing (#7)")
            merge = git("rev-parse", "HEAD")
            env = {**os.environ, "PR_BODY": ACCEPTED, "PR_NUMBER": "7", "MERGE_SHA": merge,
                   "MERGED_AT": "2026-12-07T10:00:00Z", "BASE_REF": "main"}
            made = subprocess.run([sys.executable, str(script), "record"], capture_output=True, text=True, env=env)
            self.assertEqual(made.returncode, 0, made.stderr)
            git("checkout", "-q", "--orphan", "changelog-ledger")
            git("rm", "-rqf", ".")
            (Path(tmp) / "entries").mkdir()
            (Path(tmp) / "entries" / f"{merge}.json").write_text(made.stdout)
            git("add", "entries")
            git("commit", "-q", "-m", "ledger")
            git("checkout", "-q", "main")
            out = subprocess.run(
                [sys.executable, str(script), "release", base, "HEAD", "0.2.0", "--date", "2026-12-07",
                 "--ledger-ref", "changelog-ledger"],
                capture_output=True, text=True, cwd=tmp,
            )
            self.assertEqual(out.returncode, 0, out.stderr)
            self.assertEqual(out.stdout, "## [0.2.0] - 2026-12-07\n\n- (#7) Accepted entry.\n")

    def test_cli_release_refuses_a_pr_missing_from_the_ledger_unless_allowed(self):
        script = ROOT / "scripts/changelog_sections.py"
        with tempfile.TemporaryDirectory() as tmp:
            def git(*args):
                return subprocess.run(
                    ["git", "-C", tmp, "-c", "user.name=t", "-c", "user.email=t@example.com", *args],
                    check=True, capture_output=True, text=True,
                ).stdout.strip()

            git("init", "-q", "-b", "main")
            (Path(tmp) / "CHANGELOG.md").write_text("# Changelog\n\n## Unreleased\n")
            git("add", "CHANGELOG.md")
            git("commit", "-q", "-m", "base")
            base = git("rev-parse", "HEAD")
            git("commit", "-q", "--allow-empty", "-m", "feat: lost entry (#8)")
            git("branch", "empty-ledger")
            args = [sys.executable, str(script), "release", base, "HEAD", "0.2.0", "--date", "2026-12-07",
                    "--ledger-ref", "empty-ledger"]
            refused = subprocess.run([*args, "--write"], capture_output=True, text=True, cwd=tmp)
            self.assertEqual(refused.returncode, 1)
            self.assertIn("#8", refused.stderr)
            self.assertEqual((Path(tmp) / "CHANGELOG.md").read_text(), "# Changelog\n\n## Unreleased\n")
            allowed = subprocess.run([*args, "--allow-missing"], capture_output=True, text=True, cwd=tmp)
            self.assertEqual(allowed.returncode, 0)
            self.assertIn("warning: #8", allowed.stderr)

    def test_cli_record_refuses_a_malformed_merge_sha(self):
        env = {**os.environ, "PR_BODY": "x", "PR_NUMBER": "7", "MERGE_SHA": "abc", "MERGED_AT": "", "BASE_REF": "main"}
        run = subprocess.run(
            [sys.executable, str(ROOT / "scripts/changelog_sections.py"), "record"],
            capture_output=True, text=True, env=env,
        )
        self.assertEqual(run.returncode, 2)


class Render(unittest.TestCase):
    def test_release_section_lists_entries_with_pr_refs_and_skips_none(self):
        prs = [
            cs.MergedPr(7, fixture("paragraphs.md")),
            cs.MergedPr(8, fixture("none.md")),
            cs.MergedPr(9, fixture("list.md")),
        ]
        rendered, missing = cs.render_release("0.2.0", "2026-12-05", prs)
        self.assertEqual(missing, [])
        self.assertEqual(
            rendered,
            "## [0.2.0] - 2026-12-05\n\n"
            "- (#7) The reader accepts empty ropes.\n\n"
            "  An empty rope now reads back as zero\n  bytes instead of failing.\n"
            "- (#9) Added `jim-cli verify`.\n"
            "- (#9) Removed the `--legacy` flag;\n  use `--strict` instead.\n  - nested detail\n",
        )

    def test_fenced_block_stays_inside_its_entry(self):
        rendered, _ = cs.render_release("0.2.0", "2026-12-05", [cs.MergedPr(5, fixture("fenced.md"))])
        self.assertEqual(
            rendered,
            "## [0.2.0] - 2026-12-05\n\n"
            "- (#5) Added the `--trace` flag:\n\n  ```sh\n  # run it\n\n  jim-cli --trace\n  ```\n",
        )

    def test_unreadable_pr_is_reported_not_fatal(self):
        rendered, missing = cs.render_release("0.2.0", "2026-12-05", [cs.MergedPr(5, None)])
        self.assertEqual((rendered, missing), ("## [0.2.0] - 2026-12-05\n", [5]))

    def test_section_that_is_only_a_fence_keeps_the_fence_closed(self):
        body = "## Changelog\n\n```\ncode\n```\n"
        rendered, _ = cs.render_release("0.2.0", "2026-12-05", [cs.MergedPr(7, body)])
        self.assertEqual(rendered, "## [0.2.0] - 2026-12-05\n\n- (#7)\n\n  ```\n  code\n  ```\n")

    def test_prose_after_a_list_continues_the_last_item(self):
        body = "## Changelog\n\n- a\n- b\n\nMore about b.\n"
        rendered, _ = cs.render_release("0.2.0", "2026-12-05", [cs.MergedPr(3, body)])
        self.assertEqual(rendered, "## [0.2.0] - 2026-12-05\n\n- (#3) a\n- (#3) b\n\n  More about b.\n")

    def test_prs_without_a_valid_section_are_reported_not_rendered(self):
        prs = [cs.MergedPr(3, fixture("missing.md")), cs.MergedPr(4, fixture("empty.md"))]
        rendered, missing = cs.render_release("0.2.0", "2026-12-05", prs)
        self.assertEqual(missing, [3, 4])
        self.assertEqual(rendered, "## [0.2.0] - 2026-12-05\n")

    def test_release_folds_legacy_unreleased_text_and_leaves_empty_unreleased(self):
        changelog = "# Changelog\n\n## Unreleased\n\n- legacy entry\n\n## [0.1.0] - 2026-01-01\n\n- old\n"
        section = "## [0.2.0] - 2026-12-05\n\n- new (#9)\n"
        self.assertEqual(
            cs.insert_release(changelog, section),
            "# Changelog\n\n## Unreleased\n\n## [0.2.0] - 2026-12-05\n\n- new (#9)\n\n- legacy entry\n\n"
            "## [0.1.0] - 2026-01-01\n\n- old\n",
        )

    def test_bracketed_unreleased_heading_is_recognised(self):
        changelog = "# Changelog\n\n## [Unreleased]\n\n## [0.1.0]\n"
        out = cs.insert_release(changelog, "## [0.2.0] - 2026-12-05\n\n- new (#9)\n")
        self.assertEqual(out, "# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-12-05\n\n- new (#9)\n\n## [0.1.0]\n")

    def test_existing_release_heading_receives_entries_above_its_text(self):
        changelog = "# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-12-05\n\n- scaffolded\n\n## [0.1.0]\n"
        out = cs.insert_release(changelog, "## [0.2.0] - 2026-12-05\n\n- new (#9)\n")
        self.assertEqual(
            out,
            "# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-12-05\n\n- new (#9)\n\n- scaffolded\n\n## [0.1.0]\n",
        )

    def test_existing_release_heading_with_another_date_is_refused(self):
        changelog = "# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-12-10\n\n- scaffolded\n"
        with self.assertRaises(ValueError):
            cs.insert_release(changelog, "## [0.2.0] - 2026-12-11\n\n- new (#9)\n")

    def test_second_write_of_the_same_entries_is_refused(self):
        changelog = "# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-12-05\n\n- new (#9)\n"
        with self.assertRaises(ValueError):
            cs.insert_release(changelog, "## [0.2.0] - 2026-12-05\n\n- new (#9)\n")

    def test_legacy_entry_citing_the_same_pr_does_not_block_the_write(self):
        changelog = "# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-12-05\n\n- Legacy wording (#9).\n"
        out = cs.insert_release(changelog, "## [0.2.0] - 2026-12-05\n\n- (#9) new\n")
        self.assertIn("- (#9) new\n\n- Legacy wording (#9).", out)

    def test_unreleased_heading_at_end_of_file_gets_a_blank_line(self):
        out = cs.insert_release("# Changelog\n\n## Unreleased", "## [1.0] - 2026-12-05\n\n- (#1) x\n")
        self.assertEqual(out, "# Changelog\n\n## Unreleased\n\n## [1.0] - 2026-12-05\n\n- (#1) x\n")

    def test_changelog_without_unreleased_heading_is_refused(self):
        with self.assertRaises(ValueError):
            cs.insert_release("# Changelog\n", "## [0.2.0]\n")


if __name__ == "__main__":
    unittest.main()
