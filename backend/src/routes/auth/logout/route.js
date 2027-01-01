import { cookies } from '../../../shims/next-headers.js';
import { after } from '../../../shims/next-server.js';
import { clearSessionCookie, clearSessionUserCache, verifySessionToken, SESSION_COOKIE } from '../../../lib/auth.js';
import { ok } from '../../../lib/api.js';
import { logActivity } from '../../../lib/activity.js';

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
