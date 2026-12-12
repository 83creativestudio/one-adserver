#!/usr/bin/env bash
# Stage the exact pushed commit; --production then promotes its verified image.
set -Eeuo pipefail
repo_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
cd "$repo_root"
remote=${ADSERVER_DEPLOY_SSH:-root@49.13.84.162}
mode=staging
dry_run=false
yes=false
message=''
while (( $# )); do
  case "$1" in
    --staging) mode=staging;;
    --production) mode=production;;
    --dry-run) dry_run=true;;
    --yes) yes=true;;
    -h|--help)
      echo 'Usage: ./scripts/release.sh [--staging|--production] [--dry-run] [--yes] ["commit message"]'
      echo 'Stage only explicitly selected Git changes. --production stages and then promotes the same image.'
      exit 0;;
    -*) echo "Unknown option: $1" >&2; exit 2;;
    *) [[ -z $message ]] || { echo 'Only one commit message is accepted.' >&2; exit 2; }; message=$1;;
  esac
  shift
done
[[ $remote =~ ^[A-Za-z0-9][A-Za-z0-9._@-]*$ ]] || exit 2
[[ $(git branch --show-current) == main ]] || { echo 'Run from main.' >&2; exit 1; }
origin=$(git remote get-url origin)
[[ $origin == https://github.com/83creativestudio/one-adserver.git || $origin == git@github.com:83creativestudio/one-adserver.git ]] || {
  echo 'Unexpected Git origin.' >&2; exit 1;
}
echo 'Local disk at start:'
df -h .
echo 'Intended staged changes:'
git diff --cached --name-status
echo 'Other local changes (excluded from commit):'
git status --short
if [[ $dry_run == true ]]; then
  echo "Dry run: $mode; no commit, push or deployment."
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$remote" 'python3 - staging' < scripts/release-retention.py
  ssh -o BatchMode=yes -o ConnectTimeout=10 "$remote" 'python3 - production' < scripts/release-retention.py
  exit 0
fi
git diff --cached --check
if ! git diff --cached --quiet; then
  [[ -n $message ]] || { echo 'A commit message is required for staged changes.' >&2; exit 2; }
  if [[ $yes != true ]]; then
    [[ -t 0 ]] || { echo 'Use --yes only after reviewing staged files.' >&2; exit 2; }
    read -r -p 'Commit only the staged files, push and deploy to private staging? [y/N] ' answer
    [[ $answer == y || $answer == Y ]] || exit 1
  fi
  npm test
  npm run typecheck -- --incremental false
  python3 -m unittest discover -s tests -p test_release_retention.py
  bash -n scripts/release.sh scripts/server-release.sh
  git commit -m "$message"
fi
commit=$(git rev-parse HEAD)
git push origin main
git fetch origin main
[[ $(git rev-parse origin/main) == "$commit" ]] || { echo 'Pushed HEAD differs from local HEAD.' >&2; exit 1; }
echo "Deploying pushed commit $commit to private staging..."
git show "$commit:scripts/server-release.sh" | ssh -o BatchMode=yes "$remote" bash -s -- stage "$commit"
if [[ $mode == production ]]; then
  echo "Promoting the same image to https://adserver.onedigital.com.cy..."
  git show "$commit:scripts/server-release.sh" | ssh -o BatchMode=yes "$remote" bash -s -- promote "$commit"
fi
