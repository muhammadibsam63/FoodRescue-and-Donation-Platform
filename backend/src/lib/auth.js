import crypto from 'node:crypto';
import { cache } from '../shims/react-cache.js';
import { cookies } from '../shims/next-headers.js';
import bcrypt from 'bcryptjs';
import { connectDB } from './mongodb.js';
import User from '../models/User.js';

export const SESSION_COOKIE = 'fb_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

function getSecret() {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error('AUTH_SECRET must be set to a long random string in .env.local');
  }
  return secret;
}

export function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

export function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

export function generatePickupCode() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

export function createSessionToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    uid: String(user._id || user.id),
    role: user.role,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', getSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  let expected;
  try {
    expected = crypto.createHmac('sha256', getSecret()).update(body).digest('base64url');
  } catch {
    return null;
  }
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload.uid || !payload.exp) return null;
    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

export async function setSessionCookie(user) {
  const token = createSessionToken(user);
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function clearSessionCookie() {
  const store = await cookies();
  store.set(SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
}

// In-process session-user cache (20s TTL, keyed by token hash — the raw
// token is never stored). Every dashboard page, /api/auth/me and API
// guard used to pay a database round-trip to re-load the same user;
// on a warm instance repeat loads are now free. Trade-off, accepted:
// account changes (suspension, password change, role edit) can take up
// to 20s to reach an instance that has the user cached. Only successful
// active-user loads are cached, and logout evicts its own token.
const SESSION_USER_CACHE_TTL_MS = 20 * 1000;
const sessionUserCache = (globalThis.__foodbridgeSessionUserCache ||= new Map());

export function clearSessionUserCache(token) {
  if (token) sessionUserCache.delete(hashToken(token));
}

function getCachedSessionUser(token) {
  const key = hashToken(token);
  const entry = sessionUserCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessionUserCache.delete(key);
    return null;
  }
  return { ...entry.user };
}

function setCachedSessionUser(token, user) {
  // Bound memory on long-lived instances; expired entries are swept
  // lazily on read, this just caps pathological growth.
  if (sessionUserCache.size > 500) sessionUserCache.clear();
  sessionUserCache.set(hashToken(token), {
    user: { ...user },
    expiresAt: Date.now() + SESSION_USER_CACHE_TTL_MS,
  });
}

// Loads the signed-in user from the session cookie and the database.
// Role and status always come from the database, never from the browser
// (the 20s cache above only memoizes that database answer per token).
export const getCurrentUser = cache(async () => {
  try {
    const store = await cookies();
    const token = store.get(SESSION_COOKIE)?.value;
    const payload = verifySessionToken(token);
    if (!payload) return null;

    const cachedUser = getCachedSessionUser(token);
    if (cachedUser) return cachedUser;

    await connectDB();
    const user = await User.findById(payload.uid).select('name email role status emailVerified emailVerificationRequired passwordChangedAt').lean();
    if (!user || user.status !== 'active') return null;
    // Accounts that must verify their email get no session until verified.
    if (user.emailVerificationRequired && !user.emailVerified) return null;

    if (user.passwordChangedAt && payload.iat * 1000 < new Date(user.passwordChangedAt).getTime()) {
      return null;
    }

    const sessionUser = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      emailVerified: !!user.emailVerified,
    };
    setCachedSessionUser(token, sessionUser);
    return sessionUser;
  } catch (error) {
    console.error('[auth] Could not load session:', error.message);
    return null;
  }
});

export function publicUser(user) {
  if (!user) return null;
  return {
    id: String(user._id || user.id),
    name: user.name,
    email: user.email,
    role: user.role,
    emailVerified: !!user.emailVerified,
  };
}
