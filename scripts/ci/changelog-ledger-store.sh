#!/usr/bin/env bash
# Store one changelog ledger entry on the `changelog-ledger` branch through the contents API.
#
# Usage: changelog-ledger-store.sh ENTRY_FILE
# Environment: GH_TOKEN, GITHUB_REPOSITORY, MERGE_SHA, PR_NUMBER.
#
# Append-only: an entry that already exists is left untouched (the contents API also refuses
# a write without the existing blob's id). The branch is created from an empty root commit on
# first use. Nothing here touches the default branch.
main() {
  if ((BASH_VERSINFO[0] < 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] < 2))); then
    printf 'requires Bash >= 5.2; got %s\n' "$BASH_VERSION" >&2 || :
    return 2
  fi
  set -euo pipefail
  shopt -s inherit_errexit

  local entry_file=${1:?usage: changelog-ledger-store.sh ENTRY_FILE}
  local repo=${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is required}
  local sha=${MERGE_SHA:?MERGE_SHA is required}
  local pr=${PR_NUMBER:?PR_NUMBER is required}
  local branch=changelog-ledger
  local api="repos/$repo"
  local path="entries/$sha.json"
  local attempt max_attempts=3 lookup_status=0
  local retry_delay_seconds=${LEDGER_RETRY_DELAY_SECONDS:-2}

  [[ $sha =~ ^[0-9a-f]{40}$ ]] || {
    printf 'MERGE_SHA is not a full commit id: %s\n' "$sha" >&2 || :
    return 2
  }
  [[ -s $entry_file ]] || {
    printf 'entry file is missing or empty: %s\n' "$entry_file" >&2 || :
    return 2
  }

  if ! gh api "$api/git/ref/heads/$branch" >/dev/null 2>&1; then
    # A concurrent run may create the branch first; creation failing is fine if the branch now exists.
    create_branch "$api" "$branch" || gh api "$api/git/ref/heads/$branch" >/dev/null
  fi

  for ((attempt = 1; attempt <= max_attempts; attempt++)); do
    if entry_exists "$api" "$branch" "$path"; then
      printf 'ledger entry for %s already exists; left untouched\n' "$sha"
      return 0
    elif ((lookup_status == 1)); then
      # Absent (404): write it. The API refuses a PUT to an existing path without its blob id.
      if gh api --method PUT "$api/contents/$path" \
        -f message="ledger: #$pr at $sha" \
        -f branch="$branch" \
        -f content="$(base64 <"$entry_file" | tr -d '\n')" >/dev/null; then
        printf 'recorded #%s at %s\n' "$pr" "$sha"
        return 0
      fi
    fi
    printf 'attempt %d of %d failed\n' "$attempt" "$max_attempts" >&2 || :
    ((attempt < max_attempts)) && sleep $((attempt * retry_delay_seconds))
  done
  return 1
}

# Sets lookup_status: 0 = exists, 1 = absent (HTTP 404), 2 = the lookup itself failed. Returns 0 only for exists.
entry_exists() {
  local output
  if output=$(gh api "$1/contents/$3?ref=$2" 2>&1); then
    lookup_status=0
    return 0
  fi
  if [[ $output == *"404"* || $output == *"Not Found"* ]]; then lookup_status=1; else lookup_status=2; fi
  return 1
}

# The first entry creates the branch from an empty-parent commit holding only a README.
create_branch() {
  local api=$1 branch=$2 tree commit
  tree=$(gh api --method POST "$api/git/trees" \
    -f 'tree[][path]=README.md' -f 'tree[][mode]=100644' -f 'tree[][type]=blob' \
    -f 'tree[][content]=Append-only ledger of accepted PR changelog entries, one file per merge commit. Written by the Changelog Ledger workflow; never edit by hand.
' \
    --jq .sha)
  commit=$(gh api --method POST "$api/git/commits" \
    -f message='ledger: initialise' -f tree="$tree" --jq .sha)
  gh api --method POST "$api/git/refs" -f ref="refs/heads/$branch" -f sha="$commit" >/dev/null
}

if [[ ${BASH_SOURCE[0]} == "$0" ]]; then
  main "$@"
fi
