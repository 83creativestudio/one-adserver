#!/usr/bin/env bash
# Runs only on the ONE Control host. Staging is private port 3018 on this host.
set -Eeuo pipefail
mode=${1:?stage or promote}
commit=${2:?pushed commit required}
[[ $mode == stage || $mode == promote ]] || exit 2
[[ $commit =~ ^[0-9a-f]{40}$ ]] || exit 2
site=/var/www/one-control-sites/adserver.onedigital.com.cy
repo=$site/app
stage=$site/staging
stage_app=$stage/app
domain=https://adserver.onedigital.com.cy
image=one-adserver:release-$commit
umask 077
exec 9> "$site/private/.adserver-deploy.lock"
flock -n 9 || { echo 'Another ONE. Adserver release or cleanup is running.' >&2; exit 1; }
run_id=$(openssl rand -hex 16)
run_root=$stage/tmp/deploy-runs/$run_id
mkdir -p "$run_root"
printf '{"project":"one-adserver","environment":"staging"}\n' > "$run_root/run.json"
finish() {
  status=$?
  rm -rf -- "$run_root"
  flock -u 9
  if [[ -f $stage_app/release-retention.py ]]; then
    python3 "$stage_app/release-retention.py" staging --apply || true
    python3 "$stage_app/release-retention.py" production --apply || true
  fi
  exit "$status"
}
trap finish EXIT

free_gib() { df -Pk "$site" | awk 'NR==2 {printf "%.1f", $4/1048576}'; }
require_space() {
  local available
  available=$(df -Pk "$site" | awk 'NR==2 {print $4}')
  echo "Server free space before $1: $(free_gib) GiB"
  (( available >= 8 * 1024 * 1024 )) || { echo "At least 8 GiB free required before $1." >&2; exit 1; }
}
compose_stage() {
  ( cd "$stage_app"; COMPOSE_PROJECT_NAME=one-adserver-staging ADSERVER_IMAGE="$2" docker compose "${@:3}" )
}
compose_prod() {
  ( cd "$repo"; COMPOSE_PROJECT_NAME=one-adserver ADSERVER_IMAGE="$2" docker compose -f "$stage_app/compose.yaml" --project-directory "$repo" "${@:3}" )
}
health() {
  curl -fsS --retry 8 --retry-delay 3 --retry-all-errors --max-time 10 "$1/api/health" >/dev/null
}
record() {
  local root=$1 commit_id=$2 image_tag=$3
  mkdir -p "$root/releases/app/$commit_id"
  printf '{"project":"one-adserver","environment":"%s","component":"app","commit":"%s","image":"%s","status":"healthy"}\n' \
    "$4" "$commit_id" "$image_tag" > "$root/releases/app/$commit_id/release.json"
  ln -sfn "$root/releases/app/$commit_id" "$root/.current-app.next"
  mv -Tf "$root/.current-app.next" "$root/current-app"
}
git -C "$repo" fetch origin main
[[ $(git -C "$repo" rev-parse origin/main) == "$commit" ]] || { echo 'Commit is not the pushed main HEAD.' >&2; exit 1; }
[[ -z $(git -C "$repo" status --porcelain) ]] || { echo 'Production checkout has local changes.' >&2; exit 1; }

if [[ $mode == stage ]]; then
  require_space 'staging build'
  mkdir -p "$stage_app" "$stage/releases/app" "$stage/tmp/deploy-runs"
  if [[ ! -f $stage_app/.env ]]; then
    {
      printf 'APP_URL=%s\n' "$domain"
      printf 'ADSERVER_HOST_PORT=3018\n'
      printf 'ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 24)"
      printf 'DELIVERY_SECRET=%s\n' "$(openssl rand -hex 32)"
      printf 'DB_PASSWORD=%s\n' "$(openssl rand -hex 32)"
      printf 'DB_ROOT_PASSWORD=%s\n' "$(openssl rand -hex 32)"
    } > "$stage_app/.env"
    chmod 600 "$stage_app/.env"
  fi
  previous_image=''
  previous_commit=''
  if [[ -L $stage/current-app ]]; then
    previous_commit=$(basename "$(readlink -f "$stage/current-app")")
    previous_image=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["image"])' "$stage/current-app/release.json")
  fi
  git -C "$repo" archive "$commit" | tar -x -C "$run_root"
  cp "$run_root/scripts/release-retention.py" "$stage_app/release-retention.py"
  cp "$run_root/compose.yaml" "$stage_app/compose.yaml.next"
  mv -f "$stage_app/compose.yaml.next" "$stage_app/compose.yaml"
  changed=true
  if [[ -n $previous_commit ]] && git -C "$repo" cat-file -e "$previous_commit^{commit}"; then
    changed=false
    while IFS= read -r path; do
      case "$path" in
        src/*|public/*|database/*|scripts/database.mjs|scripts/reset-admin-password.mjs|package.json|package-lock.json|.npmrc|Dockerfile|next.config.mjs|tsconfig.json|compose.yaml) changed=true; break;;
      esac
    done < <(git -C "$repo" diff --name-only "$previous_commit" "$commit")
  fi
  if [[ $changed == true || -z $previous_image ]]; then
    docker buildx version >/dev/null || { echo 'Docker Buildx is required for a project-scoped builder.' >&2; exit 1; }
    if ! docker buildx inspect one-adserver >/dev/null 2>&1; then
      docker buildx create --name one-adserver --driver docker-container >/dev/null
    fi
    docker buildx build --builder one-adserver --load --label com.one-adserver.project=one-adserver -t "$image" "$run_root"
  else
    docker tag "$previous_image" "$image"
    echo 'App inputs unchanged; reused the previous image.'
  fi
  old_image=$previous_image
  if ! {
    compose_stage stage "$image" config --quiet
    compose_stage stage "$image" up -d db
    compose_stage stage "$image" run --rm -T migrate
    compose_stage stage "$image" up -d --no-deps app
    health http://127.0.0.1:3018
  }; then
    if [[ -n $old_image ]]; then
      compose_stage stage "$old_image" up -d --no-deps app || true
    else
      compose_stage stage "$image" stop app || true
    fi
    echo 'Staging health failed; previous app restored where available.' >&2
    exit 1
  fi
  record "$stage" "$commit" "$image" staging
  flock -u 9
  python3 "$stage_app/release-retention.py" staging
  python3 "$stage_app/release-retention.py" production
  cat > /etc/cron.d/one-adserver-cleanup <<'CRON'
*/15 * * * * root /usr/bin/python3 /var/www/one-control-sites/adserver.onedigital.com.cy/staging/app/release-retention.py staging --apply 2>&1 | /usr/bin/logger -t one-adserver-cleanup
*/15 * * * * root /usr/bin/python3 /var/www/one-control-sites/adserver.onedigital.com.cy/staging/app/release-retention.py production --apply 2>&1 | /usr/bin/logger -t one-adserver-cleanup
CRON
  chmod 644 /etc/cron.d/one-adserver-cleanup
  echo "Private staging healthy: $commit at 127.0.0.1:3018"
else
  [[ -L $stage/current-app ]] && [[ $(basename "$(readlink -f "$stage/current-app")") == "$commit" ]] || {
    echo 'This exact commit has not passed staging.' >&2; exit 1;
  }
  health http://127.0.0.1:3018
  docker image inspect "$image" --format '{{index .Config.Labels "com.one-adserver.project"}}' | grep -Fxq one-adserver
  require_space 'production backup and promotion'
  mkdir -p "$site/releases/app" "$site/backups"
  previous_commit=$(git -C "$repo" rev-parse HEAD)
  previous_image=one-adserver:local
  if [[ -L $site/current-app ]]; then
    previous_image=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["image"])' "$site/current-app/release.json")
  else
    record "$site" "$previous_commit" "$previous_image" production
  fi
  backup=$site/backups/$(date -u +%Y%m%dT%H%M%SZ)-${commit:0:12}
  mkdir -m 700 "$backup"
  compose_prod prod "$previous_image" exec -T db sh -c 'mariadb-dump --single-transaction --user=root --password="$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE"' > "$backup/database.sql"
  compose_prod prod "$previous_image" exec -T app tar -C /app/data -czf - uploads > "$backup/uploads.tar.gz"
  echo "Preserved database and uploads in $backup"
  require_space 'production migration'
  if ! {
    compose_prod prod "$image" up -d db
    compose_prod prod "$image" run --rm -T migrate
    compose_prod prod "$image" up -d --no-deps app
    health "$domain"
  }; then
    compose_prod prod "$previous_image" up -d --no-deps app || true
    health "$domain" || echo 'URGENT: rollback health check failed.' >&2
    echo 'Production promotion failed; prior image restored. Database backup retained.' >&2
    exit 1
  fi
  git -C "$repo" merge --ff-only "$commit"
  record "$site" "$commit" "$image" production
  echo "Production healthy: $domain ($commit)"
fi
