import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { db, insertResource } from './store.ts';
import { shopDay } from './shop-day.ts';
import type { Transaction } from '../../database/index.mjs';

export class ShopError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
function check(value: unknown, message = 'Invalid request', status = 400): asserts value {
  if (!value) throw new ShopError(message, status);
}
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
export function authorized(header: string | null, key?: string) {
  return (
    !!key &&
    key.length >= 32 &&
    timingSafeEqual(Buffer.from(hash(header || '')), Buffer.from(hash('Bearer ' + key)))
  );
}
const opaque = z.string().trim().min(1).max(191);
const inventory = z.object({
  propertyId: opaque,
  placements: z
    .array(z.object({ id: opaque, size: z.string().regex(/^[1-9]\d{0,3}x[1-9]\d{0,3}$/) }))
    .min(1)
    .max(12),
  days: z.int().min(1).max(365),
  start: z.iso.date(),
});
const paid = inventory.extend({
  reservationId: z.uuid(),
  orderNumber: opaque,
  itemId: opaque,
  customerId: opaque,
  company: z.string().max(255).nullable(),
  email: z.email().max(255),
  name: opaque,
  destination: z.url({ protocol: /^https?$/ }).max(1500),
  instructions: z.string().max(2000),
  lines: z
    .array(z.object({ name: z.string().min(1).max(255), price: z.int().nonnegative() }))
    .min(1)
    .max(13),
  designPurchased: z.boolean(),
  payment: z.literal('VERIFIED'),
  approval: z.literal('PENDING'),
  creativeIds: z.array(z.never()).max(0),
});
type Inventory = z.infer<typeof inventory>;
type Paid = z.infer<typeof paid>;
const stamp = () => new Date().toISOString();
const plus = (date: string, n: number) =>
  new Date(Date.parse(date) + 86400000 * n).toISOString().slice(0, 10);
const distance = (a: string, b: string) => Math.max(0, (Date.parse(b) - Date.parse(a)) / 86400000);
const end = (i: Inventory) => plus(i.start, i.days - 1);
const allowed = () =>
  new Set(
    (process.env.SHOP_PLACEMENT_IDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

// One ONE. Digital installation per database. Serialize only shop writes, including empty date ranges.
export function exclusive<T>(fn: (tx: Transaction) => Promise<T>) {
  return db().transaction(async (tx) => {
    if (tx.provider === 'mariadb') await tx.prepare('SELECT id FROM shop_lock WHERE id=1 FOR UPDATE').get();
    return fn(tx);
  });
}
async function catalog(tx: Transaction) {
  const ids = allowed();
  return (
    await tx
      .prepare(
        "SELECT p.*, w.name AS publisher FROM placements p JOIN properties w ON w.id=p.property_id WHERE p.source_mode<>'adsense' AND w.kind='website'",
      )
      .all()
  ).filter((p) => ids.has(p.id));
}
async function mapped(tx: Transaction, i: Inventory) {
  const rows = await catalog(tx);
  check(new Set(i.placements.map((p) => p.id)).size === i.placements.length);
  return i.placements.map((p) => {
    const row = rows.find(
      (r) => r.id === p.id && r.property_id === i.propertyId && r.width + 'x' + r.height === p.size,
    );
    check(row, 'Placement or dimensions unavailable', 404);
    return row;
  });
}
async function available(tx: Transaction, i: Inventory, except = '') {
  await mapped(tx, i);
  if (i.start < shopDay()) return false;
  for (const p of i.placements) {
    const conflict = await tx
      .prepare(
        `SELECT 1 FROM shop_slots s JOIN shop_holds h ON s.hold_id=h.id
      WHERE s.placement_id=? AND s.hold_id<>? AND s.starts<=? AND s.ends>=?
      AND (h.claimed=1 OR h.expires>?) LIMIT 1`,
      )
      .get(p.id, except, end(i), i.start, stamp());
    if (conflict) return false;
  }
  return true;
}
async function slots(tx: Transaction, id: string, i: Inventory) {
  await tx.prepare('DELETE FROM shop_slots WHERE hold_id=?').run(id);
  for (const p of i.placements)
    await tx.prepare('INSERT INTO shop_slots VALUES(?,?,?,?)').run(id, p.id, i.start, end(i));
}
async function getOrder(tx: Transaction, id: string) {
  const row = await tx.prepare('SELECT * FROM shop_orders WHERE id=?').get(id);
  check(row && row.id === id, 'Unknown intake', 404);
  return { ...row, order: paid.parse(JSON.parse(row.payload)) } as {
    id: string;
    order: Paid;
    campaign_id: string | null;
    cancelled: number;
    paused_on: string | null;
    conflict: number;
    review_request: string | null;
    snapshot: string | null;
    snapshot_day: string | null;
    created_at: string;
  };
}
type Order = Awaited<ReturnType<typeof getOrder>>;
async function ingest(tx: Transaction, input: unknown) {
  const o = paid.parse(input),
    url = new URL(o.destination);
  check(!url.username && !url.password && o.lines[0].price > 0);
  const hold = await tx.prepare('SELECT * FROM shop_holds WHERE id=?').get(o.reservationId);
  check(
    hold &&
      hold.id === o.reservationId &&
      !hold.claimed &&
      hold.inventory === JSON.stringify(inventory.parse(o)),
    'Reservation mismatch or already used',
    409,
  );
  check(
    !(await tx.prepare('SELECT id FROM shop_orders WHERE item_key=?').get(hash(o.itemId))),
    'Item already submitted',
    409,
  );
  const conflict = hold.expires <= stamp() || o.start < shopDay();
  if (conflict) await tx.prepare('DELETE FROM shop_slots WHERE hold_id=?').run(hold.id);
  await tx.prepare('UPDATE shop_holds SET claimed=1 WHERE id=?').run(hold.id);
  const id = randomUUID();
  await tx
    .prepare('INSERT INTO shop_orders(id,item_key,payload,conflict,created_at) VALUES(?,?,?,?,?)')
    .run(id, hash(o.itemId), JSON.stringify(o), Number(conflict), stamp());
  await snapshot(tx, await getOrder(tx, id));
  return { id, status: 'REVIEW' };
}
const fileSchema = z.object({
  assetId: opaque,
  size: opaque,
  mime: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
  approval: z.literal('APPROVED'),
  base64: z.string().min(4).max(4000000),
});
async function receiveFile(tx: Transaction, r: Order, input: unknown) {
  const f = fileSchema.parse(input);
  check(
    !r.cancelled && !r.campaign_id && r.order.placements.some((p) => p.size === f.size),
    'Unexpected creative',
    422,
  );
  check(
    !(await tx
      .prepare('SELECT id FROM shop_files WHERE asset_key=? OR (order_id=? AND size=?)')
      .get(hash(f.assetId), r.id, f.size)),
    'Duplicate asset or size',
    409,
  );
  const bytes = Buffer.from(f.base64, 'base64');
  check(bytes.toString('base64') === f.base64);
  let normalized;
  try {
    const image = sharp(bytes, { animated: true, failOn: 'error', limitInputPixels: 16777216 });
    const m = await image.metadata(),
      height = m.pageHeight || m.height;
    check(
      'image/' + m.format === f.mime &&
        m.width + 'x' + height === f.size &&
        (m.pages || 1) <= 100 &&
        m.width * height * (m.pages || 1) <= 16777216 &&
        m.width <= 4096 &&
        height <= 4096,
    );
    normalized = await image.toBuffer();
    check(normalized.length <= 3000000);
  } catch {
    throw new ShopError('Invalid image, dimensions or file size');
  }
  await tx
    .prepare('INSERT INTO shop_files VALUES(?,?,?,?,?,?)')
    .run(randomUUID(), hash(f.assetId), r.id, f.size, f.mime, normalized.toString('base64'));
}

async function campaign(tx: Transaction, r: Order) {
  return r.campaign_id ? tx.prepare('SELECT * FROM campaigns WHERE id=?').get(r.campaign_id) : null;
}
async function snapshot(tx: Transaction, r: Order, force = false) {
  const c = await campaign(tx, r),
    today = shopDay();
  const status = r.cancelled
    ? 'CANCELLED'
    : !c
      ? 'REVIEW'
      : c.status === 'paused'
        ? r.paused_on
          ? 'PAUSED'
          : 'REVIEW'
        : c.start_at > today
          ? 'SCHEDULED'
          : c.end_at < today
            ? 'COMPLETED'
            : 'LIVE';
  const remaining = r.cancelled
    ? 0
    : !c || (c.status === 'paused' && !r.paused_on)
      ? r.order.days
      : Math.min(r.order.days, distance(r.paused_on || today, plus(c.end_at, 1)));
  const days = c
    ? (
        await tx
          .prepare(
            `SELECT day AS date,
    SUM(CASE WHEN kind='impression' THEN total ELSE 0 END) AS impressions,
    SUM(CASE WHEN kind='click' THEN total ELSE 0 END) AS clicks
    FROM event_daily WHERE campaign_id=? GROUP BY day ORDER BY day DESC LIMIT 366`,
          )
          .all(c.id)
      ).reverse()
    : [];
  const state = { id: r.id, status, start: c?.start_at || null, end: c?.end_at || null, remaining, days };
  const previous = r.snapshot ? JSON.parse(r.snapshot) : null;
  if (
    previous &&
    !force &&
    r.snapshot_day === today &&
    Object.entries(state).every(([k, v]) => JSON.stringify(previous[k]) === JSON.stringify(v))
  )
    return previous;
  const event = { ...state, eventId: randomUUID(), sequence: (previous?.sequence || 0) + 1 };
  const body = JSON.stringify(event);
  await tx.prepare('UPDATE shop_orders SET snapshot=?,snapshot_day=? WHERE id=?').run(body, today, r.id);
  await tx
    .prepare('INSERT INTO shop_events(id,order_id,body,next_at,seq) VALUES(?,?,?,?,?)')
    .run(event.eventId, r.id, body, stamp(), event.sequence);
  return event;
}
export async function exchange(method: string, path: string, key: string, raw: string) {
  const input = method === 'POST' ? JSON.parse(raw) : null;
  const route = /^campaigns\/([a-f0-9-]{36})(?:\/(statistics|creatives|cancel|refund))?$/.exec(path);
  return exclusive(async (tx) => {
    if (method === 'GET') {
      if (route && (!route[2] || route[2] === 'statistics'))
        return [200, await snapshot(tx, await getOrder(tx, route[1]))] as const;
      const rows = await catalog(tx);
      if (path === 'publishers')
        return [
          200,
          {
            publishers: [
              ...new Map(
                rows.map((p) => [p.property_id, { id: p.property_id, name: p.publisher, active: true }]),
              ).values(),
            ],
          },
        ] as const;
      const match = /^publishers\/([^/]+)\/placements$/.exec(path);
      const placements = rows
        .filter((p) => p.property_id === match?.[1])
        .map((p) => ({
          id: p.id,
          name: p.name,
          size: p.width + 'x' + p.height,
          device: 'All',
          available: true,
        }));
      check(placements.length, 'Unknown publisher', 404);
      return [200, { placements }] as const;
    }
    if (path === 'availability')
      return [200, { available: await available(tx, inventory.parse(input)) }] as const;
    check(key.length > 0 && key.length <= 255, 'Idempotency-Key required');
    const token = hash(path + '\n' + key),
      digest = hash(raw);
    const old = await tx.prepare('SELECT * FROM shop_receipts WHERE token=?').get(token);
    if (old) {
      check(old.digest === digest, 'Idempotency key reused', 409);
      return JSON.parse(old.result) as [number, unknown];
    }
    let result: [number, unknown];
    if (path === 'reservations') {
      const i = inventory.parse(input);
      check(await available(tx, i), 'Unavailable', 409);
      const id = randomUUID(),
        expires = new Date(Date.now() + 3600000).toISOString();
      await tx
        .prepare('INSERT INTO shop_holds(id,inventory,expires) VALUES(?,?,?)')
        .run(id, JSON.stringify(i), expires);
      await slots(tx, id, i);
      result = [201, { id, expires }];
    } else if (path === 'orders') result = [201, await ingest(tx, input)];
    else {
      check(route && route[2] && route[2] !== 'statistics', 'Unknown operation', 404);
      const r = await getOrder(tx, route[1]);
      if (route[2] === 'creatives') {
        await receiveFile(tx, r, input);
        result = [200, { ok: true }];
      } else {
        const request = z
          .object({
            itemId: z.literal(r.order.itemId),
            requestOnly: z.literal(true),
            reason: z.string().max(2000).nullable(),
          })
          .parse(input);
        await tx
          .prepare('UPDATE shop_orders SET review_request=? WHERE id=?')
          .run(route[2] + ': ' + (request.reason || 'Review requested'), r.id);
        result = [202, { ok: true }];
      }
    }
    await tx.prepare('INSERT INTO shop_receipts VALUES(?,?,?)').run(token, digest, JSON.stringify(result));
    return result;
  });
}

export async function orders() {
  return exclusive(async (tx) => {
    const rows = await tx.prepare('SELECT id FROM shop_orders ORDER BY created_at DESC').all();
    const result = [];
    for (const { id } of rows) {
      const r = await getOrder(tx, id);
      const files = await tx.prepare('SELECT id,size FROM shop_files WHERE order_id=?').all(id);
      const pending = await tx
        .prepare('SELECT attempts FROM shop_events WHERE order_id=? ORDER BY seq LIMIT 1')
        .get(id);
      const placements = await tx
        .prepare('SELECT id,name FROM placements WHERE property_id=?')
        .all(r.order.propertyId);
      result.push({
        id,
        cancelled: r.cancelled,
        order: r.order,
        conflict: r.conflict,
        request: r.review_request,
        created: r.created_at,
        names: r.order.placements.map((p) => placements.find((row) => row.id === p.id)?.name || p.id),
        campaignId: r.campaign_id,
        report: await snapshot(tx, r),
        files,
        attempts: pending?.attempts,
      });
    }
    return result;
  });
}
const actionSchema = z.object({
  id: z.uuid(),
  action: z.enum(['create', 'approve', 'pause', 'resume', 'cancel', 'replay']),
  start: z.iso.date().optional(),
  advertiserId: z.string().optional(),
  name: opaque.optional(),
});
export function operate(input: unknown, actor: string) {
  const { id, action, start, advertiserId, name } = actionSchema.parse(input);
  return exclusive(async (tx) => {
    const r = await getOrder(tx, id),
      o = r.order,
      c = await campaign(tx, r),
      today = shopDay();
    if (action === 'replay') {
      await tx.prepare('UPDATE shop_events SET attempts=0,next_at=? WHERE order_id=?').run(stamp(), id);
      return snapshot(tx, r, true);
    }
    check(!r.cancelled, 'Already cancelled', 422);
    if (action === 'cancel') {
      if (c) await tx.prepare("UPDATE campaigns SET status='paused' WHERE id=?").run(c.id);
      await tx.prepare('DELETE FROM shop_slots WHERE hold_id=?').run(o.reservationId);
      await tx.prepare('UPDATE shop_orders SET cancelled=1 WHERE id=?').run(id);
    } else if (action === 'pause') {
      check(c?.status === 'active' && c.end_at >= today, 'Campaign is not running', 422);
      await tx.prepare("UPDATE campaigns SET status='paused' WHERE id=?").run(c.id);
      await tx.prepare('UPDATE shop_orders SET paused_on=? WHERE id=?').run(today, id);
    } else {
      check(start && start >= today, 'Choose today or a later date');
      const days = r.paused_on ? Math.min(o.days, distance(r.paused_on, plus(c.end_at, 1))) : o.days;
      const i = { ...o, start, days };
      check(await available(tx, i, o.reservationId), 'Dates unavailable. Choose a new start date.', 409);
      await slots(tx, o.reservationId, i);
      check(!r.review_request, 'A customer request is pending', 422);
      if (action === 'create') {
        check(!c, 'Campaign already created', 409);
        const files = await tx.prepare('SELECT id,size FROM shop_files WHERE order_id=?').all(id);
        check(
          files.length === new Set(o.placements.map((p) => p.size)).size,
          'Waiting for all banner sizes',
          422,
        );
        const advertiser =
          advertiserId ||
          (await insertResource(tx, 'advertisers', { name: o.company || o.email, contact_email: o.email }))
            .id;
        const draft = await insertResource(tx, 'campaigns', {
          name: name || o.name,
          advertiser_id: advertiser,
          status: 'paused',
          start_at: start,
          end_at: end(i),
          placement_ids: o.placements.map((p) => p.id),
        });
        for (const file of files) {
          const [width, height] = file.size.split('x').map(Number);
          await insertResource(tx, 'creatives', {
            campaign_id: draft.id,
            name: draft.name + ' ' + file.size,
            width,
            height,
            image_url: '/api/assets/' + file.id,
            target_url: o.destination,
          });
        }
        await tx.prepare('UPDATE shop_orders SET campaign_id=?,conflict=0 WHERE id=?').run(draft.id, id);
      } else {
        check(
          c?.status === 'paused' &&
            ((action === 'approve' && !r.paused_on) || (action === 'resume' && r.paused_on)),
          'Invalid campaign transition',
          422,
        );

        await tx
          .prepare("UPDATE campaigns SET status='active',start_at=?,end_at=? WHERE id=?")
          .run(start, end(i), c.id);
        await tx.prepare('UPDATE shop_orders SET paused_on=NULL WHERE id=?').run(id);
      }
    }
    await tx.prepare('UPDATE shop_orders SET operator_id=? WHERE id=?').run(actor, id);
    return snapshot(tx, await getOrder(tx, id));
  });
}

export async function dispatch(send: typeof fetch = fetch) {
  const secret = process.env.ADSERVER_WEBHOOK_SECRET;
  check(
    secret && secret.length >= 32 && secret !== process.env.ADSERVER_API_KEY,
    'Webhook secret missing or reused',
    503,
  );
  await exclusive(async (tx) => {
    const rows = await tx
      .prepare('SELECT id FROM shop_orders WHERE snapshot_day<>? AND cancelled=0 LIMIT 100')
      .all(shopDay());
    for (const row of rows) await snapshot(tx, await getOrder(tx, row.id));
  });
  let sent = 0,
    failed = 0;
  for (let n = 0; n < 20; n++) {
    const job = await exclusive(async (tx) => {
      const next = await tx
        .prepare(
          `SELECT e.* FROM shop_events e WHERE next_at<=? AND attempts<8 AND NOT EXISTS
        (SELECT 1 FROM shop_events older WHERE older.order_id=e.order_id AND older.seq<e.seq) ORDER BY next_at LIMIT 1`,
        )
        .get(stamp());
      if (next)
        await tx
          .prepare('UPDATE shop_events SET next_at=? WHERE id=?')
          .run(new Date(Date.now() + 60000).toISOString(), next.id);
      return next;
    });
    if (!job) break;
    const time = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', secret)
      .update(time + '.' + job.body)
      .digest('hex');
    try {
      const response = await send('https://onedigital.com.cy/api/adserver/webhook', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(9000),
        body: job.body,
        headers: { 'Content-Type': 'application/json', 'X-Ad-Timestamp': time, 'X-Ad-Signature': signature },
      });
      if (!response.ok || (await response.json()).ok !== true) throw Error();
      await db().prepare('DELETE FROM shop_events WHERE id=?').run(job.id);
      sent++;
    } catch {
      await db()
        .prepare('UPDATE shop_events SET attempts=attempts+1,next_at=? WHERE id=?')
        .run(new Date(Date.now() + 30000 * 2 ** job.attempts).toISOString(), job.id);
      failed++;
    }
  }
  return { sent, failed };
}
