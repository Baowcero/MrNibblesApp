import { cookies } from 'next/headers';
import { crossSiteBlocked, isSameOrigin } from '@/lib/server/same-origin';
import { ACTIVE, REFRESH, touchActive } from '@/lib/server/upstream';

/** The page calls this while the person is using it. If they stopped for too long the marker has expired and the answer is 401. */
export async function POST(req: Request) {
  if (!isSameOrigin(req)) return crossSiteBlocked();
  const jar = await cookies();
  if (!jar.get(REFRESH)?.value || !jar.get(ACTIVE)?.value) {
    return Response.json({ error: { code: 'idle_timeout', message: 'You were signed out because of inactivity.' } }, { status: 401 });
  }
  touchActive(jar);
  return Response.json({ ok: true });
}
