# SPDX-License-Identifier: Apache-2.0
# © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
"""Resolve historical release evidence against the caller's reviewed archive pin."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from typing import NoReturn

from changelog_git import blob, git

_PROVENANCE = ("original_event", "corroborated_recovery")
_BINDINGS = {"commit", "pr", "sha256", "provenance", "sources", "approval"}


@dataclass(frozen=True)
class Legacy:
    pr: int
    text: str
    provenance: str
    blob: str
    approval: str


def _unique(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("Duplicate legacy field")
    return result


def _invalid_number(_: str) -> NoReturn:
    raise ValueError("Legacy evidence only admits integer numbers")


def _document(archive: str, path: str) -> tuple[str, dict[str, object]]:
    directory, name = path.rsplit("/", 1)
    entries = git("ls-tree", "-z", f"{archive}:{directory}").split(b"\0")
    target = name.encode("ascii")
    matches = [
        entry for entry in entries if entry.partition(b"\t")[2].lower() == target
    ]
    if len(matches) != 1:
        raise ValueError(f"Missing or conflicting historical evidence at {path}")
    header, _, actual = matches[0].partition(b"\t")
    if actual != target or not header.startswith(b"100644 blob "):
        raise ValueError(f"Irregular historical evidence at {path}")
    oid = header.removeprefix(b"100644 blob ").decode("ascii")
    try:
        value: object = json.loads(
            blob(oid).decode("utf-8"),
            object_pairs_hook=_unique,
            parse_constant=_invalid_number,
            parse_float=_invalid_number,
        )
    except (ValueError, RecursionError) as error:
        raise ValueError(f"Invalid historical evidence at {path}") from error
    if not isinstance(value, dict) or not value:
        raise ValueError(f"Expected a JSON object at {path}")
    return oid, value


def _reference(value: object) -> str:
    if (
        not isinstance(value, str)
        or not value
        or value != value.strip()
        or not value.isprintable()
    ):
        raise ValueError("Expected a nonempty legacy reference")
    return value


def _bindings(record: dict[str, object], commit: str) -> tuple[int, str, str]:
    if record.keys() != _BINDINGS or record["commit"] != commit:
        raise ValueError("Invalid historical fields or merge identity")
    pr = record["pr"]
    if type(pr) is not int or pr <= 0:
        raise ValueError("Invalid historical PR number")
    provenance = record["provenance"]
    if not isinstance(provenance, str) or provenance not in _PROVENANCE:
        raise ValueError("Unestablished historical provenance")
    sources = record["sources"]
    if not isinstance(sources, list) or not sources:
        raise ValueError("Missing historical sources")
    if len({_reference(source) for source in sources}) != len(sources):
        raise ValueError("Repeated historical source")
    return pr, provenance, _reference(record["approval"])


def read_legacy(archive: str, commit: str) -> Legacy:
    """A reviewed archive is the trust input. Neither a working copy nor a live PR is evidence."""
    oid, record = _document(archive, f".changelog/legacy/{commit}.json")
    _, approval = _document(archive, f".changelog/approvals/{commit}.json")
    text = record.pop("text", None)
    if not isinstance(text, str) or not text.strip():
        raise ValueError("Missing historical release text")
    pr, provenance, reference = _bindings(record, commit)
    # Validate independently because True and 1 compare equal in Python dictionaries.
    _bindings(approval, commit)
    if (
        record != approval
        or record["sha256"] != hashlib.sha256(text.encode("utf-8")).hexdigest()
    ):
        raise ValueError(f"Historical approval does not match the record for {commit}")
    return Legacy(pr=pr, text=text, provenance=provenance, blob=oid, approval=reference)
