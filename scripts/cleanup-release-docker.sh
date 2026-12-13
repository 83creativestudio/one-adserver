#!/usr/bin/env bash
# Called under the deployment lock after the public health check.
set -Eeuo pipefail
previous=${1:-}
builder=one-adserver-release
free_kib() { df -Pk "$docker_root" | awk 'END {print $4}'; }
docker_root=$(docker info --format '{{.DockerRootDir}}')
before=$(free_kib)
report_space() {
  local after
  after=$(free_kib)
  awk -v b="$before" -v a="$after" 'BEGIN {
    printf "Docker filesystem free: %.3f GB before, %.3f GB after (%+.3f GB)\n", b*1024/1e9, a*1024/1e9, (a-b)*1024/1e9
  }'
}
trap report_space EXIT

current=$(docker image inspect --format '{{.Id}}' one-adserver:local)
app=$(docker compose ps -q app)
[[ -n "$app" && $(docker inspect --format '{{.Image}}' "$app") == "$current" ]] || {
  echo 'Running app does not match the release image. Skipping cleanup.' >&2
  exit 1
}
if [[ -n "$previous" && "$previous" != "$current" ]]; then
  docker image tag "$previous" one-adserver:rollback
fi

# Never prune the shared default builder, even on a host without our builder.
builders=$(docker buildx ls --format '{{.Name}}')
if grep -Fxq "$builder" <<< "$builders"; then
  docker buildx prune --builder "$builder" --all --force
else
  echo 'No dedicated AdServer builder cache yet.'
fi

candidates=$(docker image ls --quiet --no-trunc --filter dangling=true \
  --filter label=com.docker.compose.project=one-adserver \
  --filter label=com.docker.compose.service=migrate)
containers=$(docker ps -aq)
in_use=''
if [[ -n "$containers" ]]; then
  ids=()
  while read -r container; do ids+=("$container"); done <<< "$containers"
  in_use=$(docker inspect --format '{{.Image}}' "${ids[@]}")
fi
removed=0
while read -r id; do
  [[ -n "$id" && "$id" != "$current" && "$id" != "$previous" ]] || continue
  if grep -Fxq "$id" <<< "$in_use"; then continue; fi
  [[ $(docker image inspect --format '{{len .RepoTags}}' "$id") == 0 ]] || continue
  docker image rm --no-prune "$id"
  ((removed+=1))
done <<< "$candidates"
printf 'Removed %d obsolete AdServer image(s).\n' "$removed"
