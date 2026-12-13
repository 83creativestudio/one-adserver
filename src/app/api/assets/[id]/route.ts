import { shopDay } from '@/lib/shop-day';
import { db } from '@/lib/store';
import { currentUser } from '@/lib/auth';
import { readAsset } from '@/lib/assets';
export const runtime = 'nodejs';
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const asset = await readAsset(id);
  if (!asset && /^[a-f0-9-]{36}$/.test(id)) {
    const file = await db()
      .prepare(
        `SELECT f.image,f.mime,c.status,c.start_at,c.end_at,o.cancelled FROM shop_files f
      JOIN shop_orders o ON f.order_id=o.id LEFT JOIN campaigns c ON c.id=o.campaign_id WHERE f.id=?`,
      )
      .get(id);
    if (
      file &&
      ((!file.cancelled &&
        file.status === 'active' &&
        file.start_at <= shopDay() &&
        file.end_at >= shopDay()) ||
        (await currentUser(_request)))
    )
      return new Response(new Uint8Array(Buffer.from(file.image, 'base64')), {
        headers: {
          'Content-Type': file.mime,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
          'Access-Control-Allow-Origin': '*',
        },
      });
  }
  if (!asset) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(asset.bytes), {
    headers: {
      'Content-Type': asset.contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'public,max-age=31536000,immutable',
      'Access-Control-Allow-Origin': '*',
    },
  });
}
