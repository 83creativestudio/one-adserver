# Live deployment checklist

The production domain is `https://adserver.onedigital.com.cy/`. The repository includes a repeatable release script for an existing Docker Compose installation. Initial server provisioning, DNS and TLS certificate setup still require server access.

## One-command releases

Staging is a separate Docker Compose project with its own MariaDB and uploads volumes. It is reachable only at `127.0.0.1:3018` on the existing server; the production domain remains `https://adserver.onedigital.com.cy` on port 3017. There is no public staging domain. The deploy branch is `main` and the only buildable component is the Next.js app. The database is migrated, not rebuilt.

Run these commands from the local repository:

```sh
git add <only-the-intended-files>
./scripts/release.sh --dry-run
./scripts/release.sh --staging "Describe this release"
./scripts/release.sh --production
```

`--staging` is the default. `--production` is an explicit, separate action: it first verifies the exact pushed commit in private staging, then promotes the same Docker image. It never builds a second image. Only files already staged with Git are committed; unstaged and untracked files are listed but excluded. A message is required when the index contains changes. Push is a normal, non-force push. The script verifies that `origin/main` equals the commit it deploys. `--yes` skips only the local staged-file confirmation. The default SSH target is `root@49.13.84.162`; set `ADSERVER_DEPLOY_SSH` to change it.

The host builds from `git archive` of the pushed commit in a per-run directory under `staging/tmp/deploy-runs`. The local Mac has no Docker installation, so this existing setup does not support an off-server container build. A dedicated Buildx builder named `one-adserver` isolates the app build cache. App input changes, including `src`, `public`, database migrations, the Dockerfile, Compose file and package lockfile, trigger a build. Documentation-only changes reuse the previous image. The staging run has per-run build context and a private staging `.env`; the temporary context is removed on success or failure. A killed run is removed by scheduled cleanup after 24 hours.

The server serializes deploys and cleanup with `/var/www/one-control-sites/adserver.onedigital.com.cy/private/.adserver-deploy.lock`. Staging must pass `/api/health` before promotion. Before production migration, the script backs up MariaDB and uploads under `backups/`. If production health fails, it restarts the previous image and retains that backup. Database migrations remain forward-only; a migration that is not backward compatible may require restoring the backup during recovery. Never run `docker compose down -v` on live data.

The release command installs `/etc/cron.d/one-adserver-cleanup` after the first healthy staging deployment. It checks both environments every 15 minutes using the same cleanup rules as post-release cleanup. Each environment keeps the active app image plus two previous successful releases on staging or five on production. `.keep` pins, active symlink targets, all releases under 24 hours old, unverified paths, database files, uploads, backups and secrets are protected. Only project-labeled Docker images and the dedicated Buildx builder are cleaned; no host-wide Docker prune runs. The script reports folder sizes as estimates and filesystem free space separately, before and after cleanup. Run `python3 scripts/release-retention.py staging` or `production` without `--apply` for a dry run.

The existing host-wide `/etc/cron.d/orion-disk-monitor` already checks the root filesystem every 15 minutes and emails `83creativestudio@gmail.com` below 40 GiB free (critical below 20 GiB). This site, Docker and their volumes all use that filesystem. No duplicate alert is installed. Docker JSON logs are capped at 10 MiB × 3 files per service; the existing `/etc/logrotate.d/nginx` rotates this site's Nginx error log daily. Database records, uploads and backups can still grow legitimately and need separate monitoring and retention policies.

The source, database and secrets live under `/var/www/one-control-sites/adserver.onedigital.com.cy/app`, outside the site's `public` directory. Nginx serves the domain by proxying to the app on loopback port 3017; `public` remains the ONE Control document root and ACME challenge path. Keeping the application outside `public` prevents a future static web-server configuration from serving its `.env`, source or database files.

On the first release the script clones the repository and generates independent server-only credentials. The initial administrator password is stored at `/var/www/one-control-sites/adserver.onedigital.com.cy/private/adserver-admin-password` with mode 600; retrieve it over SSH and keep it in your password manager. Sign in with username `admin` and that password. The first successful login creates the database-backed `admin` account. Subsequent logins require a username and password; the server `ADMIN_PASSWORD` is no longer an alternate login after the first account exists. In the dashboard, use **Users** to add administrators or update usernames and passwords. A password change invalidates that user's existing sessions. Later releases preserve credentials and Docker volumes. The script backs up both MariaDB and uploads under the site's `backups` directory when there is a running database; arrange an off-server backup copy and retention policy. If a health check fails, inspect `docker compose logs app migrate` and the Nginx error log.

## Docker + MariaDB

1. The observed ONE Control server has Docker Compose, a trusted certificate, DNS and a static placeholder vhost already configured. The release script handles the application setup and vhost switch.
2. For a manual setup, clone the repository under the site's `app` directory and create `.env` (mode 600) with `APP_URL=https://adserver.onedigital.com.cy`, `ADSERVER_HOST_PORT=3017`, a strong `ADMIN_PASSWORD`, independent random `DELIVERY_SECRET`, `DB_PASSWORD` and `DB_ROOT_PASSWORD`. Never commit them.
3. Run `docker compose build migrate`, `docker compose up -d db`, `docker compose run --rm migrate`, and `docker compose up -d --no-deps app`. MariaDB is not published; the app binds only to server loopback.
4. Use `deploy/nginx.conf.example` for the existing domain, run `nginx -t`, then reload Nginx. Do not enable `TRUST_PROXY=true` with a directly reachable app port or a proxy that forwards a client-supplied X-Real-IP.
5. Check `docker compose ps`, `docker compose logs --tail=100 app migrate` and the HTTPS `/api/health` endpoint. Configure your existing external monitor to alert when it does not return HTTP 200. Container health alone does not send alerts or restart an unhealthy process.
6. Sign in, upload a creative, assign the campaign to a placement, publish its tag on a test website and test the JSON endpoint from an app. Confirm image load, one impression, redirect, no duplicate event on replay, pause, daily cap, and no-fill behavior before enabling real campaigns.

For each upgrade use the release script or take a backup, pull the reviewed commit, build the image, migrate and restart the app. Migrations are forward-only; reverting application code does not revert schema. Never use `docker compose down -v` on live data.

## Backups and recovery

Back up **both** MariaDB and the uploads volume; store encrypted copies off-server with retention and test restores. Example commands from the repository directory (the environment variable is expanded inside the database container):

```sh
docker compose exec -T db sh -c 'mariadb-dump --single-transaction --user=root --password="$MARIADB_ROOT_PASSWORD" "$MARIADB_DATABASE"' > database-backup.sql
docker compose exec -T app tar -C /app/data -czf - uploads > uploads-backup.tar.gz
```

Use a private backup directory and restrictive umask. For a coordinated snapshot, stop the app during both commands (use `docker compose run --rm --no-deps app` instead of `exec app` for the archive). Schedule these commands in your server's backup system; the repository does not install a schedule automatically. Avoid uploads cleanup until a retention policy is configured.

Restore into a **separate** MariaDB database and uploads volume first, import the SQL using `mariadb`, extract the archive into `/app/data`, run migrations, and verify `/api/health`, admin login, image URLs and reporting before switching traffic. Keep the prior volumes intact. Document and test recovery time before launch.

## Non-Docker hosting

Use Node 22.17+; `npm ci`, configure `.env.local`, `npm run db:migrate`, `npm run build`, `npm start`. Configure a process supervisor, HTTPS reverse proxy, persistent upload directory owned by the application user and private MariaDB connectivity. Set `DB_PROVIDER=mariadb`; see `.env.example`. Keep port 3000 private. SQLite is intended for local development, not multi-host deployment.

## Delivery semantics and remaining scale limits

- Campaigns serve only assigned placements with matching creative dimensions. Existing campaigns must be assigned after upgrade; no automatic broad assignment is made.
- Days and pacing use UTC. Even pacing gradually releases a capped day's allowance, starting with one impression. Zero cap means unlimited.
- Each fill reserves an impression for five minutes or until UTC midnight. Only image-load confirmation within that window counts. Failed/blocked loads release capacity at expiry. This measures image loads, not viewability or fraud-free human impressions.
- A signed request counts at most one impression and one click. Click redirects expire after 24 hours. Existing pre-upgrade tracking links stop working.
- Website tags and the JSON app API are supported. This is not yet a native SDK, VAST/video server, auction/RTB platform, billing platform or multi-tenant ad exchange.
- Sessions last eight hours, are revoked on logout, and invalidate after password/secret changes. The account menu can revoke every session. Login throttling persists in the database.
- Event/request history is retained. Before high-volume operation, define retention/aggregation, load-test expected traffic, add traffic abuse controls and validate backup/monitor alerts. External image URLs must remain available over HTTPS for HTTPS publishers.

## Reporting scale checks

The first deployment of migration 007 stops the old app during the historical summary backfill so writes cannot be missed; later releases keep the app running through migrations. At current event volume, plan a short maintenance window. Verify that `SELECT SUM(total) FROM event_daily` matches `SELECT COUNT(*) FROM events` before any future raw-history pruning. The repository does not automatically delete history.

Run `LOAD_BASE=https://staging.example.com LOAD_PLACEMENT=<test-placement-id> LOAD_REQUESTS=1000 LOAD_CONCURRENCY=20 node scripts/load-test.mjs` against a staging deployment. It sends real ad requests and records filled/empty responses, errors, throughput, and p50/p95/p99 latency. Use a dedicated placement and repeat at expected and peak traffic. Compare response latency, database CPU, no-fill, and error rates. Do not use the production placement as a load-test target. For the first managed pilot, use provisional acceptance targets of p95 ad response below 200 ms, p99 below 500 ms, fewer than 0.1% server errors at the agreed peak request rate, and report snapshots no more than two minutes old. These targets need a MariaDB staging test and should be revised against real customer traffic.
