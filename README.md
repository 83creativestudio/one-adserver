# ONE. Adserver

A self-hosted Next.js ad server built on the supplied Modernize TypeScript starter kit. It provides a responsive operator dashboard, website and app inventory, campaigns, image creatives, a website tag, a JSON delivery API, and live request, impression, and click reports. SQLite is the default for localhost; MariaDB is supported for the live server.

## Run locally

Requires Node.js 22.17 or newer and npm. SQLite uses Node's built-in `node:sqlite` module, which is experimental in Node 22.

```bash
npm ci
cp .env.example .env.local
npm run db:init
npm run dev
```

Set a strong `ADMIN_PASSWORD` in `.env.local` before testing the sign-in flow. Open [http://localhost:3000](http://localhost:3000). On first login, use username `admin` and that password; this creates the first database-backed account. Use **Users** in the dashboard to add administrators and change usernames or passwords. In development only, leaving `ADMIN_PASSWORD` unset allows local access to existing dashboard pages, but account management requires signing in; production requires it.

Local data is stored in `data/one-adserver.sqlite`. Schema migrations preserve existing records. Use SQLite's online backup mechanism, or stop the app and back up the database with its WAL companions.

## MariaDB for the live server

Create a MariaDB database and dedicated user, set `DB_PROVIDER=mariadb`, and configure `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD`. Then run `npm run db:migrate` before `npm run build` and `npm start`. Credentials come from environment variables; the runtime uses a connection pool and does not create tables with its regular application queries.

See [database setup and schema](docs/database.md) for provisioning, TLS, the table relationships, migration behavior, and verification commands. Switching providers does not copy records between databases.

## Set up a campaign

1. Add an advertiser.
2. Add a website or app, then a placement with a width and height.
3. Create an active campaign for the advertiser and select its allowed placements.
4. Add a JPG, PNG, GIF (including animation) or WebP image creative to that campaign with the same width and height as the placement, plus an HTTPS destination URL.
5. Copy the website tag from Placements, or call the JSON endpoint from an app.

Website tag:

```html
<div data-one-placement="PLACEMENT_ID"></div>
<script async src="https://YOUR_ADSERVER_HOST/ad.js"></script>
```

In **Placements → Integration**, choose **All devices** or any combination of **Desktop**, **Tablet**, and **Mobile** before copying the website tag. Device-specific tags request ads only at their matching viewport width: mobile up to 767px, tablet 768–1199px, desktop 1200px and wider. The default all-device tag works at every width; old single-device tags and tags without `data-one-device` remain supported. Use separate placements and creatives for different banner sizes, and assign all placements to the desired campaign. Do not rely on CSS hiding alone, because it can request and count an unseen ad.

The website script centers ONE banners and AdSense units within their placement. When a wrapper contains only ONE placements, scripts, styles, and an ad label, the script also expands and centers that wrapper, including theme wrappers that float ads left. Existing tags receive this behavior when their cached `/ad.js` copy refreshes; no publisher-page CSS change is required. A shared wrapper containing other page content is left intact.

App delivery request:

```http
GET https://YOUR_ADSERVER_HOST/api/serve?placement=PLACEMENT_ID
```

The JSON response includes the image URL, click URL, impression URL, and dimensions. For native apps, render the image, request the impression URL only after the image is shown, and open the click URL after a tap. An empty placement returns `{ "ad": null }`.

## Publisher consent

The embedded script starts Google’s loader for websites with a configured publisher ID even on a direct banner turn. Socialista uses Google CMP alone. Its separately installed WordPress MU plugin in `deploy/socialista/mu-plugins` queues denied Consent Mode defaults before Site Kit, starts the publisher loader independently of rotation and offers a privacy link that falls back to the cookie policy when Google is unavailable. Keep the European regulations message published, both advertising and analytics Consent Mode settings enabled in AdSense and the WordPress CookieYes plugin inactive. Review non-Google integrations separately. Other publishers should load their CMP before ONE. Check Auto ads and other tags separately, since ONE controls only its own units.

ONE waits for the TCF event listener to report GDPR out of scope or a loaded decision with Google vendor 755 and purpose 1 consent. Google consumes the TC string directly. A refusal, blocked loader or ten seconds without a decision selects a direct-only fallback for that turn. A later choice governs future placements. Host direct creatives on ONE for fallback. ONE counts direct delivery using signed per-request links and impressions. It never sends TC strings to its API. Google-only slots collapse without direct inventory.

## AdSense on website placements

Add the approved website under **Websites & apps**, set its domain, and enter its AdSense publisher ID (`ca-pub-…`). In **Placements**, choose **ONE banner only**, **Google AdSense only**, or **Rotate ONE / AdSense**. For Google modes, enter the numeric ad unit ID (`data-ad-slot`) and, for rotation, the AdSense percentage. Create a Google display ad unit sized for the placement, then copy the new website tag from **Placements → Integration**. New tags use `/ad.js?v=6`. Existing tags pick up the updated script after cache expiry. Selection happens once per eligible slot load, with no timed refresh or hiding of a loaded Google ad to swap sources. If the ONE side of a rotating placement has no eligible banner, AdSense is used as the fallback. If Google explicitly marks its turn `unfilled`, the tag requests an eligible ONE banner; if none is available, the slot collapses. Filled and still-pending Google units are left alone.

The AdSense unit is inserted into the publisher webpage, not an iframe, and ONE does not wrap its clicks or count its impressions. Review Google performance in AdSense. Each site must be approved in that publisher's AdSense account, publish the correct `ads.txt`, and use appropriate consent handling. Do not use this website integration for native app placements; use AdMob for native apps. The JSON endpoint without `tag=4` continues to provide ONE image banners for existing integrations. Google Auto ads may not work correctly when code is inserted dynamically through an ad server; use manual display ad units for these placements.

## Delivery rules and security

Eligible creatives must match the placement dimensions. Campaigns must be active, inside their optional start/end dates, and under the daily impression cap. Eligible creatives are selected randomly with weights from their campaign priority (1–10). Delivery events are stored immediately; dashboard and report snapshots may lag by about a minute.

The **Reports** page lists every current campaign, including paused, scheduled, ended, and zero-activity campaigns. Search by campaign or advertiser and filter by delivery state. Campaign requests, impressions, clicks, and CTR are lifetime totals; the daily activity table shows the last 14 days. No-fill requests are counted for the whole ad server because they have no selected campaign. Dashboard and report snapshots are warmed when the production server starts, then refresh in the background about once a minute; the UI shows the snapshot time instead of displaying false zeroes while loading.

The admin API and dashboard use individual accounts with eight-hour server-backed sessions. `ADMIN_PASSWORD` (required in production) is used only to initialize the first account; it stops being a login alternative once an account exists. All created users are administrators; there are no granular roles yet. Password changes invalidate the affected user's sessions. Signed delivery requests accept one image-load impression within five minutes and one click within 24 hours. Set `DELIVERY_SECRET` to a distinct, long random value in production. Keep both secrets off Git. Run behind HTTPS and a reverse proxy with appropriate request limits.

To reset an existing administrator's password from the live server terminal, run `cd /var/www/one-control-sites/adserver.onedigital.com.cy/app` followed by `docker compose exec -it app npm run admin:reset`. The command prompts twice without echoing the password, updates the database, and checks the app's login endpoint. Add `-- USERNAME` after `admin:reset` to reset a different administrator. Changing `ADMIN_PASSWORD` in `.env` does not update an existing account.

This is an initial test release. SQLite supports local testing; MariaDB provides server database storage. The serving logic has not yet been validated for distributed high-volume delivery. The app does not yet include granular user roles, video/VAST, geo or frequency targeting, billing, or fraud detection.

## Checks

```bash
npm run typecheck
npm run db:test
npm run build
SMOKE_USERNAME=admin SMOKE_PASSWORD=your-local-password node scripts/smoke.mjs
```

The smoke check assumes a running local server at `http://127.0.0.1:3107` unless `SMOKE_BASE` is set. It creates and removes a test campaign. Its request, impression, and click events remain in the local database as historical events.
## Functional release

Campaign-to-placement assignments, editable/searchable inventory, validated image uploads, signed deduplicated tracking, concurrency-safe daily limits, UTC pacing, and expiring/revocable admin sessions are implemented. Existing campaigns need explicit placement assignments after upgrade.

Run `npm test`, `npm run typecheck`, and `npm run build` to verify. See [deployment and recovery](docs/deployment.md) for Docker/MariaDB, HTTPS, health checks, backup guidance and launch limitations. Live deployment and real publisher/app acceptance testing require server access and have not been completed merely by pushing to GitHub.
