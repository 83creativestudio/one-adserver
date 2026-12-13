import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { db, create, update, list } from '../src/lib/store.ts';
import { exchange, operate, orders, dispatch, authorized } from '../src/lib/shop.ts';
import { shopDay } from '../src/lib/shop-day.ts';
import { servePlacement } from '../src/lib/delivery.ts';

process.env.DB_PROVIDER = process.env.TEST_DB_PROVIDER || 'sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
process.env.DATABASE_PATH = mkdtempSync(tmpdir() + '/shop-test-') + '/test.sqlite';
if (process.env.DB_PROVIDER === 'mariadb' && !process.env.DB_NAME?.startsWith('one_adserver_test_'))
  throw Error('Use isolated database');
const post = (path, input, key = randomUUID()) =>
  exchange('POST', path, key, JSON.stringify(input)).then((r) => r[1]);
test('shop holds, verified orders, private banner review, approval, events and cancellation', async (t) => {
  await db().migrate();
  t.after(() => db().close());
  const secret = randomUUID();
  process.env.ADSERVER_WEBHOOK_SECRET = secret;
  assert.equal(authorized(null, undefined), false);
  assert.equal(authorized('Bearer wrong', secret), false);
  const property = await create('properties', { kind: 'website', name: 'test' });
  const make = () =>
    create('placements', { name: 'Test', property_id: property.id, width: 300, height: 250 });
  const p = await make(),
    q = await make(),
    privateSlot = await make();
  process.env.SHOP_PLACEMENT_IDS = p.id + ',' + q.id;
  const start = shopDay();
  const i = { propertyId: property.id, placements: [{ id: p.id, size: '300x250' }], start, days: 7 };
  await assert.rejects(
    post('availability', { ...i, placements: [{ id: privateSlot.id, size: '300x250' }] }),
    /unavailable/,
  );
  const race = await Promise.allSettled(['hold-A', 'hold-B'].map((k) => post('reservations', i, k)));
  assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1);
  const winner = race.findIndex((x) => x.status === 'fulfilled'),
    key = ['hold-A', 'hold-B'][winner];
  const hold = race[winner].value;
  assert.deepEqual(await post('reservations', i, key), hold);
  await assert.rejects(post('reservations', { ...i, days: 2 }, key), /reused/);
  const extra = { id: q.id, size: '300x250' };
  await assert.rejects(post('reservations', { ...i, placements: [extra, ...i.placements] }), /Unavailable/);
  const second = { ...i, placements: [extra] };
  const late = await post('reservations', second);
  await db().prepare("UPDATE shop_holds SET expires='2000-01-01' WHERE id=?").run(late.id);
  const order = {
    ...i,
    reservationId: hold.id,
    itemId: randomUUID(),
    orderNumber: 'ES-9-test',
    customerId: 'buyer',
    company: null,
    email: 'buyer@example.com',
    name: 'Summer',
    destination: 'https://example.com/',
    instructions: 'test',
    lines: [
      { name: 'Ad', price: 2000 },
      { name: 'Design', price: 300 },
    ],
    payment: 'VERIFIED',
    designPurchased: true,
    approval: 'PENDING',
    creativeIds: [],
  };
  await assert.rejects(post('orders', { ...order, payment: 'PENDING' }));
  await assert.rejects(post('orders', { ...order, days: 5 }), /mismatch/);
  const receipt = await post('orders', order, 'submit');
  assert.equal(receipt.status, 'REVIEW');
  const id = receipt.id,
    path = 'campaigns/' + id;
  const admin = (action) => operate({ action, id, start }, 'admin');
  await assert.rejects(admin('create'), /Waiting/);
  const file = {
    assetId: randomUUID(),
    size: '300x250',
    mime: 'image/png',
    approval: 'APPROVED',
    base64: 'abcd',
  };
  await assert.rejects(post(path + '/creatives', file), /Invalid image/);
  file.base64 = (
    await sharp({ create: { width: 300, height: 250, channels: 3, background: 'red' } })
      .png()
      .toBuffer()
  ).toString('base64');
  await post(path + '/creatives', file, 'asset');
  await post(path + '/creatives', file, 'asset');
  await admin('create');
  const campaign = (await orders()).find((x) => x.id === id).campaignId;
  await assert.rejects(update('campaigns', campaign, { status: 'active' }), /Advertising orders/);
  assert.equal(await servePlacement(p.id), null);
  await assert.rejects(admin('create'), /already/);
  assert.equal((await admin('approve')).status, 'LIVE');
  assert.equal((await servePlacement(p.id)).campaign_id, campaign);
  assert.deepEqual(await post('orders', order, 'submit'), receipt);
  assert.equal((await admin('pause')).status, 'PAUSED');
  assert.equal((await admin('resume')).remaining, 7);
  const lateOrder = await post('orders', {
    ...order,
    ...second,
    itemId: randomUUID(),
    reservationId: late.id,
  });
  assert.equal((await orders()).find((x) => x.id === lateOrder.id).conflict, 1);
  await post(path + '/refund', { itemId: order.itemId, reason: 'Review', requestOnly: true });
  assert.equal((await exchange('GET', path + '/statistics', '', ''))[1].status, 'LIVE');
  await admin('cancel');
  assert.equal(await servePlacement(p.id), null);
  assert.equal((await post('availability', i)).available, true);
  assert.equal((await list('campaigns')).filter((x) => x.shop_order === id).length, 1);
  assert.ok((await dispatch(async () => new Response('', { status: 409 }))).failed);
  await admin('replay');
  const events = [];
  const result = await dispatch(async (_, req) => {
    const ts = req.headers['X-Ad-Timestamp'];
    assert.ok(Math.abs(Date.now() / 1000 - Number(ts)) < 300);
    assert.equal(
      req.headers['X-Ad-Signature'],
      createHmac('sha256', secret)
        .update(ts + '.' + req.body)
        .digest('hex'),
    );
    assert.ok(!req.body.includes(order.email));
    events.push(JSON.parse(req.body));
    return Response.json({ ok: true });
  });
  assert.equal(result.failed, 0);
  assert.equal(events.at(-1).status, 'CANCELLED');
  assert.ok(events.every((e, n) => e.sequence === n + 1));
});
