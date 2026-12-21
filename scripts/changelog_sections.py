#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
# © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
"""Validate a committed fragment or render an offline first-parent release."""

from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import sys
import tempfile
from collections.abc import Sequence
from pathlib import Path
from subprocess import TimeoutExpired
from typing import NamedTuple

from changelog_git import resolve
from changelog_history import candidate, history

MISSING, EMPTY, NONE, ENTRY, MALFORMED = (
    "missing",
    "empty",
    "none",
    "entry",
    "malformed",
)
_HEADING = re.compile(r"^##\s+changelog\s*$", re.IGNORECASE)
_NEXT_HEADING = re.compile(r"^#{1,2}\s")
_ANY_HEADING = re.compile(r"^ {0,3}#{1,6}\s")
_COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)
_NONE = re.compile(r"^none:\s*(.*)$", re.IGNORECASE | re.DOTALL)
_UNRELEASED = re.compile(r"^## \[?Unreleased\]?[ \t]*$", re.IGNORECASE | re.MULTILINE)
_NEXT_RELEASE = re.compile(r"^## ", re.MULTILINE)
_LIST_ITEM = re.compile(r"^((?:[-*+]|\d+[.)])\s+)(.*)$")
_FENCE_OPEN = re.compile(r"^ {0,3}(`{3,}|~{3,})")
# A release list continuation adds two spaces to the author's opening fence.
_LIST_FENCE_OPEN = re.compile(r"^ {0,5}(`{3,}|~{3,})")


class Section(NamedTuple):
    kind: str
    text: str


class MergedPr(NamedTuple):
    number: int
    body: str | None


class MarkdownLine(NamedTuple):
    text: str
    outside: bool
    nested: bool
    closing: bool

    def continuation(self) -> str:
        """Indent once. Align only the closer so code keeps its original margin."""
        if not self.text or self.nested:
            return self.text
        return "  " + (self.text.lstrip(" ") if self.closing else self.text)


def _outside_fences(lines: Sequence[str]) -> list[bool]:
    return [line.outside for line in _scan_fences(lines)[0]]


def _scan_fences(lines: Sequence[str]) -> tuple[list[MarkdownLine], bool]:
    """Classify a complete document before splitting paragraphs or adding list indentation."""
    result: list[MarkdownLine] = []
    closing: re.Pattern[str] | None = None
    in_list = False
    nested = False
    for line in lines:
        if closing:
            ends = bool(closing.fullmatch(line))
            result.append(MarkdownLine(line, False, nested, ends))
            if ends:
                closing = None
            continue
        if line and not line.startswith(" "):
            in_list = bool(_LIST_ITEM.match(line))
        opener = (_LIST_FENCE_OPEN if in_list else _FENCE_OPEN).match(line)
        nested = bool(opener and opener.start(1) > 3)
        result.append(MarkdownLine(line, not opener, nested, False))
        if opener:
            # A flush fence can contain a literal delimiter indented four spaces.
            margin = 5 if nested else 3
            fence = opener.group(1)
            closing = re.compile(
                rf" {{0,{margin}}}{re.escape(fence[0])}{{{len(fence)},}}\s*"
            )
    return result, closing is not None


def extract(body: str) -> Section:
    """Return the PR body's `## Changelog` section, classified."""
    lines = _COMMENT.sub("", body.replace("\r\n", "\n")).split("\n")
    outside = _outside_fences(lines)
    start = next(
        (i for i, line in enumerate(lines) if outside[i] and _HEADING.match(line)), None
    )
    if start is None:
        return Section(MISSING, "")
    end = next(
        (
            i
            for i in range(start + 1, len(lines))
            if outside[i] and _NEXT_HEADING.match(lines[i])
        ),
        len(lines),
    )
    return _classify(lines[start + 1 : end])


def _classify(body_lines: Sequence[str]) -> Section:
    outside = _outside_fences(body_lines)
    text = re.sub(
        r"\n{3,}", "\n\n", "\n".join(line.rstrip() for line in body_lines).strip("\n")
    )
    if not text.strip():
        return Section(EMPTY, "")
    if _scan_fences(body_lines)[1]:
        return Section(MALFORMED, "an unclosed code fence")
    if "<!--" in text:
        return Section(MALFORMED, "an unterminated `<!--` comment")
    if any(
        outside[i] and _ANY_HEADING.match(line) for i, line in enumerate(body_lines)
    ):
        return Section(MALFORMED, "a heading inside the section")
    none = _NONE.match(text.strip())
    if none:
        reason = none.group(1).strip()
        if "\n\n" in reason or any(
            _LIST_ITEM.match(line.lstrip()) or _NONE.match(line.lstrip())
            for line in reason.split("\n")
        ):
            return Section(MALFORMED, "entries after `none:`")
        return Section(NONE, reason) if reason else Section(EMPTY, "")
    return Section(ENTRY, text)


def check_message(section: Section) -> str | None:
    """Return why a PR body fails the changelog check, or None when it passes."""
    if section.kind == MISSING:
        return "The PR description is missing a `## Changelog` section (a line reading exactly `## Changelog`)."
    if section.kind == EMPTY:
        return "The `## Changelog` section is empty: describe the change, or write `none: <reason>`."
    if section.kind == MALFORMED:
        return f"The `## Changelog` section has {section.text}; `none: <reason>` must be the whole section."
    return None


def _blocks(text: str) -> list[list[MarkdownLine]]:
    """Split only on blank lines outside code, retaining the original list context."""
    lines, unfinished = _scan_fences(text.split("\n"))
    if unfinished:
        raise ValueError("unclosed code fence in entry")
    blocks: list[list[MarkdownLine]] = [[]]
    for line in lines:
        if line.outside and not line.text.strip():
            blocks.append([])
        else:
            blocks[-1].append(line)
    return [block for block in blocks if block]


def _render_entry(number: int, text: str, reconstructed: bool = False) -> list[str]:
    """Attach PR references to top-level items, preserving literal code."""
    ref = f"(#{number})" + (" **Reconstructed**" if reconstructed else "")
    out: list[str] = []
    for block in _blocks(text):
        first = block[0]
        if first.outside and _LIST_ITEM.match(first.text):
            for line in block:
                top = _LIST_ITEM.match(line.text) if line.outside else None
                out.append(f"{top.group(1)}{ref} {top.group(2)}" if top else line.text)
            continue
        if out:
            out.append("")
        elif not first.outside:
            out.extend([f"- {ref}", ""])
        else:
            out.append(f"- {ref} {first.text}")
            block = block[1:]
        out.extend(line.continuation() for line in block)
    return out


def render_release(
    version: str, date: str, prs: Sequence[MergedPr]
) -> tuple[str, list[int]]:
    """Render the release section; return it with the PRs lacking a valid section."""
    entries: list[str] = []
    missing: list[int] = []
    for pr in prs:
        section = extract(pr.body) if pr.body is not None else Section(MISSING, "")
        if section.kind == ENTRY:
            entries.extend(_render_entry(pr.number, section.text))
        elif section.kind != NONE:
            missing.append(pr.number)
    heading = f"## [{version}] - {date}\n"
    return (heading + "\n" + "\n".join(entries) + "\n" if entries else heading), missing


def insert_release(changelog: str, section: str) -> str:
    """Put the release section under an emptied Unreleased heading, folding legacy Unreleased text in."""
    if not changelog.endswith("\n"):
        changelog += "\n"
    release_heading, _, entries = section.partition("\n")
    entries = entries.strip("\n")
    version = release_heading.split("]")[0] + "]"
    lines = changelog.split("\n")
    marked, unfinished = _scan_fences(lines)
    if unfinished:
        raise ValueError("unclosed code fence in CHANGELOG.md")
    headings = "\n".join(
        line.text if line.outside else " " * len(line.text) for line in marked
    )
    existing = re.search("^" + re.escape(version) + ".*$", headings, re.MULTILINE)
    if existing is not None:
        # A release-prep scaffold already wrote this heading: put the entries first under it.
        if existing.group(0).rstrip() != release_heading.rstrip():
            raise ValueError(
                f"CHANGELOG.md has `{existing.group(0)}`, not `{release_heading}`: pass its --date"
            )
        cut = existing.end() + 1
        following = _NEXT_RELEASE.search(headings, cut)
        body = changelog[
            cut : following.start() if following else len(changelog)
        ].strip("\n")
        if not entries or body == entries or body.startswith(entries + "\n"):
            return changelog
        return (
            changelog[:cut]
            + ("\n" + entries + "\n" if entries else "")
            + changelog[cut:]
        )
    heading = _UNRELEASED.search(headings)
    if heading is None:
        raise ValueError("CHANGELOG.md has no `## Unreleased` heading")
    body_start = heading.end() + 1
    following = _NEXT_RELEASE.search(headings, body_start)
    body_end = following.start() if following else len(changelog)
    legacy = changelog[body_start:body_end].strip("\n")
    parts = (
        [release_heading]
        + ([entries] if entries else [])
        + ([legacy] if legacy else [])
    )
    release = "\n\n".join(parts) + "\n"
    tail = changelog[body_end:]
    return changelog[:body_start] + "\n" + release + ("\n" + tail if tail else "")


def parse_fragment(raw: str) -> Section:
    if "\0" in raw or "\ufeff" in raw or "\r" in raw.replace("\r\n", ""):
        raise ValueError("invalid fragment encoding")
    lines = _COMMENT.sub("", raw.replace("\r\n", "\n")).split("\n")
    section = _classify(lines)
    if section.kind not in (ENTRY, NONE):
        raise ValueError(f"{section.kind} fragment {section.text}")
    if section.kind == ENTRY and any(
        outside and _NONE.match(line.strip())
        for line, outside in zip(lines, _outside_fences(lines))
    ):
        raise ValueError("mixed omission and public entry")
    return section


def _write(section: str) -> None:
    path = Path("CHANGELOG.md")
    if path.is_symlink() or not path.is_file():
        raise ValueError("expected a regular CHANGELOG.md")
    original = path.read_bytes().decode("utf-8")
    result = insert_release(original, section)
    if result == original:
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as output:
        output.write(result.encode("utf-8"))
        os.fchmod(output.fileno(), path.stat().st_mode & 0o777)
    os.replace(output.name, path)


def _release(args: argparse.Namespace) -> None:
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.+-]*", args.version):
        raise ValueError("invalid release version")
    date = datetime.date.fromisoformat(args.date).isoformat()
    start, end = resolve(args.start), resolve(args.end)
    entries: list[str] = []
    rows = []
    for item in history(start, end, args.cutover, args.archive):
        section = parse_fragment(item.text)
        if section.kind == ENTRY:
            entries.extend(
                _render_entry(
                    item.pr, section.text, item.provenance == "corroborated_recovery"
                )
            )
        rows.append(
            {
                "commit": item.commit,
                "path": item.path,
                "blob": item.blob,
                "pr": item.pr,
                "disposition": section.kind,
                "provenance": item.provenance,
                "approval": item.approval,
                "reason": section.text if section.kind == NONE else None,
            }
        )
    report = json.dumps(
        {
            "from": start,
            "to": end,
            "cutover": args.cutover,
            "archive": args.archive,
            "version": args.version,
            "date": date,
            "attribution": "unverified offline",
            "coverage": rows,
        },
        sort_keys=True,
    )
    section_text = f"## [{args.version}] - {date}\n"
    if entries:
        section_text += "\n" + "\n".join(entries) + "\n"
    if args.write:
        _write(section_text)
    else:
        sys.stdout.buffer.write(section_text.encode("utf-8"))
    print(report, file=sys.stderr)


def _check(args: argparse.Namespace) -> None:
    if not re.fullmatch("[1-9][0-9]*", args.pr):
        raise ValueError("invalid PR number")
    release = args.same_repo and args.head_ref.startswith("release/")
    record = candidate(args.base, args.candidate, int(args.pr), release, args.bootstrap)
    parse_fragment(record.text)
    print(
        json.dumps(
            {
                "commit": record.commit,
                "path": record.path,
                "blob": record.blob,
                "pr": record.pr,
            }
        )
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True)
    check = commands.add_parser("check", allow_abbrev=False)
    for option in ("--base", "--candidate", "--pr", "--head-ref"):
        check.add_argument(option, required=True)
    check.add_argument("--same-repo", action="store_true")
    check.add_argument("--bootstrap", action="store_true")
    check.set_defaults(run=_check)
    release = commands.add_parser("release", allow_abbrev=False)
    for name in ("start", "end", "version"):
        release.add_argument(name)
    release.add_argument("--cutover", required=True)
    release.add_argument("--archive")
    release.add_argument(
        "--date",
        default=datetime.datetime.now(datetime.timezone.utc).date().isoformat(),
    )
    release.add_argument("--write", action="store_true")
    release.set_defaults(run=_release)
    args = parser.parse_args()
    try:
        args.run(args)
    except (ValueError, OSError, TimeoutExpired, RecursionError) as error:
        print(json.dumps({"error": str(error)}), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
