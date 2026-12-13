import { ZodError } from 'zod';
import { ShopError, authorized, exchange } from '@/lib/shop';

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const path = (await ctx.params).path.join('/');
  try {
    if (!authorized(req.headers.get('authorization'), process.env.ADSERVER_API_KEY))
      throw new ShopError('Unauthorized', 401);
    const limit = path.endsWith('/creatives') ? 4100000 : 65536;
    let raw = '';
    if (req.method === 'POST') {
      const reader = req.body?.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > limit) {
          await reader.cancel();
          throw new ShopError('Body too large', 413);
        }
        chunks.push(value);
      }
      raw = Buffer.concat(chunks).toString();
    }
    const [status, data] = await exchange(req.method, path, req.headers.get('idempotency-key') || '', raw);
    return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    const status =
      e instanceof ShopError ? e.status : e instanceof SyntaxError || e instanceof ZodError ? 400 : 500;
    return Response.json(
      {
        error: {
          code: status === 409 ? 'conflict' : 'shop_' + status,
          message: e instanceof ShopError ? e.message : status === 400 ? 'Invalid request' : 'Service error',
          retryable: status >= 500,
        },
      },
      { status },
    );
  }
}
export { GET as POST };
