import { currentUser } from '@/lib/auth';
import { operate, orders, ShopError } from '@/lib/shop';
import { ZodError } from 'zod';
export async function GET(req: Request) {
  if (!(await currentUser(req))) return Response.json({}, { status: 401 });
  return Response.json({ items: await orders() }, { headers: { 'Cache-Control': 'private, no-store' } });
}
export async function POST(req: Request) {
  const user = await currentUser(req);
  if (!user) return Response.json({}, { status: 401 });
  try {
    return Response.json(await operate(await req.json(), user.id));
  } catch (e) {
    return Response.json(
      {
        error:
          e instanceof ShopError
            ? e.message
            : e instanceof ZodError
              ? 'Invalid campaign details'
              : 'Unable to update order',
      },
      { status: e instanceof ShopError ? e.status : e instanceof ZodError ? 400 : 500 },
    );
  }
}
