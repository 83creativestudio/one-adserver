import { authorized, dispatch } from '@/lib/shop';
export async function POST(req: Request) {
  if (!authorized(req.headers.get('authorization'), process.env.SHOP_JOB_SECRET))
    return Response.json({}, { status: 401 });
  return Response.json(await dispatch());
}
