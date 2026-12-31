import { cookies } from 'next/headers';
import { after } from 'next/server';
import { clearSessionCookie, clearSessionUserCache, verifySessionToken, SESSION_COOKIE } from '@/lib/auth';
import { ok } from '@/lib/api';
import { logActivity } from '@/lib/activity';

// Instant logout: clearing the cookie needs no database round-trip. The
// signed token itself identifies the actor for the audit log, which is
// written after the response so sign-out never waits on MongoDB.
export async function POST(req) {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  const payload = verifySessionToken(token);
  clearSessionUserCache(token);
  await clearSessionCookie();
  if (payload?.uid) {
    after(() =>
      logActivity({
        actor: { id: payload.uid, name: 'User', role: payload.role || 'user' },
        action: 'auth.logout',
        entityType: 'User',
        entityId: payload.uid,
        description: 'Signed out',
        req,
      })
    );
  }
  return ok({ success: true });
}
