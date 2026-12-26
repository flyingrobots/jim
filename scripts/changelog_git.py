# SPDX-License-Identifier: Apache-2.0
# © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
"""Read committed objects without replacement refs, lazy fetches or a checkout."""

import os
import re
import subprocess

MAX_FRAGMENT_BYTES = 64 * 1024
FULL_ID = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})")


def git(*args: str) -> bytes:
    env = {
        **os.environ,
        "GIT_NO_REPLACE_OBJECTS": "1",
        "GIT_NO_LAZY_FETCH": "1",
        "GIT_ALLOW_PROTOCOL": "",
        "GIT_TERMINAL_PROMPT": "0",
        "LC_ALL": "C",
    }
    result = subprocess.run(
        ["git", *args],
        env=env,
        stdin=subprocess.DEVNULL,
        check=False,
        capture_output=True,
        timeout=30,
    )
    if result.returncode or result.stderr:
        raise ValueError(
            f"Git {args[0]} failed or reported an ambiguous or incomplete object"
        )
    return result.stdout


def blob(oid: str) -> bytes:
    if (
        not FULL_ID.fullmatch(oid)
        or int(git("cat-file", "-s", oid)) > MAX_FRAGMENT_BYTES
    ):
        raise ValueError("invalid or oversized release blob")
    return git("cat-file", "blob", oid)


def resolve(ref: str, *, pinned: bool = False) -> str:
    """Accept one ref or exact object name. Never accept revision ranges or searches."""
    if not FULL_ID.fullmatch(ref):
        if pinned or ref.startswith("-") or not re.fullmatch(r"[A-Za-z0-9_./-]+", ref):
            raise ValueError("expected a full commit ID or unambiguous ref")
        if (
            ref != "HEAD"
            and not git(
                "rev-parse", "--symbolic-full-name", "--verify", "--end-of-options", ref
            ).strip()
        ):
            raise ValueError("boundary is not a ref")
    oid = (
        git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}")
        .decode()
        .strip()
    )
    if FULL_ID.fullmatch(ref) and oid != ref:
        raise ValueError("pin must name a commit")
    return oid
