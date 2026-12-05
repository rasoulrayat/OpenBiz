#!/usr/bin/env bash
set -euo pipefail

work_branch="${1:-org-layer}"
repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Working tree has changes. Commit or stash them first." >&2
  exit 1
fi

git remote get-url upstream >/dev/null 2>&1 || git remote add upstream https://github.com/nightly-labs/openbot.git
git config rerere.enabled true

start_branch="$(git rev-parse --abbrev-ref HEAD)"
git fetch upstream main
git fetch origin

git checkout main
git merge --ff-only upstream/main
git push origin main

git checkout "$work_branch"
if ! git merge --no-edit main; then
  echo "Merge conflict on $work_branch. Fix the files, then: git add -A && git commit" >&2
  git diff --name-only --diff-filter=U >&2
  exit 2
fi
git push origin "$work_branch"
git checkout "$start_branch"
echo "Up to date: main = upstream/main, $work_branch merged."
