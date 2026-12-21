#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
"""Check the PR `## Changelog` extractor, the PR-body check and the release renderer."""

import importlib.util
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "scripts/tests/fixtures/changelog"
_spec = importlib.util.spec_from_file_location(
    "changelog_sections", ROOT / "scripts/changelog_sections.py"
)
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
        self.assertEqual(
            section.text, "CI configuration only, no shipped behaviour changes."
        )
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
        body = (
            "## Changelog\n\nText.\n\n````\n```bash\n## Other\n```\n````\n\n## Tests\n"
        )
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
        self.assertEqual(
            (section.kind, section.text), (cs.NONE, "CI only,\nno shipped change.")
        )

    def test_heading_inside_a_fence_is_not_the_section(self):
        self.assertEqual(cs.extract(fixture("heading-in-fence.md")).kind, cs.MISSING)


class Render(unittest.TestCase):
    def test_fence_matrix_preserves_repeated_insertion(self):
        from itertools import product

        prefixes = (
            "- Item\n",
            "Example\n\n",
            "Example\n",
            "- Item\n\n",
            "",
            "Example\n\n- Item\n\n",
            "- Item\n\nExample\n\n",
            "- Item\n\n  continuation\n\n",
        )
        accepted = 0
        failures = []
        for intro, start, end, literal, fence in product(
            prefixes, range(6), range(6), range(8), ("~~~", "```")
        ):
            raw = (
                intro
                + start * " "
                + fence
                + "py\n"
                + literal * " "
                + fence
                + "\nsample\n"
                + end * " "
                + fence
            )
            try:
                parsed = cs.parse_fragment(raw)
            except ValueError:
                continue
            accepted += 1
            section = (
                "## [1] - 2026-12-20\n\n"
                + "\n".join(cs._render_entry(1, parsed.text))
                + "\n"
            )
            first = cs.insert_release("## Unreleased\n", section)
            try:
                if cs.insert_release(first, section) != first:
                    failures.append(raw)
            except ValueError:
                failures.append(raw)
        self.assertEqual(len(failures), 0, failures[:2])
        self.assertEqual(accepted, 2304)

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
        rendered, _ = cs.render_release(
            "0.2.0", "2026-12-05", [cs.MergedPr(5, fixture("fenced.md"))]
        )
        self.assertEqual(
            rendered,
            "## [0.2.0] - 2026-12-05\n\n"
            "- (#5) Added the `--trace` flag:\n\n  ```sh\n  # run it\n\n  jim-cli --trace\n  ```\n",
        )

    def test_unreadable_pr_is_reported_not_fatal(self):
        rendered, missing = cs.render_release(
            "0.2.0", "2026-12-05", [cs.MergedPr(5, None)]
        )
        self.assertEqual((rendered, missing), ("## [0.2.0] - 2026-12-05\n", [5]))

    def test_section_that_is_only_a_fence_keeps_the_fence_closed(self):
        body = "## Changelog\n\n```\ncode\n```\n"
        rendered, _ = cs.render_release("0.2.0", "2026-12-05", [cs.MergedPr(7, body)])
        self.assertEqual(
            rendered, "## [0.2.0] - 2026-12-05\n\n- (#7)\n\n  ```\n  code\n  ```\n"
        )

    def test_prose_after_a_list_continues_the_last_item(self):
        body = "## Changelog\n\n- a\n- b\n\nMore about b.\n"
        rendered, _ = cs.render_release("0.2.0", "2026-12-05", [cs.MergedPr(3, body)])
        self.assertEqual(
            rendered,
            "## [0.2.0] - 2026-12-05\n\n- (#3) a\n- (#3) b\n\n  More about b.\n",
        )

    def test_prs_without_a_valid_section_are_reported_not_rendered(self):
        prs = [
            cs.MergedPr(3, fixture("missing.md")),
            cs.MergedPr(4, fixture("empty.md")),
        ]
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
        self.assertEqual(
            out,
            "# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-12-05\n\n- new (#9)\n\n## [0.1.0]\n",
        )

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

    def test_second_write_of_the_same_entries_is_idempotent(self):
        changelog = (
            "# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-12-05\n\n- new (#9)\n"
        )
        self.assertEqual(
            changelog,
            cs.insert_release(changelog, "## [0.2.0] - 2026-12-05\n\n- new (#9)\n"),
        )

    def test_legacy_entry_citing_the_same_pr_does_not_block_the_write(self):
        changelog = "# Changelog\n\n## [Unreleased]\n\n## [0.2.0] - 2026-12-05\n\n- Legacy wording (#9).\n"
        out = cs.insert_release(changelog, "## [0.2.0] - 2026-12-05\n\n- (#9) new\n")
        self.assertIn("- (#9) new\n\n- Legacy wording (#9).", out)

    def test_unreleased_heading_at_end_of_file_gets_a_blank_line(self):
        out = cs.insert_release(
            "# Changelog\n\n## Unreleased", "## [1.0] - 2026-12-05\n\n- (#1) x\n"
        )
        self.assertEqual(
            out, "# Changelog\n\n## Unreleased\n\n## [1.0] - 2026-12-05\n\n- (#1) x\n"
        )

    def test_changelog_without_unreleased_heading_is_refused(self):
        with self.assertRaises(ValueError):
            cs.insert_release("# Changelog\n", "## [0.2.0]\n")


if __name__ == "__main__":
    unittest.main()
