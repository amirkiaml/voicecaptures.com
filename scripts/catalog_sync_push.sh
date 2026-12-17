#!/usr/bin/env bash
#
# Put the synced catalog on its branch, for the catalog-sync workflow.
#
# This is a script rather than ten lines of YAML because the ten lines of
# YAML were wrong twice and there was no way to find out except by waiting
# six hours for the next scheduled run. tests/catalog-push.test.js drives it
# against a real local repository, including the case that broke.
#
# What broke: actions/checkout fetches one branch at depth 1, so the runner
# has never seen catalog-sync. `git push --force-with-lease` with no explicit
# expected value compares against a remote-tracking ref that is not there and
# refuses -- "failed to push some refs" -- every run after the first, until
# somebody deleted the branch by hand.
#
#   usage: catalog_sync_push.sh <branch> <version> [<file>]
#
# Prints one of these on stdout, which the workflow reads:
#   pushed=true    the branch now proposes something new
#   pushed=false   the branch already proposed exactly these bytes
#
# NOTHING ELSE goes to stdout. The workflow appends it straight to
# $GITHUB_OUTPUT, which takes key=value lines and nothing else: a run died
# with "Unable to process file command 'output' successfully. Invalid format
# 'M\tpricing/modules-catalog.json'" because `git checkout -B` prints the
# files it carried across -- on stdout. Every git command here sends its
# chatter to stderr, where it is still in the job log and harmless.
#
# Exits non-zero if the push itself fails, which should fail the job: a
# branch that did not move is a pull request that will never arrive.
set -euo pipefail

BRANCH="${1:?usage: catalog_sync_push.sh <branch> <version> [<file>]}"
VERSION="${2:?missing version}"
FILE="${3:-pricing/modules-catalog.json}"
REMOTE_REF="refs/remotes/origin/${BRANCH}"

git config user.name "catalog-sync" >&2
git config user.email "noreply@voicecaptures.com" >&2

# The fetch that was missing. It fails when the branch does not exist yet,
# which is an ordinary first run, so its failure is not ours.
git fetch --no-tags --quiet origin "${BRANCH}:${REMOTE_REF}" 2>/dev/null || true

remote_has_branch() {
  git rev-parse --verify --quiet "${REMOTE_REF}" >/dev/null
}

# Already proposing these exact bytes? Then there is nothing to push, and
# force-pushing an identical file every six hours only churns the branch and
# re-notifies whoever is watching the pull request.
if remote_has_branch \
   && git show "${REMOTE_REF}:${FILE}" 2>/dev/null | cmp -s - "${FILE}"; then
  echo "catalog-sync: ${BRANCH} already proposes these bytes; not pushing" >&2
  echo "pushed=false"
  exit 0
fi

git checkout -B "${BRANCH}" >&2
git add "${FILE}" >&2
git commit --quiet -m "Catalog ${VERSION}

Published module catalog, copied byte for byte from
api.voicecaptures.com. Opened automatically by catalog-sync.

Merge AFTER the live reprice, not before." >&2

if remote_has_branch; then
  # An explicit expected value, so the lease means something: it is the
  # commit this run actually fetched and compared against, not whatever a
  # bare --force-with-lease would have inferred from a ref that is missing.
  git push --force-with-lease="${BRANCH}:$(git rev-parse "${REMOTE_REF}")" \
    --quiet origin "${BRANCH}" >&2
else
  git push --quiet origin "${BRANCH}" >&2
fi

echo "catalog-sync: pushed ${VERSION} to ${BRANCH}" >&2
echo "pushed=true"
