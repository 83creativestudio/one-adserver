# ONE. Digital advertising intake

Orion Reserve venue 9 owns payments, invoices and refunds. The ONE. Digital worker checks the receipt and submits one VERIFIED item per campaign after payment. Adserver trusts that authenticated attestation. It has no payment credentials or access to the shop database.

## Installation

1. Back up the database, run npm ci and npm run db:migrate (009_shop) on SQLite or MariaDB. Deploy the app with its updated Compose configuration. No existing records need backfill.
2. Use one database per ONE. Digital installation. Set ADSERVER_API_KEY and ADSERVER_WEBHOOK_SECRET on both servers to distinct random values of at least 32 characters. On Adserver set SHOP_PLACEMENT_IDS to comma-separated placement UUIDs approved for sale and SHOP_JOB_SECRET to a third independent random value. Empty placement lists disable new bookings. Never expose secrets to browsers.
3. Set ADSERVER_API_URL on the shop to the HTTPS origin of Adserver, ADSERVER_MODE=api, and configure the shop's independent ADSERVER_JOB_SECRET and payment reconciliation worker. Map the exact property and placement IDs using the shop's advertising admin. Keep live checkout disabled until a sandbox purchase succeeds.
4. Schedule the following from the Adserver host every minute after the shop webhook is ready. This worker sends to https://onedigital.com.cy/api/adserver/webhook. Do not schedule it against test data. In sandbox use dispatch with a simulated receiver as in tests/shop.test.mjs.

    * * * * * cd /var/www/one-control-sites/adserver.onedigital.com.cy/app && docker compose exec -T app node scripts/shop-jobs.mjs

5. Verify the shop's separate POST /api/adserver/jobs schedule. Monitor both workers. The Adserver worker sends up to 20 events per invocation, retries in order with exponential backoff and stops after eight failures. Use Resend status in Advertising orders to replay. Events use the shop's X-Ad-Timestamp and X-Ad-Signature HMAC format. Daily snapshots run at the first worker pass after Nicosia midnight. Reporting buckets follow the existing UTC event rollups.

## v1 adapter

Use Authorization Bearer with the API key. Writes require Idempotency-Key. Replay the same JSON bytes with the same key. All paths below start with /api/v1. See the eShop docs/one-adserver-integration.md for the request schema.

- GET /publishers and /publishers/{id}/placements list mapped banner or rotating website slots. Device filtering is set in website tags. The catalogue reports All, so verify device-specific mappings manually.
- POST /availability and /reservations check all sizes atomically. One shop booking per mapped placement per date, 60 minute hold. Existing manual campaigns and AdSense may still rotate. Sell shared inventory only. Expired holds stop blocking automatically. A paid late arrival is flagged for review and must recheck capacity.
- POST /orders accepts verified items with a matching reservation. The returned id identifies an intake, not a live campaign. POST /campaigns/{id}/creatives accepts one approved image per size, maximum 3 MB, normalized and stored in the database. Backups include customer data and banners.
- GET /campaigns/{id} and /campaigns/{id}/statistics return a full sequenced snapshot. POST /campaigns/{id}/cancel and /refund flag requests only. Staff must handle financial decisions in Orion. Cancelling a booking stops delivery and releases the hold.
- /orders requires an admin login. Review the customer, destination, instructions, costs and every size. Confirm advertiser and dates, select Create campaign, then review the paused draft and choose Approve and launch. Start and end are inclusive Nicosia dates. Resume schedules the remaining days. Use this screen for purchased campaigns.

## Acceptance

Run npm test on isolated SQLite and TEST_DB_PROVIDER=mariadb with a fresh one_adserver_test_ database and --test-concurrency=1. Verify signed retries, competing reservations, privacy before approval and cancellation. For a live rollout separately verify Orion sandbox payment capture and refund handling, real slot mappings, webhook acknowledgement, both schedules and backup restore before opening checkout.
