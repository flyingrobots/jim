# SPDX-License-Identifier: Apache-2.0
# © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
"""Classify first-parent integrations and validate the permanent release namespace."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from changelog_git import blob, git, resolve
from changelog_legacy import read_legacy

ROOT = ".changelog"
MARKER = ROOT + "/format-v1"
FRAGMENT = re.compile(r"\.changelog/fragments/([1-9][0-9]*)\.md")
REGULAR = "100644"


@dataclass(frozen=True)
class Record:
    commit: str
    path: str
    blob: str
    pr: int
    text: str
    provenance: str = "fragment"
    approval: str | None = None


def marker(commit: str) -> bool:
    line = git("ls-tree", "-z", commit, "--", MARKER)
    if not line:
        return False
    mode, kind, oid = line.partition(b"\t")[0].decode().split()
    if mode != REGULAR or kind != "blob" or blob(oid) != b"1\n":
        raise ValueError("invalid format marker")
    return True


def _reserved(path: str) -> bool:
    folded = unicodedata.normalize("NFKC", path).casefold().replace("\\", "/")
    parts = [part.rstrip(". ") for part in folded.split("/")]
    if parts[0] != ROOT:
        return False
    if not path.startswith(ROOT + "/") or len(parts) < 2:
        raise ValueError("invalid changelog namespace")
    return parts[1] not in ("approvals", "legacy") or not path.startswith(
        ROOT + "/" + parts[1] + "/"
    )


def addition(parent: str, commit: str, *, transition: bool) -> Record:
    if len(git("rev-list", "--parents", "-1", commit, "--").split()) > 3:
        raise ValueError("multiple topic parents are unsupported")
    fields = git(
        "diff-tree",
        "--no-commit-id",
        "--no-renames",
        "--no-abbrev",
        "--raw",
        "-r",
        "-z",
        parent,
        commit,
        "--",
    ).split(b"\0")
    record = None
    marked = False
    for header, raw_path in zip(fields[::2], fields[1::2]):
        path = raw_path.decode("utf-8", "surrogateescape")
        if not _reserved(path):
            continue
        _, mode, _, oid, status = header.decode("ascii").split()
        if status != "A" or mode != REGULAR:
            raise ValueError("release records must be new non-executable regular files")
        if path == MARKER and transition and not marked:
            marked = blob(oid) == b"1\n"
            continue
        match = FRAGMENT.fullmatch(path)
        if not match or record:
            raise ValueError("expected exactly one canonical fragment path")
        record = Record(commit, path, oid, int(match[1]), blob(oid).decode("utf-8"))
    if not record or marked != transition:
        raise ValueError("missing fragment or cutover marker")
    return record


def candidate(base: str, head: str, pr: int, release: bool, bootstrap: bool) -> Record:
    parent = resolve(base, pinned=True)
    commit = resolve(head, pinned=True)
    transition = not marker(parent)
    if transition != bootstrap:
        raise ValueError("unexpected cutover state")
    if transition:
        _before(parent)
    record = addition(parent, commit, transition=transition)
    if record.pr != pr:
        raise ValueError("fragment number does not match the pull request")
    if not release and git(
        "diff-tree",
        "--no-commit-id",
        "-r",
        "--no-renames",
        parent,
        commit,
        "--",
        "CHANGELOG.md",
    ):
        raise ValueError(
            "only a same-repository release branch may change CHANGELOG.md"
        )
    return record


def _chain(tip: str) -> list[str]:
    return (
        git("rev-list", "--first-parent", "--reverse", tip, "--").decode().splitlines()
    )


def _boundaries(start: str, end: str, pin: str) -> list[str]:
    if git("rev-parse", "--is-shallow-repository").strip() != b"false":
        raise ValueError("complete Git history required")
    chain = _chain(end)
    if start not in chain:
        raise ValueError("FROM must be a first-parent ancestor of TO")
    if pin not in chain:
        chain = _chain(pin)
        if end not in chain:
            raise ValueError("TO and the cutover must be on one first-parent chain")
    i = chain.index(pin)
    if not i or not marker(pin) or marker(chain[i - 1]):
        raise ValueError("cutover pin does not identify the first marker")
    _before(chain[i - 1])
    return chain


def _before(parent: str) -> None:
    if git("log", "--first-parent", "--format=%H", parent, "--", MARKER):
        raise ValueError("format marker existed before the cutover")
    for path in git("ls-tree", "-z", "--name-only", "-r", parent).split(b"\0"):
        if _reserved(path.decode("utf8", "surrogateescape")):
            raise ValueError("fragment namespace predates cutover")


def history(base: str, tip: str, cutover: str, archive: str | None) -> list[Record]:
    start, end = resolve(base), resolve(tip)
    pin = resolve(cutover, pinned=True)
    source = resolve(archive, pinned=True) if archive else None
    chain = _boundaries(start, end, pin)
    boundary, first, last = chain.index(pin), chain.index(start) + 1, chain.index(end)
    records: list[Record] = []
    seen: set[int] = set()
    for index in range(min(first, boundary), last + 1):
        commit = chain[index]
        if index < boundary:
            if not source:
                raise ValueError(f"unestablished historical evidence for {commit}")
            old = read_legacy(source, commit)
            item = Record(
                commit,
                f"{ROOT}/legacy/{commit}.json",
                old.blob,
                old.pr,
                old.text,
                old.provenance,
                old.approval,
            )
        else:
            item = addition(chain[index - 1], commit, transition=index == boundary)
        if item.pr in seen:
            raise ValueError(f"duplicate PR identity {item.pr}")
        seen.add(item.pr)
        if index >= first:
            records.append(item)
    return records
